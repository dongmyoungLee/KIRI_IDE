import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { spawn, type IPty } from 'node-pty'
import {
  DEFAULT_TERMINAL_SIZE, appendReplay, clampSize, nextTitle, shellOf, shellSpec, startupInput, terminalEnv,
  type KillResult, type ShellKind, type TerminalChunk, type TerminalInfo, type TerminalKind, type TerminalReplay, type TerminalSize, type TerminalWhere
} from '@shared/terminal'
import { claudeTabLine, isSessionId, noteCommand } from '@shared/claudeAccount'
import { RESUME_FAILED_NOTE, RESUME_NOTE, RESUME_WATCH_MS, RESUME_WATCH_TAIL, isResumeFailure, type SavedClaudeTab } from '@shared/claudeTabs'
import { killTree, killTreeSync, waitGone } from './processTree'
import { detectShellExe } from './shellPaths'

export interface TerminalManagerOptions {
  /** 출력을 flushMs 주기로 묶어 알린다 */
  onData?: (chunk: TerminalChunk) => void
  /** 터미널이 생기거나 끝나거나 닫힐 때마다 전체 목록을 알린다 */
  onChange?: (list: TerminalInfo[]) => void
  flushMs?: number
  /** 셸 실행 파일 경로를 찾는 방법(기본: PATH 와 기본 설치 위치에서 탐지) */
  shellExe?: (shell: ShellKind) => string
  /** Claude 탭에 붙일 새 세션 ID 를 만드는 방법(기본: 무작위 UUID) */
  newSessionId?: () => string
}

/** 셸을 띄우는 데 필요한 설정값(설정 화면의 터미널 구역) */
export interface LaunchOptions {
  cols: number
  rows: number
  defaultShell: ShellKind
  /** Claude 탭이 셸 안에서 실행할 명령어 */
  claudeCommand: string
  /** 셸에 넘길 환경(현재 Claude 계정의 환경). 없으면 앱의 환경 */
  env?: Record<string, string>
  /** 그 환경이 속한 Claude 계정 id */
  account?: string
  /** Claude 탭에 --settings 로 줄 설정 파일(사용량 수집). 없으면 붙이지 않는다 */
  settingsFile?: string
  /** Claude 탭에 --append-system-prompt-file 로 줄 글 파일(지금 업체의 작업 환경). 없으면 붙이지 않는다 */
  contextFile?: string
  /** Claude 탭에 --add-dir 로 함께 붙일 그 업체의 옵시디언 노트 폴더. 없으면 붙이지 않는다 */
  notesDir?: string
}

/**
 * 같은 탭에서 다시 띄우는 방법.
 *   session: new 새 세션 ID 로 새 대화 / resume 그 탭의 세션을 --resume 으로 이어 연다 / reuse 같은 세션 ID 로 새 대화(대화 파일이 아직 없을 때)
 *   note: 다시 띄운 뒤 화면에 남길 한 줄(Claude 탭: 셸이 명령 앞에서 찍는다)
 */
export interface RestartHow {
  session?: 'new' | 'resume' | 'reuse'
  note?: string
  /** true 면 opt 의 크기 대신 그 탭이 쓰던 크기로 띄운다(화면이 요청하지 않은 다시 열기) */
  keepSize?: boolean
}

export interface OpenRequest extends LaunchOptions {
  client: string
  kind: TerminalKind
  /** 작업 폴더(이미 정해진 절대 경로) */
  cwd: string
  /** 연 쪽(기본 백엔드) */
  where?: TerminalWhere
  /** Claude 탭이 --add-dir 로 함께 열 다른 쪽 저장소 폴더. 없으면 '' */
  addDir?: string
  /** 셸이 뜬 뒤 대신 입력할 내용을 직접 정한다(로그인 창). 주면 탭 종류의 기본 입력 대신 이것을 쓴다 */
  startup?: string
}

interface Session {
  info: TerminalInfo
  /** 직접 정한 시작 입력(로그인 창). 없으면 null */
  startup: string | null
  /** 마지막으로 띄울 때 쓴 설정. 이어 열지 못했을 때 같은 환경에서 새 대화로 다시 띄우는 데 쓴다 */
  lastOpt: LaunchOptions | null
  /** 마지막으로 맞춘 크기 */
  size: TerminalSize
  /** 떠 있는 셸. 끝났으면 null */
  pty: IPty | null
  /** node-pty 에 든 conpty.dll 로 띄웠으면 true, Windows 기본 ConPTY 로 띄웠으면 false */
  bundled: boolean
  /** 우리가 종료시키는 중이면 true(스스로 끝난 것과 구분) */
  closing: boolean
  /** 탭을 닫는 중이면 true. 프로세스가 사라지기를 기다리는 동안 목록과 이름 번호에서 뺀다. */
  removing: boolean
  /** 진행 중인 종료 작업. 같은 터미널을 여러 곳에서 동시에 종료해도 한 번만 한다. */
  ending: Promise<number[]> | null
  replay: TerminalReplay
  /** 지금까지 화면으로 보낸 출력의 글자 수 */
  total: number
  pending: string
}

const NOTHING: KillResult = { ok: true, closed: 0, left: [] }

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * 터미널 관리자. 업체별로 여러 개의 셸(pty)을 띄우고, 출력 전달·크기 변경·프로세스 트리 종료를 맡는다.
 * 터미널은 업체에 속하며, 화면이 다른 업체를 보고 있어도 계속 돈다.
 */
export class TerminalManager {
  private readonly sessions = new Map<string, Session>()
  private counter = 0
  private flushTimer: NodeJS.Timeout | null = null
  private readonly flushMs: number
  private readonly shellExe: (shell: ShellKind) => string
  private readonly newSessionId: () => string

  constructor(private readonly options: TerminalManagerOptions = {}) {
    this.flushMs = options.flushMs ?? 8
    this.shellExe = options.shellExe ?? detectShellExe
    this.newSessionId = options.newSessionId ?? randomUUID
  }

  /** 열려 있는 터미널 전체(연 순서) */
  list(): TerminalInfo[] {
    return this.open().map((s) => ({ ...s.info }))
  }

  /** 그 업체의 실행 중인 터미널 수(스스로 끝난 것은 세지 않는다) */
  countByClient(client: string): number {
    let n = 0
    for (const s of this.open()) if (s.info.client === client && s.info.state === 'running') n++
    return n
  }

  /** 보관 중인 최근 출력. 화면이 터미널을 (다시) 붙일 때 쓴다. */
  replay(id: string): TerminalReplay {
    const s = this.sessions.get(id)
    if (!s) return { data: '', offset: 0 }
    this.flushSession(s)
    return { ...s.replay }
  }

  /** 새 터미널을 연다. 열지 못하면 사용자에게 보일 문구로 던진다. */
  async create(req: OpenRequest): Promise<TerminalInfo> {
    if (!isDirectory(req.cwd)) throw new Error(`폴더를 찾지 못했습니다: ${req.cwd}`)
    const titles = this.open().filter((s) => s.info.client === req.client).map((s) => s.info.title)
    const session: Session = {
      info: {
        id: `term-${++this.counter}`, client: req.client, kind: req.kind, title: nextTitle(req.kind, titles),
        cwd: req.cwd, where: req.where ?? 'backend', addDir: req.kind === 'claude' ? req.addDir ?? '' : '',
        state: 'exited', exitCode: null, pid: null, account: '', sessionId: '', usage: false, context: false, notes: false, resumeFailed: false
      },
      startup: req.startup ?? null, lastOpt: null, size: clampSize(req.cols, req.rows), pty: null, bundled: false, closing: false, removing: false, ending: null, replay: { data: '', offset: 0 }, total: 0, pending: ''
    }
    this.launch(session, req)
    this.sessions.set(session.info.id, session)
    this.emitChange()
    return { ...session.info }
  }

  /**
   * 앱을 켤 때 저장돼 있던 Claude 탭을 되살린다. 프로세스는 띄우지 않고 "이어 열기 대기" 탭으로 목록에만 올린다(wake 가 띄운다).
   * 같은 세션의 탭이 이미 있으면 그 탭을 돌려준다.
   */
  restore(tab: SavedClaudeTab): TerminalInfo {
    const same = this.open().find((s) => s.info.sessionId === tab.sessionId)
    if (same) return { ...same.info }
    const session: Session = {
      info: {
        id: `term-${++this.counter}`, client: tab.client, kind: 'claude', title: tab.title, cwd: tab.cwd, where: tab.where, addDir: tab.addDir,
        state: 'waiting', exitCode: null, pid: null, account: '', sessionId: tab.sessionId, usage: false, context: false, notes: false, resumeFailed: false
      },
      startup: null, lastOpt: null, size: { ...DEFAULT_TERMINAL_SIZE }, pty: null, bundled: false, closing: false, removing: false, ending: null, replay: { data: '', offset: 0 }, total: 0, pending: ''
    }
    this.sessions.set(session.info.id, session)
    this.emitChange()
    return { ...session.info }
  }

  /**
   * 대기 중인 탭을 띄운다: 저장된 세션을 --resume 으로 이어 연다(첫 프롬프트는 붙지 않는다).
   * 이미 띄운 탭이면 아무것도 하지 않는다(화면이 두 번 불러도 한 번만 뜬다).
   */
  async wake(id: string, opt: LaunchOptions): Promise<TerminalInfo> {
    const s = this.sessions.get(id)
    if (!s || s.removing) throw new Error('터미널을 찾지 못했습니다.')
    if (s.info.state !== 'waiting') return { ...s.info }
    if (!isDirectory(s.info.cwd)) throw new Error(`폴더를 찾지 못했습니다: ${s.info.cwd}`)
    s.closing = false
    // 전환으로 멈춰 둔 탭에는 이전 화면이 남아 있다. 새 셸이 그 위에 겹쳐 그리지 않게 위로 밀어 올린다
    if (s.total > 0 || s.pending !== '') this.freshScreen(s)
    this.launch(s, opt, 'resume', RESUME_NOTE)
    this.emitChange()
    return { ...s.info }
  }

  /** 같은 탭에서 셸을 다시 띄운다. 아직 떠 있으면 먼저 종료한다. 이전 출력은 남긴다(탭 id, 순서, 제목도 그대로다). */
  async restart(id: string, opt: LaunchOptions, how: RestartHow = {}): Promise<TerminalInfo> {
    const s = this.sessions.get(id)
    if (!s || s.removing) throw new Error('터미널을 찾지 못했습니다.')
    if (!isDirectory(s.info.cwd)) throw new Error(`폴더를 찾지 못했습니다: ${s.info.cwd}`)
    const left = await this.end(s)
    if (left.length > 0) throw new Error(`프로세스를 종료하지 못했습니다(PID ${left.join(', ')}).`)
    if (!this.sessions.has(id) || s.removing) throw new Error('터미널을 찾지 못했습니다.')
    s.closing = false
    this.freshScreen(s)
    this.launch(s, how.keepSize === true ? { ...opt, cols: s.size.cols, rows: s.size.rows } : opt, how.session ?? 'new', how.note ?? '')
    this.emitChange()
    return { ...s.info }
  }

  write(id: string, data: string): void {
    const s = this.sessions.get(id)
    if (!s || !s.pty || s.closing) return
    try {
      s.pty.write(data)
    } catch (e: unknown) {
      console.error(`터미널에 쓰지 못했습니다(${id})`, e)
    }
  }

  resize(id: string, cols: number, rows: number): void {
    const s = this.sessions.get(id)
    if (!s || !s.pty || s.closing) return
    try {
      const size = clampSize(cols, rows)
      s.pty.resize(size.cols, size.rows)
      s.size = size
    } catch (e: unknown) {
      console.error(`터미널 크기를 바꾸지 못했습니다(${id})`, e)
    }
  }

  /** 탭을 닫는다: 프로세스 트리를 종료하고 목록에서 뺀다. */
  close(id: string): Promise<KillResult> {
    const s = this.sessions.get(id)
    return s ? this.closeMany([s]) : Promise.resolve({ ...NOTHING })
  }

  /** 그 업체의 터미널을 모두 닫는다. 프로세스 트리가 사라진 것을 확인한 뒤 끝난다(스위치 지휘자용). */
  killByClient(client: string): Promise<KillResult> {
    return this.closeMany([...this.sessions.values()].filter((s) => s.info.client === client))
  }

  /**
   * 업체 전환으로 그 업체를 떠날 때: 프로세스 트리는 모두 종료하되 Claude 탭은 지우지 않고 "이어 열기 대기" 탭으로 남긴다
   * (같은 자리·같은 이름·같은 세션 ID. 그 업체로 돌아와 탭을 보면 wake 가 --resume 으로 이어 연다).
   * 셸 탭과 세션 ID 를 모르는 Claude 탭은 이어 열 수 없으므로 닫는다. closed 는 프로세스를 멈춘 탭 전체의 수다.
   */
  async parkByClient(client: string): Promise<KillResult> {
    const mine = [...this.sessions.values()].filter((s) => s.info.client === client)
    const keep = mine.filter((s) => !s.removing && s.info.kind === 'claude' && s.startup === null && isSessionId(s.info.sessionId))
    const drop = mine.filter((s) => !keep.includes(s))
    if (mine.length === 0) return { ...NOTHING }
    const [closed, lefts] = await Promise.all([this.closeMany(drop), Promise.all(keep.map((s) => this.end(s)))])
    keep.forEach((s, i) => {
      // 종료하지 못했거나 그 사이 사용자가 닫은 탭은 그대로 둔다
      if (lefts[i].length > 0 || s.removing || this.sessions.get(s.info.id) !== s || s.pty) return
      s.closing = false
      s.info = { ...s.info, state: 'waiting', exitCode: null, pid: null, account: '', usage: false, context: false, notes: false, resumeFailed: false }
    })
    this.emitChange()
    const left = [...closed.left, ...lefts.flat()]
    return { ok: left.length === 0, closed: mine.length, left }
  }

  killAll(): Promise<KillResult> {
    return this.closeMany([...this.sessions.values()])
  }

  /** 기다릴 수 없는 순간(프로세스 종료 직전)에 남은 프로세스 트리를 동기로 정리한다 */
  killAllSync(): void {
    for (const s of this.sessions.values()) {
      const pid = s.info.pid
      if (!s.pty || pid === null) continue
      s.closing = true
      killTreeSync(pid)
      this.release(s, s.pty, false)
    }
  }

  /** 모두 종료하고 타이머를 정리한다 */
  async dispose(): Promise<void> {
    try {
      await this.killAll()
    } catch (e: unknown) {
      console.error('터미널을 정리하지 못했습니다', e)
      this.killAllSync()
    }
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
  }

  // ───────── 내부 ─────────

  /** 닫는 중이 아닌 터미널 */
  private open(): Session[] {
    return [...this.sessions.values()].filter((s) => !s.removing)
  }

  private emitChange(): void {
    try {
      this.options.onChange?.(this.list())
    } catch (e: unknown) {
      console.error('터미널 목록을 전달하지 못했습니다', e)
    }
  }

  /** 셸을 띄워 세션에 붙인다. 실패하면 던진다. */
  private launch(s: Session, opt: LaunchOptions, session: 'new' | 'resume' | 'reuse' = 'new', note = ''): void {
    const shell = shellOf(s.info.kind, opt.defaultShell)
    const spec = shellSpec(shell, this.shellExe(shell))
    const size = clampSize(opt.cols, opt.rows)
    const previousSession = s.info.sessionId
    s.size = size
    const options = { name: 'xterm-256color', cols: size.cols, rows: size.rows, cwd: s.info.cwd, env: opt.env ?? terminalEnv(process.env) }
    let pty: IPty
    let bundled = true
    try {
      try {
        // node-pty 에 든 conpty.dll 을 쓴다: Windows 기본 ConPTY 는 셸이 끝난 뒤에도 콘솔 호스트(conhost.exe)를 남긴다
        pty = spawn(spec.file, spec.args, { ...options, useConptyDll: true })
      } catch (e: unknown) {
        console.error('conpty.dll 로 시작하지 못해 Windows 기본 ConPTY 로 다시 시도합니다', e)
        bundled = false
        pty = spawn(spec.file, spec.args, options)
      }
    } catch (e: unknown) {
      console.error(`터미널 시작 실패(${spec.file})`, e)
      throw new Error(`터미널을 시작하지 못했습니다: ${message(e)}`)
    }
    s.pty = pty
    s.bundled = bundled
    s.lastOpt = opt
    s.info = { ...s.info, state: 'running', exitCode: null, pid: pty.pid, account: opt.account ?? '', sessionId: '', usage: false, context: false, notes: false, resumeFailed: false }

    // Claude 탭: 셸이 살아난 것을 본 뒤(첫 출력) 명령어를 대신 입력한다. 명령이 끝나도 셸은 남는다.
    // 다른 쪽 저장소 폴더가 있으면 --add-dir 로 함께 연다(다시 시작해도 처음 열 때 정한 폴더를 그대로 쓴다)
    // 앱이 세션 ID 를 정해 붙인다(계정을 바꿀 때 같은 대화를 --resume 으로 이어 열기 위해). 사용량 수집용 --settings 와 업체 정보 글(--append-system-prompt-file)도 여기서 붙는다.
    let startup = s.startup ?? ''
    if (s.startup === null && s.info.kind === 'claude') {
      const line = claudeTabLine(opt.claudeCommand, shell, {
        addDir: s.info.addDir, notesDir: opt.notesDir ?? '', sessionId: session === 'new' ? this.newSessionId() : previousSession,
        session: session === 'resume' ? 'resume' : 'new', settingsFile: opt.settingsFile ?? '', contextFile: opt.contextFile ?? '',
        // 새 대화를 열 때만 첫 프롬프트로 지금 작업 환경을 말하게 한다(계정 전환으로 이어 열거나 같은 ID 로 다시 열 때는 넣지 않는다)
        firstPrompt: session === 'new'
      })
      s.info = { ...s.info, sessionId: line.sessionId, usage: line.usage, context: line.context, notes: line.notes }
      startup = startupInput(s.info.kind, line.line === '' ? '' : noteCommand(shell, note) + line.line)
    }
    // 이어 연 직후의 출력에서 "대화 기록이 없다"는 문구를 지켜본다. 찾으면 같은 탭에서 새 대화로 한 번 다시 띄운다.
    let watched: string | null = session === 'resume' && s.info.sessionId !== '' ? '\n' : null
    const watchUntil = Date.now() + RESUME_WATCH_MS
    pty.onData((data) => {
      if (s.pty !== pty) return
      if (watched !== null) {
        watched = Date.now() > watchUntil ? null : (watched + data).slice(-RESUME_WATCH_TAIL)
        if (watched !== null && isResumeFailure(watched)) {
          watched = null
          this.resumeFailed(s, pty)
        }
      }
      if (startup !== '') {
        const text = startup
        startup = ''
        try {
          pty.write(text)
        } catch (e: unknown) {
          console.error(`시작 명령어를 입력하지 못했습니다(${s.info.id})`, e)
        }
      }
      s.pending += data
      if (this.flushTimer === null) this.flushTimer = setTimeout(() => this.flush(), this.flushMs)
    })
    pty.onExit(({ exitCode }) => {
      if (s.pty !== pty) return
      s.pty = null
      if (s.closing) return
      // 스스로 끝남: 내용은 남기고 종료됨으로 표시한다
      this.flushSession(s)
      s.info = { ...s.info, state: 'exited', exitCode, pid: null }
      this.emitChange()
    })
  }

  /**
   * 이어 열려던 대화의 기록이 없다(대화를 한 번도 하지 않고 닫은 탭, 기록이 지워짐, 대화 기록을 함께 쓰지 않는 다른 계정).
   * 오류 문구만 남은 셸로 두지 않고, 같은 탭·같은 환경에서 새 세션 ID 의 새 대화로 다시 띄운다. 그것도 못 하면 탭에 표시만 남긴다.
   */
  private resumeFailed(s: Session, pty: IPty): void {
    s.info = { ...s.info, resumeFailed: true }
    this.emitChange()
    const opt = s.lastOpt
    if (!opt) return
    // 출력 처리 도중에 프로세스를 끝내지 않도록 한 박자 뒤에 한다. 그 사이 사용자가 닫았거나 다시 띄웠으면 그만둔다.
    setTimeout(() => {
      if (s.pty !== pty || s.closing || s.removing) return
      this.restart(s.info.id, opt, { session: 'new', note: RESUME_FAILED_NOTE, keepSize: true })
        .catch((e: unknown) => console.error(`새 대화로 다시 열지 못했습니다(${s.info.id})`, e))
    }, 0)
  }

  /**
   * 다시 띄우기 전에 화면을 비운다. 새 ConPTY 는 빈 화면에서 시작한다고 여기고 첫 줄부터 그리므로, 그대로 두면 이전 글자 위에 겹쳐 그려진다.
   * 터미널 상태(대체 화면, 마우스 추적, 붙여넣기 모드, 숨긴 커서)를 되돌리고, 보이던 줄은 지우지 않고 위(스크롤백)로 밀어 올린다.
   */
  private freshScreen(s: Session): void {
    const reset = '\x1b[?1049l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?25h\x1b[0m'
    s.pending += `${reset}\x1b[${s.size.rows};1H${'\r\n'.repeat(s.size.rows)}\x1b[H`
    if (this.flushTimer === null) this.flushTimer = setTimeout(() => this.flush(), this.flushMs)
  }

  private flush(): void {
    this.flushTimer = null
    for (const s of this.sessions.values()) this.flushSession(s)
  }

  private flushSession(s: Session): void {
    if (s.pending === '') return
    const data = s.pending
    s.pending = ''
    const chunk: TerminalChunk = { id: s.info.id, data, offset: s.total }
    s.total += data.length
    s.replay = appendReplay(s.replay, data)
    try {
      this.options.onData?.(chunk)
    } catch (e: unknown) {
      console.error('터미널 출력을 전달하지 못했습니다', e)
    }
  }

  /** 셸의 프로세스 트리를 종료하고 사라질 때까지 기다린다. 끝내 남은 PID 를 돌려준다. */
  private end(s: Session): Promise<number[]> {
    if (!s.ending) {
      s.ending = this.endNow(s).finally(() => {
        s.ending = null
      })
    }
    return s.ending
  }

  private async endNow(s: Session): Promise<number[]> {
    s.closing = true
    const pty = s.pty
    const pid = s.info.pid
    if (!pty || pid === null) return []
    let left: number[] = []
    try {
      const killed = await killTree(pid)
      left = await waitGone([...new Set([pid, ...killed])], 4000)
      if (left.length > 0) {
        await Promise.all(left.map((p) => killTree(p)))
        left = await waitGone(left, 3000)
      }
    } catch (e: unknown) {
      console.error(`터미널 종료 실패(${s.info.id})`, e)
      if (isAliveQuiet(pid)) left = [pid]
    }
    if (s.pty === pty) s.pty = null
    this.release(s, pty, left.length > 0)
    s.info = { ...s.info, state: 'exited', exitCode: null, pid: null }
    return left
  }

  /**
   * 콘솔 호스트를 닫는다. conpty.dll 은 셸이 죽은 뒤에 닫아도 깨끗이 정리된다.
   * Windows 기본 ConPTY 는 닫을 때 node-pty 가 5초 뒤 셸 PID 를 한 번 더 종료하므로(그 사이 다른 프로세스가 같은 PID 를 받을 수 있다)
   * 셸을 못 죽였을 때만 닫는다.
   */
  private release(s: Session, pty: IPty, force: boolean): void {
    if (!s.bundled && !force) return
    try {
      pty.kill()
    } catch (e: unknown) {
      console.error(`pty 를 닫지 못했습니다(${s.info.id})`, e)
    }
  }

  private async closeMany(targets: Session[]): Promise<KillResult> {
    if (targets.length === 0) return { ...NOTHING }
    for (const s of targets) s.removing = true
    this.emitChange()
    const lefts = await Promise.all(targets.map((s) => this.end(s)))
    for (const s of targets) {
      if (this.sessions.get(s.info.id) === s) this.sessions.delete(s.info.id)
    }
    this.emitChange()
    const left = lefts.flat()
    return { ok: left.length === 0, closed: targets.length, left }
  }
}

function isAliveQuiet(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
