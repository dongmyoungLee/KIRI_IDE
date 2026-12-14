import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, rename, rm, rmdir } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { ClientProfile, ServiceConfig } from '@shared/client'
import { BUILD_TAIL, buildCommandOf, buildTargets, idleBuild, type BuildSnapshot, type BuildStatus } from '@shared/build'
import { SERVICE_IDS, type LogLevel, type OpResult, type ServiceId } from '@shared/server'
import { LineSplitter, formatClock, stripAnsi } from '@shared/serverLog'
import { formatMs } from '@shared/switch'
import { deliveryDir, freeDeliveryDir, isDirectory, resolveBuildDir } from './buildPaths'
import { killTree, killTreeSync, waitGone } from './processTree'

export interface BuildRunnerOptions {
  /** 상태가 바뀔 때마다 전체 상태를 알린다 */
  onStatus?: (snapshot: BuildSnapshot) => void
  /** 빌드 출력과 구분 줄을 그 서비스의 로그에 남긴다. level 이 없으면 내용으로 추정한다 */
  log?: (id: ServiceId, text: string, level?: LogLevel, mark?: boolean) => void
  /** 설정의 데이터 폴더. 납품 폴더({데이터 폴더}/{업체}/builds/{시각})를 그 아래에 만든다 */
  dataDir?: () => string
  /** 납품 폴더를 연다. 실패하면 이유를, 성공하면 '' 를 돌려준다 */
  openFolder?: (path: string) => Promise<string>
  /** 탐색기에서 그 파일을 고른 채로 보여 준다(납품 폴더 옆의 zip). 없으면 openFolder 로 납품 폴더를 연다 */
  reveal?: (path: string) => void
  /**
   * 모두 빌드의 "DB 포함": 현재 DB 를 dir 에 테이블별 .sql 로 내보내고 파일 수를 돌려준다(실패하면 던진다).
   * 실제로는 DbOps.dump, 테스트에서는 가짜를 넣는다. 없으면 DB 를 내보내지 못한다.
   */
  dumpDb?: (dir: string, onProgress: (done: number, total: number) => void) => Promise<number>
  /** 지금 DB 를 내보내면 안 되는 이유(전환·DB 교체·가져오기 중, 설정 미비 등). 내보내도 되면 '' */
  dbBlocked?: (client: string) => string
}

/** 납품 폴더 안에 DB 를 내보낼 폴더 이름. 빌드 결과에 이미 있으면 DB_FOLDER_ALT, 그다음 번호를 붙인다 */
export const DB_FOLDER = 'db'

const NO_DATA_DIR = '데이터 폴더가 설정되지 않아 납품 폴더로 복사하지 못했습니다. 설정에서 폴더를 지정해 주세요.'

interface Run {
  child: ChildProcess
  pid: number
  stopping: boolean
  tail: string[]
  done: Promise<void>
}

const mark = (label: string, detail = ''): string => `── ${label} ${formatClock(Date.now())}${detail === '' ? '' : ` · ${detail}`} ──`

/**
 * 빌드 실행기. 서비스(프론트엔드/백엔드)마다 한 번에 하나의 빌드만 돌린다.
 * 서버 실행과는 따로 움직이고, 모든 메서드는 실패를 던지지 않고 상태로 돌려준다.
 */
/** 납품 폴더에 이미 있는 것과 이름이 겹치는 맨 위 항목들(폴더는 합쳐지고, 파일은 덮어쓴다) */
async function sameNames(source: string, target: string): Promise<string[]> {
  try {
    const have = new Set((await readdir(target)).map((n) => n.toLowerCase()))
    return (await readdir(source)).filter((n) => have.has(n.toLowerCase()))
  } catch {
    return []
  }
}

/**
 * 납품 폴더(와 DB 폴더)를 zip 하나로 묶는다(윈도우에 들어 있는 tar.exe 를 쓴다).
 * zip 을 풀면 빌드 결과 폴더 {시각} 과, DB 를 내보냈으면 db 폴더가 나온다.
 * 항목 이름을 '.' 으로 넘기면 './…' 로 들어가 윈도우 탐색기에서 빈 zip 으로 보이므로 폴더 이름을 직접 넘긴다.
 */
async function zipFolder(dir: string, zip: string, dbDir = ''): Promise<void> {
  if (dbDir === '') return tarZip(zip, dirname(dir), [basename(dir)])
  // DB 폴더는 디스크에서는 {시각}-db 이고 zip 안에서는 db 라는 이름이어야 한다. tar.exe 는 이름을 바꿔 넣지 못하므로
  // 묶는 동안만 두 폴더를 임시 폴더({시각}.pack) 아래로 옮겼다가(같은 드라이브라 이름만 바뀐다) 반드시 제자리로 돌려놓는다.
  const pack = `${dir}.pack`
  const moved: [string, string][] = []
  await mkdir(pack)
  try {
    for (const [from, to] of [[dir, join(pack, basename(dir))], [dbDir, join(pack, DB_FOLDER)]] as [string, string][]) {
      await rename(from, to)
      moved.push([from, to])
    }
    await tarZip(zip, pack, [basename(dir), DB_FOLDER])
  } finally {
    for (const [from, to] of moved.reverse()) {
      try {
        await rename(to, from)
      } catch (e: unknown) {
        console.error(`묶으려고 옮긴 폴더를 제자리로 돌려놓지 못했습니다: ${to}`, e)
      }
    }
    try {
      // 비었을 때만 지워진다(돌려놓지 못한 폴더가 있으면 남는다)
      await rmdir(pack)
    } catch (e: unknown) {
      console.error(`임시 폴더를 지우지 못했습니다: ${pack}`, e)
    }
  }
}

/** cwd 아래의 항목들(names)을 zip 으로 묶는다 */
function tarZip(zip: string, cwd: string, names: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      const args = ['-a', '-c', '-f', zip, '-C', cwd, ...names]
      execFile(tar, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, _out, stderr) => {
        if (err) reject(new Error(String(stderr).trim() || err.message))
        else resolve()
      })
    } catch (e: unknown) {
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
}

/**
 * DB 를 내보낼 비어 있는 폴더: 납품 폴더·zip 과 같은 자리의 {시각}-db (이미 있으면 {시각}-db-2 …).
 * 덤프가 잠깐 쓰는 {이름}.tmp / {이름}.old 도 비어 있어야 한다(그래야 실패했을 때 지우는 것이 모두 이번 실행에서 만든 것이다).
 */
function freeDbFolder(dir: string): string {
  const free = (path: string): boolean => [path, `${path}.tmp`, `${path}.old`].every((p) => !existsSync(p))
  const first = `${dir}-${DB_FOLDER}`
  if (free(first)) return first
  for (let n = 2; ; n++) if (free(`${first}-${n}`)) return `${first}-${n}`
}

/** 여러 줄 오류 문구를 구분 줄 한 줄에 넣을 수 있게 잇는다 */
const oneLine = (text: string): string => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '').join(' · ')

export class BuildRunner {
  private readonly status: BuildSnapshot = { frontend: idleBuild(), backend: idleBuild() }
  private readonly runs: Record<ServiceId, Run | null> = { frontend: null, backend: null }
  private dbDumping = false

  /** 모두 빌드의 "DB 포함"으로 지금 DB 를 내보내고 있는지(그동안은 전환·DB 교체를 시작하지 않는다) */
  get dumping(): boolean {
    return this.dbDumping
  }

  constructor(private readonly options: BuildRunnerOptions = {}) {}

  snapshot(): BuildSnapshot {
    return { frontend: { ...this.status.frontend }, backend: { ...this.status.backend } }
  }

  isBuilding(id: ServiceId): boolean {
    return this.status[id].state === 'building' || this.status[id].copying
  }

  /** 한 서비스를 빌드하고, 성공하면 결과를 새 납품 폴더에 복사해 그 폴더를 연다. 끝난 뒤의 상태를 돌려준다. */
  async build(client: string, id: ServiceId, config: ServiceConfig): Promise<BuildStatus> {
    if (this.isBuilding(id)) return { ...this.status[id] }
    await this.run(client, id, config)
    await this.deliver(client, [id])
    return { ...this.status[id] }
  }

  /** 마지막 납품 폴더를 다시 연다 */
  async openDelivery(id: ServiceId): Promise<void> {
    const dir = this.status[id].outDir
    if (dir === '') throw new Error('납품 폴더가 없습니다.')
    if (!isDirectory(dir)) throw new Error(`폴더를 찾지 못했습니다: ${dir}`)
    const err = (await this.options.openFolder?.(dir)) ?? ''
    if (err !== '') throw new Error(`폴더를 열지 못했습니다: ${err}`)
  }

  /**
   * 빌드 명령어가 있는 서비스를 동시에 빌드하고, 모두 끝난 뒤 성공한 것들을 납품 폴더 하나에 모아 그 폴더만 연다.
   * includeDb 면 zip 을 만들기 전에 현재 DB 를 납품 폴더의 db 폴더에 내보낸다.
   */
  async buildAll(client: string, profile: ClientProfile, includeDb = false): Promise<BuildSnapshot> {
    const started: ServiceId[] = []
    const jobs: Promise<void>[] = []
    for (const id of buildTargets(profile)) {
      const config = profile[id]
      if (!config || this.isBuilding(id)) continue
      started.push(id)
      jobs.push(this.run(client, id, config))
    }
    await Promise.all(jobs)
    await this.deliver(client, started, includeDb)
    return this.snapshot()
  }

  /** 빌드를 중지한다. 프로세스 트리가 사라진 것을 확인한 뒤 끝난다. */
  async stop(id: ServiceId): Promise<OpResult> {
    const run = this.runs[id]
    if (!run) return { ok: true }
    try {
      run.stopping = true
      const killed = await killTree(run.pid)
      const left = await waitGone([...new Set([run.pid, ...killed])], 5000)
      await run.done
      if (left.length > 0) return { ok: false, error: `프로세스를 종료하지 못했습니다(PID ${left.join(', ')}). 작업 관리자에서 직접 종료해 주세요.` }
      return { ok: true }
    } catch (e: unknown) {
      console.error(`빌드 중지 실패(${id})`, e)
      return { ok: false, error: `빌드를 중지하지 못했습니다: ${e instanceof Error ? e.message : String(e)}` }
    }
  }

  /** 기다릴 수 없는 순간(프로세스 종료 직전)에 남은 프로세스 트리를 동기로 정리한다 */
  killAllSync(): void {
    for (const id of SERVICE_IDS) {
      const run = this.runs[id]
      if (!run) continue
      run.stopping = true
      killTreeSync(run.pid)
    }
  }

  async dispose(): Promise<void> {
    try {
      await Promise.all(SERVICE_IDS.map((id) => this.stop(id)))
    } catch (e: unknown) {
      console.error('빌드를 정리하지 못했습니다', e)
      this.killAllSync()
    }
  }

  // ───────── 내부 ─────────

  private set(id: ServiceId, next: BuildStatus): void {
    this.status[id] = next
    try {
      this.options.onStatus?.(this.snapshot())
    } catch (e: unknown) {
      console.error('빌드 상태를 전달하지 못했습니다', e)
    }
  }

  private log(id: ServiceId, text: string, level?: LogLevel, isMark = false): void {
    try {
      this.options.log?.(id, text, level, isMark)
    } catch (e: unknown) {
      console.error('빌드 로그를 남기지 못했습니다', e)
    }
  }

  private fail(client: string, id: ServiceId, error: string, startedAt: number): void {
    this.log(id, mark('빌드 실패', error), 'error', true)
    this.set(id, { ...idleBuild(), state: 'failed', client, error, startedAt, endedAt: Date.now() })
  }

  /** 빌드 하나를 끝까지 돌린다(폴더는 열지 않는다) */
  private async run(client: string, id: ServiceId, config: ServiceConfig): Promise<void> {
    const startedAt = Date.now()
    // 같은 서비스의 다른 빌드가 바로 뒤따라 들어오지 못하게 먼저 상태부터 바꾼다
    this.set(id, { ...idleBuild(), state: 'building', client, startedAt })
    try {
      const command = buildCommandOf(config)
      if (command === '') return this.fail(client, id, '빌드 명령어가 비어 있습니다.', startedAt)
      if (!isDirectory(config.path)) return this.fail(client, id, `폴더를 찾지 못했습니다: ${config.path}`, startedAt)
      const dir = resolve(config.path, config.cwd.trim() === '' ? '.' : config.cwd)
      if (!isDirectory(dir)) return this.fail(client, id, `폴더를 찾지 못했습니다: ${dir}`, startedAt)

      // 서버 실행과 같은 방식: 임의의 명령 문자열이라 셸을 거치고, Windows 밖에서는 그룹째 종료할 수 있게 detached 로 띄운다
      const child = spawn(command, [], {
        cwd: dir, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32'
      })
      const spawned = await new Promise<string>((done) => {
        child.once('spawn', () => done(''))
        child.once('error', (e: Error) => done(e.message))
      })
      if (spawned !== '' || child.pid === undefined) return this.fail(client, id, `빌드를 시작하지 못했습니다: ${spawned}`, startedAt)

      this.log(id, mark('빌드 시작', command), 'info', true)
      const run: Run = { child, pid: child.pid, stopping: false, tail: [], done: Promise.resolve() }
      this.runs[id] = run
      run.done = this.collect(id, run).then((code) => {
        this.runs[id] = null
        const endedAt = Date.now()
        const base: BuildStatus = { ...idleBuild(), client, startedAt, endedAt }
        if (run.stopping) {
          this.log(id, mark('빌드 중지'), 'info', true)
          this.set(id, { ...base, state: 'stopped' })
        } else if (code === 0) {
          this.log(id, mark('빌드 완료', formatMs(endedAt - startedAt)), 'info', true)
          const found = resolveBuildDir(config)
          this.set(id, {
            ...base, state: 'done', sourceDir: found.dir,
            note: found.missing === '' ? '' : `빌드는 끝났지만 결과 폴더를 찾지 못했습니다: ${found.missing}`
          })
        } else {
          this.log(id, `── 빌드 실패${code === null ? '' : ` · 코드 ${code}`} ──`, 'error', true)
          this.set(id, { ...base, state: 'failed', exitCode: code, tail: [...run.tail] })
        }
      })
      await run.done
    } catch (e: unknown) {
      console.error(`빌드 실패(${id})`, e)
      this.runs[id] = null
      this.fail(client, id, `빌드를 시작하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`, startedAt)
    }
  }

  /** 출력을 로그로 흘려보내고, 프로세스가 끝나면 종료 코드를 돌려준다 */
  private collect(id: ServiceId, run: Run): Promise<number | null> {
    return new Promise((done) => {
      const splitters = [new LineSplitter(), new LineSplitter()]
      const add = (raw: string): void => {
        const text = stripAnsi(raw)
        run.tail.push(text)
        if (run.tail.length > BUILD_TAIL) run.tail.shift()
        this.log(id, text)
      }
      const streams = [run.child.stdout, run.child.stderr]
      streams.forEach((stream, i) => {
        if (!stream) return
        stream.setEncoding('utf8')
        stream.on('data', (chunk: string) => { for (const line of splitters[i].push(chunk)) add(line) })
        stream.on('error', (e: Error) => console.error(`빌드 출력을 읽지 못했습니다(${id})`, e))
      })
      run.child.on('error', (e: Error) => console.error(`빌드 프로세스 오류(${id})`, e))
      run.child.once('exit', (code: number | null) => {
        // 마지막 출력이 들어올 시간을 잠깐 준 뒤 끝낸다
        let finished = false
        const finish = (): void => {
          if (finished) return
          finished = true
          for (const s of splitters) for (const line of s.flush()) add(line)
          done(code)
        }
        run.child.once('close', finish)
        setTimeout(finish, 200)
      })
    })
  }

  private patch(id: ServiceId, patch: Partial<BuildStatus>): void {
    this.set(id, { ...this.status[id], ...patch })
  }

  /**
   * 방금 끝난 빌드 중 성공한 것들의 결과 폴더를 납품 폴더 하나({데이터 폴더}/{업체}/builds/{시각})에
   * 나누지 않고 한데 복사하고 그 폴더만 연다. 같은 이름의 파일은 나중에 복사한 쪽이 덮어쓰고 로그에 남긴다.
   * 원본은 건드리지 않는다. 성공한 것이 없으면 폴더를 만들지 않는다.
   * includeDb 면 zip 을 만들기 전에 현재 DB 를 납품 폴더 안에 내보낸다(그래서 zip 에도 들어간다).
   */
  private async deliver(client: string, ids: ServiceId[], includeDb = false): Promise<void> {
    const ready = ids.filter((id) => {
      const s = this.status[id]
      return s.state === 'done' && s.client === client && s.sourceDir !== '' && !s.copying
    })
    if (ready.length === 0) return
    let base = ''
    try {
      base = deliveryDir(this.options.dataDir?.() ?? '', client, new Date())
    } catch (e: unknown) {
      console.error('데이터 폴더를 읽지 못했습니다', e)
    }
    if (base === '') {
      for (const id of ready) this.patch(id, { note: NO_DATA_DIR })
      return
    }
    const dir = freeDeliveryDir(base)
    for (const id of ready) this.patch(id, { copying: true })
    let copied = 0
    for (const id of ready) {
      try {
        const clash = await sameNames(this.status[id].sourceDir, dir)
        await cp(this.status[id].sourceDir, dir, { recursive: true })
        copied++
        this.log(id, mark('납품 폴더로 복사', dir), 'info', true)
        if (clash.length > 0) this.log(id, mark('이름이 겹쳐 덮어씀', clash.join(', ')), 'error', true)
        this.patch(id, { copying: false, outDir: dir })
      } catch (e: unknown) {
        console.error(`납품 폴더로 복사하지 못했습니다(${id})`, e)
        const reason = e instanceof Error ? e.message : String(e)
        this.log(id, mark('납품 폴더로 복사 실패', reason), 'error', true)
        this.patch(id, { copying: false, note: `납품 폴더로 복사하지 못했습니다: ${reason}` })
      }
    }
    if (copied === 0) return
    const delivered = ready.filter((id) => this.status[id].outDir === dir)
    const dbDir = includeDb ? await this.exportDb(client, dir, delivered) : ''
    // 납품 폴더 옆에 같은 이름의 zip 도 만든다({시각}.zip). 실패해도 폴더는 그대로 쓴다.
    const zip = `${dir}.zip`
    let zipped = false
    for (const id of delivered) this.patch(id, { copying: true })
    try {
      await zipFolder(dir, zip, dbDir)
      zipped = true
      for (const id of delivered) this.log(id, mark('zip 으로 묶음', zip), 'info', true)
    } catch (e: unknown) {
      console.error('납품 폴더를 zip 으로 묶지 못했습니다', e)
      const reason = e instanceof Error ? e.message : String(e)
      for (const id of delivered) this.log(id, mark('zip 으로 묶지 못함', reason), 'error', true)
    }
    for (const id of delivered) this.patch(id, { copying: false })
    let err = ''
    try {
      if (zipped && this.options.reveal) this.options.reveal(zip)
      else err = (await this.options.openFolder?.(dir)) ?? ''
    } catch (e: unknown) {
      console.error('납품 폴더를 열지 못했습니다', e)
      err = e instanceof Error ? e.message : String(e)
    }
    if (err !== '') for (const id of ready) if (this.status[id].outDir === dir) this.patch(id, { note: `납품 폴더를 열지 못했습니다: ${err}` })
  }

  /**
   * 현재 DB 를 납품 폴더·zip 과 같은 자리의 {시각}-db 폴더에 내보내고 그 경로를 돌려준다(못 내보냈으면 ''). 던지지 않는다.
   * 막혀 있으면 건너뛰고, 실패하면 이번에 만든 반쯤 된 폴더를 치운다. 어느 경우든 이유를 로그와 note 로 남긴다.
   */
  private async exportDb(client: string, dir: string, ids: ServiceId[]): Promise<string> {
    if (ids.length === 0) return ''
    let exported = ''
    const logAll = (text: string, level: LogLevel): void => { for (const id of ids) this.log(id, text, level, true) }
    const noteAll = (note: string): void => { for (const id of ids) this.patch(id, { note }) }
    const dumpDb = this.options.dumpDb
    let why = ''
    try {
      why = dumpDb ? this.options.dbBlocked?.(client) ?? '' : 'DB 를 내보낼 수 없는 환경입니다.'
    } catch (e: unknown) {
      console.error('DB 를 내보낼 수 있는지 확인하지 못했습니다', e)
      why = e instanceof Error ? e.message : String(e)
    }
    if (why !== '' || !dumpDb) {
      logAll(mark('DB 내보내기 건너뜀', why), 'error')
      noteAll(`DB 는 내보내지 않았습니다: ${why}`)
      return ''
    }
    // 이름을 고르는 것부터 표시를 켜는 것까지 기다림 없이 한 번에 한다(그 사이에 전환이 끼어들지 못하게)
    const target = freeDbFolder(dir)
    this.dbDumping = true
    for (const id of ids) this.patch(id, { copying: true, dbDump: { done: 0, total: 0 } })
    logAll(mark('DB 내보내기 시작', target), 'info')
    try {
      const count = await dumpDb(target, (done, total) => {
        for (const id of ids) this.patch(id, { dbDump: { done, total } })
      })
      logAll(mark('DB 내보내기 완료', `파일 ${count}개`), 'info')
      exported = target
    } catch (e: unknown) {
      console.error('납품 폴더에 DB 를 내보내지 못했습니다', e)
      const reason = oneLine(e instanceof Error ? e.message : String(e))
      logAll(mark('DB 내보내기 실패', reason), 'error')
      // 고른 이름(과 덤프가 잠깐 쓰는 .tmp/.old)은 시작 전에 비어 있던 것이므로 이번 실행에서 만든 것이다
      for (const p of [target, `${target}.tmp`, `${target}.old`]) {
        try {
          await rm(p, { recursive: true, force: true })
        } catch (re: unknown) {
          console.error(`반쯤 만든 DB 폴더를 지우지 못했습니다: ${p}`, re)
          logAll(mark('반쯤 만든 DB 폴더를 지우지 못함', p), 'error')
        }
      }
      noteAll(`DB 를 내보내지 못했습니다(빌드 결과와 zip 은 그대로 만듭니다): ${reason}`)
    } finally {
      this.dbDumping = false
      for (const id of ids) this.patch(id, { dbDump: null })
    }
    return exported
  }
}

