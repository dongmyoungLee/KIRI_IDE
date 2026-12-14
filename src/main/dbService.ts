import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WORK_META_FILE } from './dbPaths'
import { allowAllIps, type AllowIpsResult } from './whitelist'
import { dropStatements, parseTableList, quoteIdent, redact, runPool, summarizeStderr, type DbObject } from '@shared/switch'

/** 동시에 돌리는 mysql 임포트 수 */
export const IMPORT_CONCURRENCY = 4
/** 동시에 돌리는 mysqldump 수 */
export const DUMP_CONCURRENCY = 4
/** 파일 하나(테이블 하나)에 허용하는 시간 */
export const DB_FILE_TIMEOUT_MS = 30 * 60 * 1000
/** 덤프에 SET NAMES 가 없을 때 쓸 연결 문자셋 */
export const DB_CHARSET = 'utf8mb4'
/** 순서(뷰가 참조하는 테이블 등) 때문에 실패한 파일을 다시 넣어 보는 횟수 */
const RETRY_PASSES = 3

export interface DbConn { host: string; port: number; user: string; database: string; password: string }
/** 실행 파일과, 그 앞에 끼워 넣을 인자(테스트에서 node 로 가짜 스크립트를 부를 때만 쓴다) */
export interface ToolCommand { file: string; prefix: string[] }
export interface DbConfig { conn: DbConn; mysql: ToolCommand; mysqldump: ToolCommand }

export type DbProgress = (done: number, total: number) => void

/** DB 작업 실패. emptied 가 true 면 DB 를 이미 비운 뒤라 되돌릴 수 없다. */
export class DbError extends Error {
  constructor(message: string, readonly emptied: boolean, readonly failedFiles: string[] = []) {
    super(message)
    this.name = 'DbError'
  }
}

/** 전환에 쓰는 DB 동작. 지휘자는 이 인터페이스만 알고, 테스트에서는 가짜를 넣는다. */
export interface DbOps {
  /** DB 의 테이블과 뷰를 모두 지우고 dir 의 .sql 을 넣는다. 넣은 파일 수를 돌려준다. */
  replace(dir: string, onProgress: DbProgress): Promise<number>
  /** 현재 DB 를 dir 에 테이블당 1파일로 저장한다. 저장한 파일 수를 돌려준다. 실패하면 dir 의 기존 내용은 그대로다. */
  dump(dir: string, onProgress: DbProgress): Promise<number>
  /** 설정의 DB 에서 whitelist.deviceIds 의 ip 배열에 "*" 를 더한다(IP 모두 허용). 실패하면 던진다 */
  allowAllIps(): Promise<AllowIpsResult>
}

interface ToolResult { code: number; stdout: string; stderr: string }
interface ToolInput { text?: string; file?: string }

const STDERR_CAP = 64 * 1024

/** 덤프 폴더의 .sql 파일 이름(정렬됨) */
export function listSqlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.sql'))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, 'en'))
}

/** 테이블 이름을 Windows 파일 이름으로. 쓸 수 없는 문자는 _ 로 바꾸고, 겹치면 번호를 붙인다. */
export function tableFileNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((name) => {
    const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '_') || '_'
    let candidate = base
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base}_${n}`
    used.add(candidate.toLowerCase())
    return `${candidate}.sql`
  })
}

/**
 * mysql / mysqldump 를 부르는 구현.
 * 비밀번호는 명령줄 인자가 아니라 MYSQL_PWD 환경 변수로만 넘기고(프로세스 목록에 보이지 않는다), 셸을 거치지 않는다.
 */
export function createDbOps(getConfig: () => DbConfig): DbOps {
  function load(tool: 'mysql' | 'mysqldump'): { config: DbConfig; cmd: ToolCommand } {
    const config = getConfig()
    const cmd = config[tool]
    if (cmd.file.trim() === '') throw new DbError(`${tool} 실행 파일 경로가 설정되지 않았습니다. 설정에서 지정해 주세요.`, false)
    if (config.conn.database.trim() === '') throw new DbError('DB 이름이 설정되지 않았습니다. 설정에서 지정해 주세요.', false)
    // 식별자로 쓸 수 있는 이름인지 미리 확인한다
    quoteIdent(config.conn.database)
    return { config, cmd }
  }

  function connArgs(conn: DbConn): string[] {
    return [`--host=${conn.host}`, `--port=${conn.port}`, `--user=${conn.user}`]
  }

  function run(cmd: ToolCommand, conn: DbConn, args: string[], input: ToolInput = {}): Promise<ToolResult> {
    return new Promise((resolve) => {
      const env: NodeJS.ProcessEnv = { ...process.env }
      if (conn.password !== '') env.MYSQL_PWD = conn.password
      let stdout = ''
      let stderr = ''
      let settled = false
      const finish = (code: number, extra = ''): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ code, stdout, stderr: redact(extra === '' ? stderr : `${stderr}\n${extra}`, conn.password) })
      }
      let timer: NodeJS.Timeout | undefined
      try {
        const child = spawn(cmd.file, [...cmd.prefix, ...args], { windowsHide: true, shell: false, env, stdio: ['pipe', 'pipe', 'pipe'] })
        timer = setTimeout(() => {
          try {
            child.kill()
          } catch (e: unknown) {
            console.error('DB 도구를 종료하지 못했습니다', e)
          }
          finish(1, `${DB_FILE_TIMEOUT_MS / 60000}분 안에 끝나지 않아 중단했습니다.`)
        }, DB_FILE_TIMEOUT_MS)
        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')
        child.stdout.on('data', (d: string) => { stdout += d })
        child.stderr.on('data', (d: string) => { if (stderr.length < STDERR_CAP) stderr += d })
        child.once('error', (e: NodeJS.ErrnoException) => {
          finish(1, e.code === 'ENOENT' ? `실행 파일을 찾지 못했습니다: ${cmd.file}` : `실행하지 못했습니다: ${e.message}`)
        })
        child.once('close', (code) => finish(code ?? 1))
        // 도구가 먼저 끝나면 쓰기가 EPIPE 로 실패한다. 결과는 종료 코드로 판단한다.
        child.stdin.on('error', () => undefined)
        if (input.file !== undefined) {
          const stream = createReadStream(input.file)
          stream.once('error', (e: Error) => {
            try {
              child.kill()
            } catch (ke: unknown) {
              console.error('DB 도구를 종료하지 못했습니다', ke)
            }
            finish(1, `파일을 읽지 못했습니다: ${e.message}`)
          })
          stream.pipe(child.stdin)
        } else {
          child.stdin.end(input.text ?? '')
        }
      } catch (e: unknown) {
        finish(1, `실행하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
      }
    })
  }

  async function listObjects(config: DbConfig, cmd: ToolCommand): Promise<DbObject[]> {
    const r = await run(cmd, config.conn, [...connArgs(config.conn), '--batch', '--skip-column-names', `--database=${config.conn.database}`, '--execute=SHOW FULL TABLES'])
    if (r.code !== 0) throw new DbError(`DB(${config.conn.database})의 테이블 목록을 읽지 못했습니다.\n${summarizeStderr(r.stderr)}`.trim(), false)
    return parseTableList(r.stdout)
  }

  return {
    async replace(dir, onProgress) {
      const { config, cmd } = load('mysql')
      let files: string[]
      try {
        files = listSqlFiles(dir)
      } catch (e: unknown) {
        console.error(`덤프 폴더를 읽지 못했습니다: ${dir}`, e)
        throw new DbError(`덤프 폴더를 읽지 못했습니다: ${dir}`, false)
      }
      if (files.length === 0) throw new DbError(`덤프 폴더에 .sql 파일이 없습니다: ${dir}`, false)
      onProgress(0, files.length)

      const objects = await listObjects(config, cmd)
      const base = [...connArgs(config.conn), `--default-character-set=${DB_CHARSET}`, `--database=${config.conn.database}`]
      if (objects.length > 0) {
        const dropped = await run(cmd, config.conn, base, { text: dropStatements(objects) })
        // 일부만 지워졌을 수 있으므로 이 시점부터는 되돌릴 수 없는 것으로 본다
        if (dropped.code !== 0) throw new DbError(`기존 테이블을 지우지 못했습니다.\n${summarizeStderr(dropped.stderr)}`.trim(), true)
      }

      const importArgs = [...base, '--init-command=SET FOREIGN_KEY_CHECKS=0']
      const importOne = (name: string): Promise<ToolResult> => run(cmd, config.conn, importArgs, { file: join(dir, name) })
      let done = 0
      const first = await runPool(files, IMPORT_CONCURRENCY, async (name) => {
        const r = await importOne(name)
        onProgress(++done, files.length)
        return { name, r }
      })
      let failed = first.filter((x) => x.r.code !== 0)
      // 참조하는 테이블보다 먼저 들어가서 실패한 파일(뷰 등)은 나머지가 들어간 뒤 하나씩 다시 넣어 본다
      for (let pass = 0; pass < RETRY_PASSES && failed.length > 0 && failed.length < files.length; pass++) {
        const still: typeof failed = []
        for (const f of failed) {
          const r = await importOne(f.name)
          if (r.code !== 0) still.push({ name: f.name, r })
        }
        if (still.length === failed.length) {
          failed = still
          break
        }
        failed = still
      }
      if (failed.length > 0) {
        const names = failed.map((f) => f.name)
        const shown = names.slice(0, 8).join(', ') + (names.length > 8 ? ` 외 ${names.length - 8}개` : '')
        throw new DbError(`${files.length}개 중 ${names.length}개 파일을 넣지 못했습니다: ${shown}\n${summarizeStderr(failed[0].r.stderr)}`.trim(), true, names)
      }
      return files.length
    },

    async dump(dir, onProgress) {
      const { config, cmd } = load('mysqldump')
      const mysql = load('mysql').cmd
      const objects = await listObjects(config, mysql)
      if (objects.length === 0) throw new DbError(`DB(${config.conn.database})에 저장할 테이블이 없습니다.`, false)
      onProgress(0, objects.length)

      // 임시 폴더에 다 받은 뒤에 바꿔치기해서, 도중에 실패해도 이전 작업본이 남게 한다
      const tmp = `${dir}.tmp`
      try {
        rmSync(tmp, { recursive: true, force: true })
        mkdirSync(tmp, { recursive: true })
      } catch (e: unknown) {
        console.error(`작업본 폴더를 만들지 못했습니다: ${tmp}`, e)
        throw new DbError(`작업본 폴더를 만들지 못했습니다: ${tmp}`, false)
      }
      const names = tableFileNames(objects.map((o) => o.name))
      const base = [
        ...connArgs(config.conn), `--default-character-set=${DB_CHARSET}`,
        '--single-transaction', '--skip-lock-tables', '--no-tablespaces', '--skip-dump-date'
      ]
      let done = 0
      const results = await runPool(objects, DUMP_CONCURRENCY, async (o, i) => {
        const r = await run(cmd, config.conn, [...base, `--result-file=${join(tmp, names[i])}`, '--', config.conn.database, o.name])
        onProgress(++done, objects.length)
        return { name: o.name, r }
      })
      const failed = results.filter((x) => x.r.code !== 0)
      if (failed.length > 0) {
        try {
          rmSync(tmp, { recursive: true, force: true })
        } catch (e: unknown) {
          console.error(`임시 폴더를 지우지 못했습니다: ${tmp}`, e)
        }
        const shown = failed.slice(0, 8).map((f) => f.name).join(', ')
        throw new DbError(`${objects.length}개 중 ${failed.length}개 테이블을 저장하지 못했습니다: ${shown}\n${summarizeStderr(failed[0].r.stderr)}`.trim(), false, failed.map((f) => f.name))
      }
      try {
        writeFileSync(join(tmp, WORK_META_FILE), JSON.stringify({ savedAt: Date.now(), database: config.conn.database, tables: objects.length }, null, 2), 'utf8')
        const old = `${dir}.old`
        rmSync(old, { recursive: true, force: true })
        if (existsSync(dir)) renameSync(dir, old)
        renameSync(tmp, dir)
        rmSync(old, { recursive: true, force: true })
      } catch (e: unknown) {
        console.error(`작업본 폴더를 바꾸지 못했습니다: ${dir}`, e)
        throw new DbError(`작업본 폴더를 바꾸지 못했습니다. 폴더가 다른 프로그램에서 열려 있는지 확인해 주세요: ${dir}`, false)
      }
      return objects.length
    },

    async allowAllIps() {
      const { config, cmd } = load('mysql')
      const args = [...connArgs(config.conn), '--batch', '--skip-column-names', `--default-character-set=${DB_CHARSET}`, `--database=${config.conn.database}`]
      // SQL 은 명령줄이 아니라 표준 입력으로 보낸다. 비밀번호는 MYSQL_PWD 로만, 오류 문구에서는 가린다(run)
      return allowAllIps(async (sql) => {
        const r = await run(cmd, config.conn, args, { text: sql })
        if (r.code !== 0) throw new DbError(`whitelist 를 고치지 못했습니다.\n${summarizeStderr(r.stderr)}`.trim(), false)
        return r.stdout
      })
    }
  }
}
