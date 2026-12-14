import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WORK_META_FILE } from '../src/main/dbPaths'
import { DbError, IMPORT_CONCURRENCY, createDbOps, listSqlFiles, tableFileNames, type DbConfig } from '../src/main/dbService'

const FAKE = join(__dirname, 'fixtures', 'fakeMysql.cjs')
const PASSWORD = 'p@ss "word" 1234'
const ENV_KEYS = ['FAKE_DB_LOG', 'FAKE_DB_STATE', 'FAKE_DB_FAIL', 'FAKE_DB_DELAY_MS']

interface Entry { tool: string; argv: string[]; start: number; end: number; code: number; env: { MYSQL_PWD: string | null }; stdin: string }

let root: string
let logFile: string
let stateDir: string
let dumpDir: string

function config(over: Partial<DbConfig['conn']> = {}): DbConfig {
  return {
    conn: { host: 'localhost', port: 3306, user: 'root', database: 'app_db', password: PASSWORD, ...over },
    mysql: { file: process.execPath, prefix: [FAKE, 'mysql'] },
    mysqldump: { file: process.execPath, prefix: [FAKE, 'mysqldump'] }
  }
}

function entries(): Entry[] {
  if (!existsSync(logFile)) return []
  return readFileSync(logFile, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Entry)
}

function writeDump(names: string[]): void {
  for (const n of names) writeFileSync(join(dumpDir, n), `-- ${n}\nCREATE TABLE t (id INT);\n`)
}

/** 동시에 돌던 프로세스의 최대 수 */
function peak(list: Entry[]): number {
  let max = 0
  for (const a of list) max = Math.max(max, list.filter((b) => b.start <= a.start && b.end > a.start).length)
  return max
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kiri-db-'))
  logFile = join(root, 'log.jsonl')
  stateDir = join(root, 'state')
  dumpDir = join(root, 'dump')
  mkdirSync(stateDir)
  mkdirSync(dumpDir)
  process.env.FAKE_DB_LOG = logFile
  process.env.FAKE_DB_STATE = stateDir
})
afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k]
  try {
    rmSync(root, { recursive: true, force: true })
  } catch (e: unknown) {
    console.error(e)
  }
})

describe('도우미', () => {
  it('listSqlFiles 는 .sql 파일만 이름순으로', () => {
    writeDump(['b.sql', 'a.SQL'])
    writeFileSync(join(dumpDir, 'readme.txt'), 'x')
    mkdirSync(join(dumpDir, 'sub.sql'))
    expect(listSqlFiles(dumpDir)).toEqual(['a.SQL', 'b.sql'])
  })
  it('tableFileNames 는 파일 이름에 못 쓰는 문자를 바꾸고 겹치면 번호를 붙인다', () => {
    expect(tableFileNames(['users', 'a/b', 'a:b', 'Users', '끝.'])).toEqual(['users.sql', 'a_b.sql', 'a_b_2.sql', 'Users_2.sql', '끝_.sql'])
  })
})

describe('replace (가짜 mysql)', () => {
  it('목록 조회 → 삭제 → 임포트 순서로 부르고 파일 수를 돌려준다', async () => {
    writeFileSync(join(stateDir, 'tables.txt'), 'users\tBASE TABLE\nv`x\tVIEW\n')
    writeDump(['a.sql', 'b.sql', 'c.sql'])
    const seen: string[] = []
    const n = await createDbOps(() => config()).replace(dumpDir, (done, total) => seen.push(`${done}/${total}`))
    expect(n).toBe(3)
    expect(seen).toEqual(['0/3', '1/3', '2/3', '3/3'])

    const log = entries().sort((a, b) => a.start - b.start)
    expect(log).toHaveLength(5)
    const [show, drop, ...imports] = log
    expect(show.argv).toEqual(['--host=localhost', '--port=3306', '--user=root', '--batch', '--skip-column-names', '--database=app_db', '--execute=SHOW FULL TABLES'])
    expect(drop.argv).toEqual(['--host=localhost', '--port=3306', '--user=root', '--default-character-set=utf8mb4', '--database=app_db'])
    expect(drop.stdin).toBe('SET FOREIGN_KEY_CHECKS=0;\nDROP TABLE IF EXISTS `users`;\nDROP VIEW IF EXISTS `v``x`;\nSET FOREIGN_KEY_CHECKS=1;\n')
    expect(drop.end).toBeLessThanOrEqual(Math.min(...imports.map((i) => i.start)))
    for (const i of imports) {
      expect(i.argv).toEqual([
        '--host=localhost', '--port=3306', '--user=root', '--default-character-set=utf8mb4', '--database=app_db', '--init-command=SET FOREIGN_KEY_CHECKS=0'
      ])
    }
    expect(imports.map((i) => i.stdin.split('\n')[0]).sort()).toEqual(['-- a.sql', '-- b.sql', '-- c.sql'])
  })

  it('비밀번호는 인자에 없고 MYSQL_PWD 로만 간다', async () => {
    writeFileSync(join(stateDir, 'tables.txt'), 'users\tBASE TABLE\n')
    writeDump(['a.sql'])
    await createDbOps(() => config()).replace(dumpDir, () => undefined)
    const log = entries()
    expect(log.length).toBe(3)
    for (const e of log) {
      expect(e.env.MYSQL_PWD).toBe(PASSWORD)
      expect(e.argv.join(' ')).not.toContain(PASSWORD)
      expect(e.argv.some((a) => a.startsWith('--password') || a.startsWith('-p'))).toBe(false)
      expect(e.stdin).not.toContain(PASSWORD)
    }
  })

  it('비밀번호가 비어 있으면 MYSQL_PWD 를 넣지 않는다', async () => {
    writeDump(['a.sql'])
    await createDbOps(() => config({ password: '' })).replace(dumpDir, () => undefined)
    for (const e of entries()) expect(e.env.MYSQL_PWD).toBeNull()
  })

  it('테이블이 없으면 삭제 단계를 건너뛴다', async () => {
    writeDump(['a.sql'])
    await createDbOps(() => config()).replace(dumpDir, () => undefined)
    expect(entries().some((e) => e.stdin.includes('DROP'))).toBe(false)
  })

  it(`임포트는 동시에 ${IMPORT_CONCURRENCY}개까지만 돈다`, async () => {
    process.env.FAKE_DB_DELAY_MS = '120'
    writeDump(Array.from({ length: 10 }, (_, i) => `t${String(i).padStart(2, '0')}.sql`))
    await createDbOps(() => config()).replace(dumpDir, () => undefined)
    const imports = entries().filter((e) => e.argv.some((a) => a.startsWith('--init-command')))
    expect(imports).toHaveLength(10)
    expect(peak(imports)).toBe(IMPORT_CONCURRENCY)
  })

  it('먼저 들어가서 실패한 파일(뷰 등)은 나머지가 들어간 뒤 다시 넣는다', async () => {
    process.env.FAKE_DB_DELAY_MS = '30'
    writeDump(['b1.sql', 'b2.sql', 'b3.sql', 'b4.sql', 'b5.sql'])
    writeFileSync(join(dumpDir, 'a_view.sql'), '-- requires: orders\nCREATE VIEW v AS SELECT * FROM orders;\n')
    writeFileSync(join(dumpDir, 'z_orders.sql'), '-- provides: orders\nCREATE TABLE orders (id INT);\n')
    expect(await createDbOps(() => config()).replace(dumpDir, () => undefined)).toBe(7)
    const view = entries().filter((e) => e.stdin.includes('requires: orders'))
    expect(view.map((e) => e.code)).toEqual([1, 0])
  })

  it('끝내 실패한 파일은 이름과 오류 요약을 담아 던지고, DB 는 이미 비운 것으로 표시한다', async () => {
    writeFileSync(join(stateDir, 'tables.txt'), 'users\tBASE TABLE\n')
    writeDump(['a.sql', 'b.sql'])
    writeFileSync(join(dumpDir, 'bad.sql'), 'BROKEN SQL;\n')
    process.env.FAKE_DB_FAIL = 'BROKEN'
    const err = await createDbOps(() => config()).replace(dumpDir, () => undefined).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DbError)
    const e = err as DbError
    expect(e.emptied).toBe(true)
    expect(e.failedFiles).toEqual(['bad.sql'])
    expect(e.message).toContain('3개 중 1개 파일을 넣지 못했습니다: bad.sql')
    expect(e.message).toContain('ERROR 1064')
  })

  it('목록 조회가 실패하면 DB 를 건드리지 않은 것으로 던진다', async () => {
    writeDump(['a.sql'])
    process.env.FAKE_DB_FAIL = 'SHOW FULL TABLES'
    const err = await createDbOps(() => config()).replace(dumpDir, () => undefined).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DbError)
    expect((err as DbError).emptied).toBe(false)
    expect((err as DbError).message).toContain('테이블 목록을 읽지 못했습니다')
    expect(entries()).toHaveLength(1)
  })

  it('삭제가 실패하면 되돌릴 수 없는 것으로 던지고 임포트는 하지 않는다', async () => {
    writeFileSync(join(stateDir, 'tables.txt'), 'users\tBASE TABLE\n')
    writeDump(['a.sql'])
    process.env.FAKE_DB_FAIL = 'DROP TABLE'
    const err = await createDbOps(() => config()).replace(dumpDir, () => undefined).catch((e: unknown) => e)
    expect((err as DbError).emptied).toBe(true)
    expect(entries()).toHaveLength(2)
  })

  it('.sql 이 없거나 설정이 비어 있으면 아무것도 실행하지 않고 던진다', async () => {
    await expect(createDbOps(() => config()).replace(dumpDir, () => undefined)).rejects.toThrow('덤프 폴더에 .sql 파일이 없습니다')
    writeDump(['a.sql'])
    await expect(createDbOps(() => ({ ...config(), mysql: { file: '', prefix: [] } })).replace(dumpDir, () => undefined))
      .rejects.toThrow('mysql 실행 파일 경로가 설정되지 않았습니다')
    await expect(createDbOps(() => config({ database: ' ' })).replace(dumpDir, () => undefined)).rejects.toThrow('DB 이름이 설정되지 않았습니다')
    expect(entries()).toEqual([])
  })

  it('실행 파일이 없으면 오류 문구로 던진다', async () => {
    writeDump(['a.sql'])
    const missing = join(root, '없는-mysql.exe')
    const err = await createDbOps(() => ({ ...config(), mysql: { file: missing, prefix: [] } })).replace(dumpDir, () => undefined).catch((e: unknown) => e)
    expect((err as DbError).message).toContain('실행 파일을 찾지 못했습니다')
    expect((err as DbError).emptied).toBe(false)
  })

  it('오류 문구에 비밀번호가 섞여 있어도 가린다', async () => {
    writeDump(['a.sql'])
    // 가짜가 실패 사유로 FAKE_DB_FAIL 값을 그대로 출력하므로, 비밀번호가 든 값을 넣어 가려지는지 본다
    process.env.FAKE_DB_FAIL = 'app_db'
    const ops = createDbOps(() => config({ database: 'app_db', password: 'app_db' }))
    const err = await ops.replace(dumpDir, () => undefined).catch((e: unknown) => e)
    expect((err as DbError).message).toContain('가짜 실패 (****)')
  })
})

describe('dump (가짜 mysqldump)', () => {
  it('테이블마다 파일 하나로 저장하고 저장 기록을 남긴다', async () => {
    writeFileSync(join(stateDir, 'tables.txt'), 'users\tBASE TABLE\norders\tBASE TABLE\nv_orders\tVIEW\n')
    const work = join(root, 'A업체', 'db-work')
    const seen: string[] = []
    const n = await createDbOps(() => config()).dump(work, (d, t) => seen.push(`${d}/${t}`))
    expect(n).toBe(3)
    expect(seen[0]).toBe('0/3')
    expect(seen[seen.length - 1]).toBe('3/3')
    expect(readdirSync(work).sort()).toEqual([WORK_META_FILE, 'orders.sql', 'users.sql', 'v_orders.sql'])
    expect(existsSync(`${work}.tmp`)).toBe(false)
    const meta = JSON.parse(readFileSync(join(work, WORK_META_FILE), 'utf8')) as { savedAt: number; tables: number }
    expect(meta.tables).toBe(3)
    expect(meta.savedAt).toBeGreaterThan(0)

    const dumps = entries().filter((e) => e.tool === 'mysqldump')
    expect(dumps).toHaveLength(3)
    const users = dumps.find((d) => d.argv[d.argv.length - 1] === 'users')
    expect(users?.argv).toEqual([
      '--host=localhost', '--port=3306', '--user=root', '--default-character-set=utf8mb4',
      '--single-transaction', '--skip-lock-tables', '--no-tablespaces', '--skip-dump-date',
      `--result-file=${join(`${work}.tmp`, 'users.sql')}`, '--', 'app_db', 'users'
    ])
    for (const d of dumps) {
      expect(d.env.MYSQL_PWD).toBe(PASSWORD)
      expect(d.argv.join(' ')).not.toContain(PASSWORD)
    }
  })

  it('이전 작업본을 새 것으로 바꾼다', async () => {
    writeFileSync(join(stateDir, 'tables.txt'), 'users\tBASE TABLE\n')
    const work = join(root, 'db-work')
    mkdirSync(work)
    writeFileSync(join(work, '옛 테이블.sql'), 'x')
    await createDbOps(() => config()).dump(work, () => undefined)
    expect(readdirSync(work).sort()).toEqual([WORK_META_FILE, 'users.sql'])
    expect(existsSync(`${work}.old`)).toBe(false)
  })

  it('하나라도 실패하면 던지고 이전 작업본은 그대로 둔다', async () => {
    writeFileSync(join(stateDir, 'tables.txt'), 'users\tBASE TABLE\nbroken_table\tBASE TABLE\n')
    const work = join(root, 'db-work')
    mkdirSync(work)
    writeFileSync(join(work, 'keep.sql'), '이전 작업본')
    process.env.FAKE_DB_FAIL = 'broken_table'
    const err = await createDbOps(() => config()).dump(work, () => undefined).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DbError)
    expect((err as DbError).emptied).toBe(false)
    expect((err as DbError).message).toContain('2개 중 1개 테이블을 저장하지 못했습니다: broken_table')
    expect(readdirSync(work)).toEqual(['keep.sql'])
    expect(existsSync(`${work}.tmp`)).toBe(false)
  })

  it('테이블이 없으면 저장하지 않는다', async () => {
    const work = join(root, 'db-work')
    await expect(createDbOps(() => config()).dump(work, () => undefined)).rejects.toThrow('저장할 테이블이 없습니다')
    expect(existsSync(work)).toBe(false)
  })
})
