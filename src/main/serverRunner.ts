import { spawn, type ChildProcess } from 'node:child_process'
import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ClientProfile, ServiceConfig } from '@shared/client'
import {
  LOG_CAPACITY, SERVICE_IDS, hostFromUrl, isAlive, stoppedStatus,
  type AllResult, type LogBatch, type LogLevel, type LogLine, type OpResult, type ServerSnapshot, type ServiceId, type ServiceStatus
} from '@shared/server'
import { LineSplitter, RingBuffer, guessLevel, markerText, portFromUrl, stripAnsi } from '@shared/serverLog'
import { canConnect, freePort, killTree, parseBusyPorts, killTreeSync, sleep, treeListeningPorts, waitGone, waitPortClosed } from './processTree'

export interface RunnerOptions {
  /** 상태가 바뀔 때마다 전체 상태를 알린다 */
  onStatus?: (snapshot: ServerSnapshot) => void
  /** 로그를 flushMs 주기로 묶어 알린다 */
  onLogs?: (batch: LogBatch) => void
  flushMs?: number
  pollMs?: number
  /**
   * 백엔드 서버를 띄울 때마다 불러 자식 프로세스 환경에 더할 변수(DB 비밀번호 등)를 받는다. 프론트엔드에는 쓰지 않는다.
   * 값은 비밀일 수 있어 명령줄·로그·상태·오류 문구 어디에도 남기지 않는다. notice 는 값 없이 사용자에게 알릴 문구.
   */
  backendEnv?: () => ExtraEnv
  /**
   * 접속 주소가 없는 서비스의 준비 확인: 프로세스 트리(자식·손자 포함)가 듣고 있는 TCP 포트를 돌려준다.
   * 확인할 수 없는 환경이면 null(그때는 프로세스가 뜨면 바로 running, 포트 확인 못 함). 기본은 netstat + 프로세스 목록.
   */
  treePorts?: (pid: number) => Promise<number[] | null>
  /** 주소 없는 서비스가 듣는 포트를 이 시간 안에 찾지 못하면, 살아 있는 한 running(포트 확인 못 함)으로 넘긴다. 기본 120초 */
  readyTimeoutMs?: number
  /** 주소 없는 서비스의 포트 확인 주기. 기본 1.5초 */
  treePollMs?: number
}

/** 주소 없는 서비스가 듣는 포트를 기다리는 기본 시간 */
export const READY_TIMEOUT_MS = 120000
/** 자식 프로세스에 더할 환경 변수와, 사용자에게 알릴 문구(없으면 '') */
export interface ExtraEnv { env: Record<string, string>; notice: string }

/** 추가 환경 변수를 받지 못했을 때(주입한 함수가 던짐) 보일 문구 */
const EXTRA_ENV_FAILED = '추가 환경 변수를 읽지 못해 넘기지 않았습니다.'

/**
 * 부모 환경에 추가 변수를 얹은 새 환경. Windows 는 변수 이름의 대소문자를 가리지 않으므로
 * 같은 이름(대소문자만 다른 것 포함)이 이미 있으면 지우고 넣는다. extra 가 비면 undefined(부모 환경 그대로).
 */
export function mergeEnv(base: NodeJS.ProcessEnv, extra: Record<string, string>, win = process.platform === 'win32'): NodeJS.ProcessEnv | undefined {
  const names = Object.keys(extra)
  if (names.length === 0) return undefined
  const out: NodeJS.ProcessEnv = { ...base }
  if (win) {
    const wanted = new Set(names.map((n) => n.toUpperCase()))
    for (const key of Object.keys(out)) if (wanted.has(key.toUpperCase())) delete out[key]
  }
  for (const n of names) out[n] = extra[n]
  return out
}
export interface StartAllOptions {
  /** true 면 이미 떠 있는 서비스도 종료 후 다시 띄운다. 기본은 떠 있는 서비스를 그대로 둔다. */
  restart?: boolean
}

/** 한 번의 실행(자식 프로세스 하나) */
interface Run {
  child: ChildProcess
  pid: number
  exited: boolean
  /** 우리가 종료시키는 중이면 true(스스로 끝난 것과 구분) */
  stopping: boolean
  host: string
  port: number | null
  /** 출력에서 "이미 사용 중"이라고 나온 포트. 이것 때문에 꺼졌으면 정리하고 한 번 다시 띄운다 */
  busyPorts: number[]
  /** 포트를 정리하고 다시 띄운 실행이면 true(다시 시도는 한 번만) */
  retried: boolean
}

interface Slot {
  status: ServiceStatus
  run: Run | null
  logs: RingBuffer<LogLine>
  seq: number
  pending: LogLine[]
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function newSlot(): Slot {
  return { status: stoppedStatus(), run: null, logs: new RingBuffer<LogLine>(LOG_CAPACITY), seq: 0, pending: [] }
}

/**
 * 서버 실행기. 한 번에 한 업체(활성 업체)의 프론트엔드/백엔드 서버만 띄운다.
 * 시작·종료 요청은 들어온 순서대로 하나씩 처리하고, 모든 메서드는 실패를 던지지 않고 결과로 돌려준다.
 */
export class ServerRunner {
  private active = ''
  private readonly slots: Record<ServiceId, Slot> = { frontend: newSlot(), backend: newSlot() }
  private queue: Promise<unknown> = Promise.resolve()
  private flushTimer: NodeJS.Timeout | null = null
  private readonly waiters = new Set<() => void>()
  private readonly flushMs: number
  private readonly pollMs: number

  constructor(private readonly options: RunnerOptions = {}) {
    this.flushMs = options.flushMs ?? 50
    this.pollMs = options.pollMs ?? 250
  }

  snapshot(): ServerSnapshot {
    return {
      active: this.active,
      services: { frontend: { ...this.slots.frontend.status }, backend: { ...this.slots.backend.status } }
    }
  }

  /** 보관 중인 로그(서비스별 최근 5,000줄) */
  getLogs(id: ServiceId): LogLine[] {
    return this.slots[id].logs.toArray()
  }

  clearLogs(id: ServiceId): void {
    this.slots[id].logs.clear()
    this.slots[id].pending = []
  }

  /** 서버 출력이 아닌 줄을 그 서비스의 로그에 남긴다(전환 중의 npm install 출력, 빌드 출력 등). mark 는 구분 줄 */
  appendLog(id: ServiceId, text: string, level?: LogLevel, mark = false): void {
    const clean = stripAnsi(text)
    this.addLine(id, clean, level ?? guessLevel(clean), mark)
  }

  /** 한 서비스를 시작한다. 이미 떠 있으면 종료 후 다시 띄운다. 다른 업체가 활성이면 그 업체의 서버를 먼저 모두 종료한다. */
  start(client: string, id: ServiceId, config: ServiceConfig): Promise<OpResult> {
    return this.lock(() => this.startNow(client, id, config))
  }

  stop(id: ServiceId): Promise<OpResult> {
    return this.lock(async () => {
      const r = await this.stopNow(id)
      this.releaseIfIdle()
      return r
    })
  }

  /** 프로필의 서비스를 모두 시작한다. 프로세스가 뜨면(또는 시작하지 못하면) 끝난다. running 까지 기다리려면 waitUntilSettled 를 쓴다. */
  startAll(client: string, profile: ClientProfile, opt: StartAllOptions = {}): Promise<AllResult> {
    return this.lock(async () => {
      const result: AllResult = { ok: true, frontend: null, backend: null }
      if (this.active !== '' && this.active !== client) await this.switchAway()
      for (const id of SERVICE_IDS) {
        const config = profile[id]
        if (!config) {
          // 프로필에서 빠진 서비스가 이전 실행으로 떠 있으면 내린다
          if (isAlive(this.slots[id].status)) await this.stopNow(id)
          continue
        }
        const r = opt.restart !== true && this.active === client && isAlive(this.slots[id].status)
          ? { ok: true as const }
          : await this.startNow(client, id, config)
        result[id] = r
        if (!r.ok) result.ok = false
      }
      return result
    })
  }

  /** 떠 있는 서버를 모두 종료하고, 프로세스 트리와 포트가 정리된 것을 확인한 뒤 끝난다. */
  stopAll(): Promise<AllResult> {
    return this.lock(async () => {
      const result = await this.stopAllNow()
      this.releaseIfIdle()
      return result
    })
  }

  /** 서비스가 starting 을 벗어날 때까지 기다린다(running / exited / error / stopped). 시간이 지나면 그때의 상태를 돌려준다. */
  waitUntilSettled(id: ServiceId, timeoutMs: number): Promise<ServiceStatus> {
    return new Promise((done) => {
      const finish = (): void => {
        clearTimeout(timer)
        this.waiters.delete(check)
        done({ ...this.slots[id].status })
      }
      const check = (): void => {
        if (this.slots[id].status.state !== 'starting') finish()
      }
      const timer = setTimeout(finish, timeoutMs)
      this.waiters.add(check)
      check()
    })
  }

  /** 기다릴 수 없는 순간(프로세스 종료 직전)에 남은 프로세스 트리를 동기로 정리한다 */
  killAllSync(): void {
    for (const id of SERVICE_IDS) {
      const run = this.slots[id].run
      if (!run || run.exited) continue
      run.stopping = true
      killTreeSync(run.pid)
    }
  }

  /** 모두 종료하고 타이머를 정리한다 */
  async dispose(): Promise<void> {
    try {
      await this.stopAll()
    } catch (e: unknown) {
      console.error('서버를 정리하지 못했습니다', e)
      this.killAllSync()
    }
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    this.flush()
  }

  // ───────── 내부 ─────────

  private lock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn)
    this.queue = next.catch(() => undefined)
    return next
  }

  private setStatus(id: ServiceId, patch: Partial<ServiceStatus>): void {
    const slot = this.slots[id]
    slot.status = { ...slot.status, ...patch }
    this.emitStatus()
  }

  private emitStatus(): void {
    try {
      this.options.onStatus?.(this.snapshot())
    } catch (e: unknown) {
      console.error('서버 상태를 전달하지 못했습니다', e)
    }
    for (const w of [...this.waiters]) w()
  }

  /** 모든 서비스가 중지 상태면 활성 업체를 비운다(종료됨·오류 표시가 남아 있으면 유지) */
  private releaseIfIdle(): void {
    if (this.active === '') return
    if (SERVICE_IDS.every((id) => this.slots[id].status.state === 'stopped')) {
      this.active = ''
      this.emitStatus()
    }
  }

  /** 다른 업체로 넘어가기 전: 떠 있는 서버를 모두 내리고 이전 업체의 종료됨·오류 표시도 지운다 */
  private async switchAway(): Promise<void> {
    await this.stopAllNow()
    for (const id of SERVICE_IDS) this.slots[id].status = stoppedStatus()
    this.active = ''
    this.emitStatus()
  }

  private async stopAllNow(): Promise<AllResult> {
    const [frontend, backend] = await Promise.all([this.stopNow('frontend'), this.stopNow('backend')])
    return { ok: frontend.ok && backend.ok, frontend, backend }
  }

  /** 주입받은 함수로 백엔드 추가 환경 변수를 받는다. 던지면 아무것도 넘기지 않고 값 없는 문구로 알린다 */
  private extraEnv(): ExtraEnv {
    if (!this.options.backendEnv) return { env: {}, notice: '' }
    try {
      return this.options.backendEnv()
    } catch (e: unknown) {
      // 오류 내용에 값이 섞일 수 있으므로 종류만 남긴다
      console.error('추가 환경 변수를 읽지 못했습니다', e instanceof Error ? e.name : typeof e)
      return { env: {}, notice: EXTRA_ENV_FAILED }
    }
  }

  private fail(id: ServiceId, error: string): OpResult {
    this.addLine(id, markerText('시작 실패', Date.now(), error), 'error', true)
    this.setStatus(id, { state: 'error', error, exitCode: null, pid: null })
    return { ok: false, error }
  }

  private async startNow(client: string, id: ServiceId, config: ServiceConfig, retried = false): Promise<OpResult> {
    try {
      if (this.active !== '' && this.active !== client) await this.switchAway()
      this.active = client
      const slot = this.slots[id]
      if (slot.run && !slot.run.exited) {
        const stopped = await this.stopNow(id)
        if (!stopped.ok) return stopped
      }

      if (!isDirectory(config.path)) return this.fail(id, `폴더를 찾지 못했습니다: ${config.path}`)
      const dir = resolve(config.path, config.cwd.trim() === '' ? '.' : config.cwd)
      if (!isDirectory(dir)) return this.fail(id, `폴더를 찾지 못했습니다: ${dir}`)
      if (config.command.trim() === '') return this.fail(id, '실행 명령어가 비어 있습니다.')

      const port = portFromUrl(config.url)
      const host = hostFromUrl(config.url)
      if (port !== null && await canConnect(host, port, 800)) {
        // 다른 프로그램이 포트를 쓰고 있으면 찾아서 종료하고 계속한다
        this.addLine(id, markerText('포트 정리', Date.now(), `포트 ${port} 을 쓰고 있는 프로그램을 종료합니다`), 'info', true)
        if (!(await freePort(host, port))) {
          return this.fail(id, `포트 ${port} 을 쓰고 있는 프로그램을 종료하지 못했습니다. 직접 종료한 뒤 다시 시도해 주세요.`)
        }
      }

      // 백엔드만: 추가 환경 변수(DB 비밀번호 등). 값은 환경으로만 넘기고 명령줄·로그에는 싣지 않는다
      const extra = id === 'backend' ? this.extraEnv() : { env: {}, notice: '' }
      if (extra.notice !== '') this.addLine(id, markerText('환경 변수', Date.now(), extra.notice), 'error', true)

      // 명령은 "npm run serve" 같은 임의의 문자열이라 셸을 거친다. Windows 밖에서는 그룹째 종료할 수 있게 detached 로 띄운다.
      const child = spawn(config.command, [], {
        cwd: dir, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32',
        env: mergeEnv(process.env, extra.env)
      })
      const spawned = await new Promise<string>((done) => {
        child.once('spawn', () => done(''))
        child.once('error', (e: Error) => done(e.message))
      })
      if (spawned !== '' || child.pid === undefined) return this.fail(id, `서버를 시작하지 못했습니다: ${spawned}`)

      const run: Run = { child, pid: child.pid, exited: false, stopping: false, host, port, busyPorts: [], retried }
      slot.run = run
      this.addLine(id, markerText('시작', Date.now(), config.command), 'info', true)
      this.attach(id, run, client, config)
      // 준비될 때까지 starting: 주소가 있으면 그 포트가 열릴 때, 없으면 프로세스 트리가 포트를 듣기 시작할 때 running
      this.setStatus(id, { state: 'starting', exitCode: null, error: '', notice: extra.notice, ports: [], noPort: false, pid: run.pid, startedAt: Date.now() })
      if (port !== null) void this.watchPort(id, run, port)
      else void this.watchTree(id, run)
      return { ok: true }
    } catch (e: unknown) {
      console.error(`서버 시작 실패(${id})`, e)
      return this.fail(id, `서버를 시작하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  /** 출력 수집과 종료 감지를 건다 */
  private attach(id: ServiceId, run: Run, client: string, config: ServiceConfig): void {
    const slot = this.slots[id]
    const splitters = [new LineSplitter(), new LineSplitter()]
    const streams = [run.child.stdout, run.child.stderr]
    streams.forEach((stream, i) => {
      if (!stream) return
      stream.setEncoding('utf8')
      stream.on('data', (chunk: string) => {
        if (slot.run !== run) return
        for (const line of splitters[i].push(chunk)) {
          for (const p of parseBusyPorts(line)) if (!run.busyPorts.includes(p)) run.busyPorts.push(p)
          this.addOutput(id, line)
        }
      })
      stream.on('error', (e: Error) => console.error(`서버 출력을 읽지 못했습니다(${id})`, e))
    })
    run.child.on('error', (e: Error) => console.error(`서버 프로세스 오류(${id})`, e))
    run.child.once('exit', (code: number | null) => {
      run.exited = true
      if (run.stopping || slot.run !== run) return
      // 스스로 끝남: 마지막 출력이 들어올 시간을 잠깐 준 뒤 상태를 바꾼다
      const finalize = (): void => {
        if (slot.run !== run || run.stopping) return
        for (const s of splitters) for (const line of s.flush()) this.addOutput(id, line)
        this.addLine(id, markerText('종료됨', Date.now(), code === null ? '' : `코드 ${code}`), code === 0 ? 'info' : 'error', true)
        this.setStatus(id, { state: 'exited', exitCode: code, pid: null })
        // 포트를 다른 프로그램이 쓰고 있어서 꺼졌으면: 그 프로그램을 종료하고 한 번 다시 띄운다
        if (code !== 0 && !run.retried && run.busyPorts.length > 0 && this.active === client) {
          const ports = [...run.busyPorts]
          void this.lock(async () => {
            if (slot.run !== run || this.active !== client) return
            this.addLine(id, markerText('포트 정리', Date.now(), `포트 ${ports.join(', ')} 을 쓰고 있는 프로그램을 종료하고 다시 시작합니다`), 'info', true)
            for (const p of ports) await freePort(run.host, p)
            await this.startNow(client, id, config, true)
          }).catch((e: unknown) => console.error(`서버를 다시 시작하지 못했습니다(${id})`, e))
        }
      }
      let done = false
      const once = (): void => {
        if (done) return
        done = true
        finalize()
      }
      run.child.once('close', once)
      setTimeout(once, 200)
    })
  }

  /** 포트에 연결될 때까지 살핀다. 연결되면 running */
  private async watchPort(id: ServiceId, run: Run, port: number): Promise<void> {
    const slot = this.slots[id]
    try {
      while (slot.run === run && !run.exited && !run.stopping) {
        if (await canConnect(run.host, port, 500)) {
          if (slot.run === run && !run.exited && !run.stopping && slot.status.state === 'starting') this.setStatus(id, { state: 'running', ports: [port] })
          return
        }
        await sleep(this.pollMs)
      }
    } catch (e: unknown) {
      console.error(`포트 확인 실패(${id})`, e)
    }
  }

  /**
   * 주소가 없는 서비스: 프로세스 트리가 TCP 포트를 듣기 시작하면 running. 매번 트리를 새로 구한다(nodemon 처럼 자식이 바뀔 수 있다).
   * 제한 시간 안에 듣는 포트가 안 생기면 살아 있는 한 running 으로 넘기고 "포트 확인 못 함"을 남긴다. 그 사이에 죽으면 attach 가 exited 로 바꾼다.
   */
  private async watchTree(id: ServiceId, run: Run): Promise<void> {
    const slot = this.slots[id]
    const live = (): boolean => slot.run === run && !run.exited && !run.stopping && slot.status.state === 'starting'
    const deadline = Date.now() + (this.options.readyTimeoutMs ?? READY_TIMEOUT_MS)
    const probe = this.options.treePorts ?? treeListeningPorts
    try {
      while (live()) {
        let ports: number[] | null = null
        try {
          ports = await probe(run.pid)
        } catch (e: unknown) {
          console.error(`듣는 포트를 확인하지 못했습니다(${id})`, e)
        }
        if (!live()) return
        if (ports === null) {
          // 확인할 방법이 없다: 예전처럼 프로세스가 뜬 것으로 준비됨으로 본다
          this.setStatus(id, { state: 'running', noPort: true })
          return
        }
        if (ports.length > 0) {
          this.setStatus(id, { state: 'running', ports })
          return
        }
        if (Date.now() >= deadline) {
          this.addLine(id, markerText('포트 확인 못 함', Date.now(), '듣는 포트가 없어 프로세스가 살아 있는 것만 보고 실행 중으로 표시합니다'), 'warn', true)
          this.setStatus(id, { state: 'running', noPort: true })
          return
        }
        await sleep(Math.min(this.options.treePollMs ?? 1500, Math.max(0, deadline - Date.now())))
      }
    } catch (e: unknown) {
      console.error(`준비 확인 실패(${id})`, e)
    }
  }

  private async stopNow(id: ServiceId): Promise<OpResult> {
    const slot = this.slots[id]
    const run = slot.run
    try {
      if (!run || run.exited) {
        // 떠 있는 것이 없으면 종료됨·오류 표시만 지운다
        slot.run = null
        if (slot.status.state !== 'stopped') this.setStatus(id, stoppedStatus())
        return { ok: true }
      }
      run.stopping = true
      const killed = await killTree(run.pid)
      const pids = [...new Set([run.pid, ...killed])]
      let left = await waitGone(pids, 4000)
      if (left.length > 0) {
        await Promise.all(left.map((pid) => killTree(pid)))
        left = await waitGone(left, 3000)
      }
      const portClosed = run.port === null || await waitPortClosed(run.host, run.port, 4000)
      run.child.stdout?.removeAllListeners('data')
      run.child.stderr?.removeAllListeners('data')
      slot.run = null
      if (left.length > 0) return this.stopFailed(id, `프로세스를 종료하지 못했습니다(PID ${left.join(', ')}). 작업 관리자에서 직접 종료해 주세요.`)
      if (!portClosed) return this.stopFailed(id, `서버를 종료했지만 포트 ${run.port} 이 아직 열려 있습니다. 다른 프로그램이 쓰고 있는지 확인해 주세요.`)
      this.addLine(id, markerText('종료', Date.now()), 'info', true)
      this.setStatus(id, stoppedStatus())
      return { ok: true }
    } catch (e: unknown) {
      console.error(`서버 종료 실패(${id})`, e)
      slot.run = null
      return this.stopFailed(id, `서버를 종료하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  private stopFailed(id: ServiceId, error: string): OpResult {
    this.addLine(id, markerText('종료 실패', Date.now(), error), 'error', true)
    this.setStatus(id, { state: 'error', error, exitCode: null, pid: null })
    return { ok: false, error }
  }

  private addOutput(id: ServiceId, raw: string): void {
    const text = stripAnsi(raw)
    this.addLine(id, text, guessLevel(text), false)
  }

  private addLine(id: ServiceId, text: string, level: LogLevel, mark: boolean): void {
    const slot = this.slots[id]
    const line: LogLine = { seq: ++slot.seq, time: Date.now(), level, text, mark }
    slot.logs.push(line)
    slot.pending.push(line)
    // 화면이 받아도 버릴 만큼 밀린 줄은 보내지 않는다
    if (slot.pending.length > LOG_CAPACITY * 2) slot.pending = slot.pending.slice(-LOG_CAPACITY)
    if (this.flushTimer === null) this.flushTimer = setTimeout(() => this.flush(), this.flushMs)
  }

  private flush(): void {
    this.flushTimer = null
    for (const id of SERVICE_IDS) {
      const slot = this.slots[id]
      if (slot.pending.length === 0) continue
      const lines = slot.pending.length > LOG_CAPACITY ? slot.pending.slice(-LOG_CAPACITY) : slot.pending
      slot.pending = []
      try {
        this.options.onLogs?.({ service: id, lines })
      } catch (e: unknown) {
        console.error('로그를 전달하지 못했습니다', e)
      }
    }
  }
}
