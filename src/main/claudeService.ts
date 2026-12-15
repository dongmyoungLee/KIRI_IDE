import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_ACCOUNT_ID, DEFAULT_ACCOUNT_NAME, PROBE_MIN_INTERVAL_MS, PROBE_RECENT_TEXT, PROBE_TIMEOUT_MS,
  accountEnv, accountHome, accountNameProblem, activeAccount, authArgs, authLoginInput, authOverrides, emailProblem,
  NO_PERSIST_OPTION, PROBE_PROMPT, USAGE_COMMAND,
  hasOwnSettings, isModelRejected, isOptionRejected, listAccounts, mergeUsage, parseAuthStatus, parseUsageRecord, parseUsageText, planAuthLaunch, probeArgs,
  replaceUsage, statusLineCommand, toStored, usageIsOld, usageProbeArgs, usageRecord,
  type AuthLaunch, type ClaudeAccount, type ClaudeAddResult, type ClaudeAuth, type ClaudeState, type ClaudeUsage, type RateLimitEvent, type UsageUpdate
} from '@shared/claudeAccount'
import { EMPTY_INSTALL, parseVersion, type ClaudeInstall } from '@shared/claudeInstall'
import { terminalEnv, type ShellKind } from '@shared/terminal'
import { splitCommand } from '@shared/todo'
import type { SettingsStore } from './settingsStore'
import { claudeBaseDir, prepareAccountHome, readStatusLineCommand, sessionExists } from './claudeHome'
import { detectCommand } from './todoExec'
import { killTree } from './processTree'
import { runUsageProbe, type ProbeHandle, type ProbeRun } from './claudeProbe'
import { gitPresent, locateIn, prependPath, type ClaudeLocation } from './claudeInstall'

const STATUS_TIMEOUT_MS = 15000
/** `claude --version` 을 기다리는 시간 */
const VERSION_TIMEOUT_MS = 8000
/** 사용량 확인 실행을 돌리는 빈 폴더(사용량 폴더 아래). 사용자의 프로젝트 폴더에서 돌리지 않는다 */
const PROBE_DIR_NAME = 'probe'
/** 상태 표시줄 스크립트가 쓰는 파일의 접미사: {계정 id}.statusline.json */
const STATUSLINE_SUFFIX = '.statusline.json'
const WATCH_DEBOUNCE_MS = 250
const SCRIPT_NAME = 'statusline.cjs'
const WRAPPER_NAME = 'statusline.cmd'
const SETTINGS_NAME = 'claude-settings.json'
const LIMITS_NAME = 'limits.json'

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export interface ClaudeRunResult {
  /** 종료 코드. 실행하지 못했거나 시간 안에 끝나지 않았으면 null */
  code: number | null
  stdout: string
  /** 실행 자체의 실패 사유(없으면 '') */
  error: string
}

/** 계정 명령(`claude auth status` 등)을 한 번 실행한다. 던지지 않는다. 시간 안에 끝나지 않으면 프로세스 트리를 종료한다. */
export function runClaudeCommand(launch: AuthLaunch, env: Record<string, string>, timeoutMs: number): Promise<ClaudeRunResult> {
  return new Promise((resolve) => {
    let settled = false
    let stdout = ''
    let timer: NodeJS.Timeout | null = null
    const finish = (code: number | null, error: string): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve({ code, stdout, error })
    }
    try {
      const options = { windowsHide: true, env, stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'] }
      const proc = launch.shell ? spawn(launch.commandLine, [], { ...options, shell: true }) : spawn(launch.file, launch.args, options)
      proc.stdout.setEncoding('utf8')
      proc.stdout.on('data', (chunk: string) => {
        if (stdout.length < 200_000) stdout += chunk
      })
      proc.once('error', (e: Error) => finish(null, e.message))
      proc.once('close', (code) => finish(code, ''))
      timer = setTimeout(() => {
        const pid = proc.pid
        if (pid !== undefined) void killTree(pid).catch((e: unknown) => console.error('계정 명령을 종료하지 못했습니다', e))
        finish(null, `${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다.`)
      }, timeoutMs)
    } catch (e: unknown) {
      finish(null, message(e))
    }
  })
}

export interface ClaudeServiceOptions {
  store: SettingsStore
  /** 앱 설정 폴더. 계정 폴더(claude-accounts)와 사용량 폴더(claude-usage)를 이 아래에 둔다. */
  userData: string
  /** 앱 자원에 든 상태 표시줄 스크립트의 경로. 실행 전에 사용량 폴더로 복사한다. */
  scriptSource: string
  onChange(state: ClaudeState): void
  /** 앱의 환경(기본 process.env) */
  env?: () => Record<string, string | undefined>
  /** 명령어의 실행 파일을 PATH 에서 찾는 방법 */
  detect?: (name: string) => string
  now?: () => number
  statusTimeoutMs?: number
  /** 사용량 확인 실행을 알아서 돌릴지(로그인 직후, 앱 시작, 계정 전환). 기본 true. 수동 확인은 이 값과 무관하다 */
  autoProbe?: boolean
  probeTimeoutMs?: number
  probeMinIntervalMs?: number
  /** Claude 실행 명령어의 실행 파일을 찾는 방법(PATH, 없으면 네이티브 설치 폴더). 기본: 앱의 환경에서 찾는다 */
  locate?: (command: string) => ClaudeLocation
  /** 네이티브 설치 폴더를 앱의 PATH 앞에 덧붙인다. 바꿨으면 true. 기본: env 를 주지 않았을 때만 process.env 를 고친다 */
  addToPath?: (dir: string) => boolean
  /** Git for Windows 가 있는지 */
  hasGit?: () => boolean
}

/** Claude 탭·할 일·계정 명령을 띄울 때 쓸 것 */
export interface ClaudeLaunchContext {
  env: Record<string, string>
  /** 계정 id */
  account: string
  /** Claude 탭에 --settings 로 줄 파일. 수집하지 않으면 '' */
  settingsFile: string
}

/**
 * Claude 계정 목록과 현재 계정, 로그인 상태, 사용량을 맡는다.
 * 앱은 자격 증명을 읽지도 옮기지도 않는다: 계정마다 CLAUDE_CONFIG_DIR 만 다르게 주고, 로그인·로그아웃·상태 확인은 Claude Code 의 명령을 그대로 부른다.
 */
export class ClaudeService {
  private readonly auths = new Map<string, ClaudeAuth>()
  private readonly checking = new Set<string>()
  private readonly usages = new Map<string, ClaudeUsage>()
  private readonly limits = new Map<string, number>()
  /** 돌고 있는 사용량 확인 실행(계정마다 하나) */
  private readonly probes = new Map<string, { promise: Promise<string>; handle: ProbeHandle | null }>()
  private readonly probedAt = new Map<string, number>()
  private readonly usageErrors = new Map<string, string>()
  /** 로그인 창을 띄운 계정: 다음 상태 확인에서 로그인돼 있으면 바로 사용량을 확인한다 */
  private readonly loginPending = new Set<string>()
  private disposed = false
  private readonly usageDir: string
  private watcher: FSWatcher | null = null
  private watchTimer: NodeJS.Timeout | null = null
  /** 사용량 수집에 쓸 설정 파일을 준비한 결과(한 번만 한다) */
  private usageSetup: { settingsFile: string; note: string } | null = null
  private queue: Promise<void> = Promise.resolve()
  /** Claude Code 설치 여부(파일만 본 결과 + 버전) */
  private install: ClaudeInstall = { ...EMPTY_INSTALL }
  private installCheck: Promise<ClaudeInstall> | null = null
  private readonly locate: (command: string) => ClaudeLocation
  private readonly addToPath: (dir: string) => boolean
  private readonly hasGit: () => boolean
  private readonly env: () => Record<string, string | undefined>
  private readonly detect: (name: string) => string
  private readonly now: () => number

  constructor(private readonly opt: ClaudeServiceOptions) {
    this.usageDir = join(opt.userData, 'claude-usage')
    this.env = opt.env ?? (() => process.env)
    this.detect = opt.detect ?? detectCommand
    this.now = opt.now ?? (() => Date.now())
    this.locate = opt.locate ?? ((command) => locateIn(this.env(), command))
    // 환경을 따로 받았으면(테스트) 앱의 process.env 는 건드리지 않는다
    this.addToPath = opt.addToPath ?? (opt.env ? () => false : (dir) => prependPath(process.env, dir))
    this.hasGit = opt.hasGit ?? (() => gitPresent(this.env(), opt.store.load().tools.git))
    this.relocate()
    this.loadLimits()
    this.loadUsage()
    this.ingestStatusline()
  }

  // ───────── 계정 ─────────

  private base(): { dir: string; overridden: boolean } {
    return claudeBaseDir(this.env())
  }

  accounts(): ClaudeAccount[] {
    const base = this.base()
    return listAccounts(this.opt.store.load().claude.accounts, base.overridden ? base.dir : '', (id) => accountHome(this.opt.userData, id))
  }

  active(): ClaudeAccount {
    return activeAccount(this.accounts(), this.opt.store.load().claude.activeAccount)
  }

  private find(id: string): ClaudeAccount {
    const found = this.accounts().find((a) => a.id === id)
    if (!found) throw new Error('계정을 찾지 못했습니다.')
    return found
  }

  /** 그 계정의 설정 폴더(기본 계정은 PC 의 기본 폴더) */
  folderOf(account: ClaudeAccount): string {
    return account.kind === 'default' ? this.base().dir : account.configDir
  }

  state(): ClaudeState {
    const s = this.opt.store.load()
    // 사용량 수집은 항상 켠다(끄는 설정은 화면에서 없앴고, 저장돼 있던 값도 무시한다)
    const collect = true
    return {
      accounts: this.accounts().map((a) => ({
        ...a, auth: this.auths.get(a.id) ?? null, checking: this.checking.has(a.id), usage: this.usages.get(a.id) ?? null,
        limitAt: this.limits.get(a.id) ?? null, probing: this.probes.has(a.id), usageError: this.usageErrors.get(a.id) ?? '',
        probedAt: this.probedAt.get(a.id) ?? null, folder: this.folderOf(a)
      })),
      active: this.active().id,
      envOverrides: authOverrides(this.env()),
      collectUsage: collect,
      install: { ...this.install },
      usageNote: !collect ? '' : hasOwnSettings(s.terminal.claudeCommand)
        ? 'Claude 실행 명령어에 --settings 가 있어 사용량을 수집하지 않습니다.'
        : this.setupUsage().note
    }
  }

  emit(): void {
    try {
      this.opt.onChange(this.state())
    } catch (e: unknown) {
      console.error('Claude 계정 상태를 전달하지 못했습니다', e)
    }
  }

  private save(accounts: readonly ClaudeAccount[], activeId?: string): void {
    // 기본 계정은 이름을 바꿨을 때만 저장한다
    const stored = toStored(accounts).filter((a) => a.id !== DEFAULT_ACCOUNT_ID || a.name !== DEFAULT_ACCOUNT_NAME)
    this.opt.store.update({ claude: activeId === undefined ? { accounts: stored } : { accounts: stored, activeAccount: activeId } })
  }

  /** 계정을 추가하고 계정 폴더를 준비한다. 기본 폴더는 읽기만 한다. */
  add(rawName: string): ClaudeAddResult {
    const accounts = this.accounts()
    const name = String(rawName).trim()
    const problem = accountNameProblem(name, accounts.map((a) => a.name))
    if (problem !== '') throw new Error(problem)
    const id = `acc-${randomBytes(5).toString('hex')}`
    const home = accountHome(this.opt.userData, id)
    const report = prepareAccountHome(this.base().dir, home)
    this.save([...accounts, { id, name, kind: 'profile', configDir: home }])
    const notes: string[] = []
    if (!report.projectsShared) {
      notes.push(`기본 폴더에 대화 기록(projects)이 없어 공유하지 못했습니다. 이 계정의 대화는 계정 폴더에 따로 쌓이고, 계정을 바꿔 이어 열 수 없습니다: ${this.base().dir}`)
    }
    for (const f of report.failed) notes.push(`${f.name} 을(를) 연결하지 못해 건너뛰었습니다: ${f.error}`)
    this.emit()
    return { state: this.state(), id, notes }
  }

  rename(id: string, rawName: string): void {
    const accounts = this.accounts()
    const target = this.find(id)
    const name = String(rawName).trim()
    const problem = accountNameProblem(name, accounts.filter((a) => a.id !== id).map((a) => a.name))
    if (problem !== '') throw new Error(problem)
    this.save(accounts.map((a) => (a.id === target.id ? { ...a, name } : a)))
    this.emit()
  }

  /** 목록에서만 뺀다. 계정 폴더(로그인 정보 포함)는 그대로 남는다. */
  remove(id: string): void {
    const target = this.find(id)
    if (target.kind === 'default') throw new Error('기본 계정은 제거할 수 없습니다.')
    if (this.active().id === id) throw new Error('현재 계정은 제거할 수 없습니다. 먼저 다른 계정으로 전환해 주세요.')
    this.save(this.accounts().filter((a) => a.id !== id))
    this.auths.delete(id)
    this.emit()
  }

  setActive(id: string): ClaudeAccount {
    const target = this.find(id)
    this.save(this.accounts(), target.id)
    this.emit()
    // 계정을 바꾼 직후: 로그인돼 있고 저장된 사용량이 없거나 오래됐으면 한 번 확인한다
    if (this.auths.get(target.id)?.state === 'in' && usageIsOld(this.usages.get(target.id) ?? null, this.now())) this.autoProbe(target.id)
    return target
  }

  // ───────── 설치 여부 ─────────

  /**
   * Claude Code 실행 파일이 있는지 파일만 보고 다시 정한다(실행하지 않아 싸다). 바뀌었으면 true.
   * PATH 에는 없고 네이티브 설치 폴더(%USERPROFILE%\.local\bin)에만 있으면 그 폴더를 앱의 PATH 앞에 덧붙인다:
   * 그 뒤로 띄우는 터미널·계정 명령·사용량 확인·할 일이 앱을 다시 켜지 않아도 claude 를 찾는다.
   */
  relocate(): boolean {
    const prev = this.install
    let next: ClaudeInstall
    try {
      const found = this.locate(this.opt.store.load().terminal.claudeCommand)
      const added = found.addDir !== '' && this.addToPath(found.addDir)
      next = {
        installed: found.path !== '', path: found.path, version: found.path === prev.path ? prev.version : '',
        addedToPath: prev.addedToPath || added, gitMissing: !this.hasGit(), checking: prev.checking, checkedAt: this.now()
      }
    } catch (e: unknown) {
      console.error('Claude Code 설치 여부를 확인하지 못했습니다', e)
      next = { ...prev, installed: false, path: '', version: '', checkedAt: this.now() }
    }
    this.install = next
    return prev.installed !== next.installed || prev.path !== next.path || prev.gitMissing !== next.gitMissing
  }

  /** 설치 여부를 다시 확인하고, 있으면 `claude --version` 을 한 번 읽는다(앱 시작, 화면의 재확인, 설치 터미널이 끝났을 때). 겹쳐 부르면 한 번만 한다 */
  checkInstall(): Promise<ClaudeInstall> {
    if (this.installCheck) return this.installCheck
    this.install = { ...this.install, checking: true }
    this.emit()
    const job = (async (): Promise<ClaudeInstall> => {
      this.relocate()
      if (this.install.installed) {
        try {
          const command = this.opt.store.load().terminal.claudeCommand
          const launch = planAuthLaunch(command, ['--version'], this.install.path)
          if (!('error' in launch)) {
            const r = await runClaudeCommand(launch, terminalEnv(this.env()), VERSION_TIMEOUT_MS)
            this.install = { ...this.install, version: r.code === 0 ? parseVersion(r.stdout) : '' }
          }
        } catch (e: unknown) {
          console.error('Claude Code 버전을 읽지 못했습니다', e)
        }
      }
      return this.install
    })()
    this.installCheck = job
      .catch((e: unknown) => {
        console.error('Claude Code 설치 여부를 확인하지 못했습니다', e)
        return this.install
      })
      .then(() => {
        this.install = { ...this.install, checking: false }
        this.installCheck = null
        this.emit()
        return { ...this.install }
      })
    return this.installCheck
  }

  // ───────── 실행 환경 ─────────

  /** 그 계정으로 실행할 때의 환경 */
  envOf(account: ClaudeAccount): Record<string, string> {
    // 사용자가 원래 쓰던 상태 표시줄 명령은 그 계정 폴더의 settings.json 에서 읽기만 한다
    return accountEnv(terminalEnv(this.env()), account, readStatusLineCommand(this.folderOf(account)))
  }

  /** 현재 계정으로 띄울 때 쓸 환경과 사용량 수집용 설정 파일 */
  launchContext(account: ClaudeAccount = this.active()): ClaudeLaunchContext {
    const collect = true
    return { env: this.envOf(account), account: account.id, settingsFile: collect ? this.setupUsage().settingsFile : '' }
  }

  /** 계정을 바꿔 탭을 다시 열 때: 대화 파일이 이미 있으면 이어 열고(resume), 아직 없으면 같은 ID 로 새로 연다(reuse) */
  resumeMode(account: ClaudeAccount, sessionId: string): 'resume' | 'reuse' {
    return sessionExists(this.folderOf(account), sessionId) ? 'resume' : 'reuse'
  }

  /** 계정 명령(status, logout)을 실행할 방법 */
  private authLaunch(args: readonly string[]): AuthLaunch {
    const command = this.opt.store.load().terminal.claudeCommand
    const first = splitCommand(command)[0] ?? ''
    let exe = this.detect(first)
    // 앱이 뜬 뒤에 (다른 창에서) 설치했을 수 있다: 파일을 다시 보고(네이티브 설치 폴더면 PATH 에 덧붙인다) 한 번 더 찾는다
    if (exe === '' && this.relocate()) {
      this.emit()
      exe = this.detect(first)
    }
    const launch = planAuthLaunch(command, args, exe)
    if ('error' in launch) throw new Error(launch.error)
    // 셸은 없는 명령에도 종료 코드 1 을 내므로("로그인 안 됨"과 구분되지 않는다) 실행 파일이 없으면 여기서 멈춘다
    if (exe === '') {
      // 기본 명령(claude)인데 어디에도 없으면 설치되지 않은 것이다. 직접 바꾼 명령이면 설정을 확인하라고 한다
      throw new Error(!this.install.installed && first.toLowerCase() === 'claude'
        ? 'Claude Code 가 설치되어 있지 않습니다. "Claude Code 설치"를 눌러 설치해 주세요.'
        : `"${first}" 실행 파일을 PATH 에서 찾지 못했습니다. 설정의 "Claude 실행 명령어"를 확인해 주세요.`)
    }
    return launch
  }

  /** 로그인 창의 터미널에 줄 환경과 입력할 명령 */
  loginStartup(id: string, email: string, shell: ShellKind): { env: Record<string, string>; startup: string; account: string } {
    const account = this.find(id)
    const problem = emailProblem(String(email))
    if (problem !== '') throw new Error(problem)
    const startup = authLoginInput(this.opt.store.load().terminal.claudeCommand, shell, String(email))
    if (startup === '') throw new Error('설정의 "Claude 실행 명령어"가 비어 있습니다.')
    return { env: this.envOf(account), startup, account: account.id }
  }

  // ───────── 로그인 상태 ─────────

  /** 로그인 상태를 다시 읽는다(id 가 null 이면 모든 계정). 한 번에 하나씩 차례로 실행한다. */
  refresh(id: string | null): Promise<void> {
    const targets = id === null ? this.accounts() : [this.find(id)]
    for (const a of targets) this.checking.add(a.id)
    this.emit()
    const job = this.queue.then(async () => {
      for (const a of targets) {
        const prev = this.auths.get(a.id)
        const auth = await this.readStatus(a)
        this.auths.set(a.id, auth)
        this.checking.delete(a.id)
        this.emit()
        this.afterStatus(a.id, prev, auth)
      }
    })
    this.queue = job.catch((e: unknown) => console.error('로그인 상태를 확인하지 못했습니다', e))
    return this.queue
  }

  private async readStatus(account: ClaudeAccount): Promise<ClaudeAuth> {
    const now = this.now()
    try {
      const r = await runClaudeCommand(this.authLaunch(authArgs('status')), this.envOf(account), this.opt.statusTimeoutMs ?? STATUS_TIMEOUT_MS)
      const auth = parseAuthStatus(r.stdout, r.code, this.now())
      return r.error !== '' ? { ...auth, state: 'error', error: r.error } : auth
    } catch (e: unknown) {
      return { state: 'error', authMethod: '', email: '', org: '', plan: '', expiresAt: null, checkedAt: now, error: message(e) }
    }
  }

  /** 로그인 창을 띄웠다고 알린다(로그인이 끝난 뒤의 상태 확인에서 사용량을 바로 확인하려고) */
  expectLogin(id: string): void {
    this.loginPending.add(this.find(id).id)
  }

  /**
   * 로그인 상태를 읽은 뒤: 사용량 확인을 알아서 돌릴 때인지 본다. 확인은 Claude Code 를 한 번 띄우므로(대체 실행이면 실제 요청 1건) 아낀다.
   *   로그인 직후(로그인 창을 띄웠거나 "로그인 안 됨"이던 계정이 로그인됨) → 바로
   *   앱을 시작해 처음 읽은 현재 계정이 로그인돼 있고, 저장된 사용량이 없거나 오래됨 → 한 번
   * 그 밖의 상태 새로 고침에서는 돌리지 않는다.
   */
  private afterStatus(id: string, prev: ClaudeAuth | undefined, auth: ClaudeAuth): void {
    if (auth.state !== 'in') {
      // 로그아웃된 계정에 남은 실패 문구는 뜻이 없다
      if (auth.state === 'out' && this.usageErrors.delete(id)) this.emit()
      return
    }
    const waited = this.loginPending.delete(id)
    if (waited || prev?.state === 'out') this.autoProbe(id)
    else if (prev === undefined && this.active().id === id && usageIsOld(this.usages.get(id) ?? null, this.now())) this.autoProbe(id)
  }

  async logout(id: string): Promise<void> {
    const account = this.find(id)
    const r = await runClaudeCommand(this.authLaunch(authArgs('logout')), this.envOf(account), this.opt.statusTimeoutMs ?? STATUS_TIMEOUT_MS)
    await this.refresh(id)
    if (r.error !== '') throw new Error(`로그아웃하지 못했습니다: ${r.error}`)
    if (r.code !== 0) throw new Error(`로그아웃하지 못했습니다(종료 코드 ${r.code ?? '알 수 없음'}).`)
  }

  // ───────── 사용량 ─────────

  /**
   * 사용량 수집 준비: 상태 표시줄 스크립트를 사용량 폴더로 복사하고, 그 명령을 담은 설정 파일을 만든다.
   * 이 파일은 앱이 여는 Claude 탭에만 --settings 로 준다. 사용자의 Claude Code 설정 파일은 고치지 않는다.
   */
  private setupUsage(): { settingsFile: string; note: string } {
    if (this.usageSetup && (this.usageSetup.settingsFile === '' || existsSync(this.usageSetup.settingsFile))) return this.usageSetup
    let result = { settingsFile: '', note: '' }
    try {
      mkdirSync(this.usageDir, { recursive: true })
      const script = join(this.usageDir, SCRIPT_NAME)
      const source = readFileSync(this.opt.scriptSource, 'utf8')
      if (!existsSync(script) || readFileSync(script, 'utf8') !== source) writeFileSync(script, source, 'utf8')
      // 시스템 node 가 있으면 그것을 쓴다(어느 셸에서나 `node "<경로>"` 한 줄이면 된다).
      // 없으면 이 앱의 실행 파일을 ELECTRON_RUN_AS_NODE=1 로 부르는 .cmd 묶음을 만든다(환경 변수를 탭 전체에 두지 않으려고 묶음 안에서만 준다).
      const hasNode = this.detect('node') !== ''
      const wrapper = join(this.usageDir, WRAPPER_NAME)
      if (!hasNode) writeFileSync(wrapper, `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${process.execPath}" "%~dp0${SCRIPT_NAME}"\r\n`, 'utf8')
      const command = statusLineCommand(hasNode, script, wrapper)
      if (command === '') {
        result = { settingsFile: '', note: `사용량 폴더 경로를 명령줄에 안전하게 넣을 수 없어 사용량을 수집하지 않습니다: ${this.usageDir}` }
      } else {
        const file = join(this.usageDir, SETTINGS_NAME)
        const text = JSON.stringify({ statusLine: { type: 'command', command } }, null, 2)
        if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text, 'utf8')
        result = { settingsFile: file, note: '' }
      }
    } catch (e: unknown) {
      console.error('사용량 수집을 준비하지 못했습니다', e)
      result = { settingsFile: '', note: `사용량 수집을 준비하지 못했습니다: ${message(e)}` }
    }
    this.usageSetup = result
    return result
  }

  /**
   * 사용량 파일은 둘로 나뉜다(같은 모양, 쓰는 쪽이 다르다):
   *   {계정 id}.json             메인만 쓴다. 상태 표시줄·사용량 확인 실행·할 일 실행에서 받은 값을 창 단위로 병합한 것.
   *   {계정 id}.statusline.json  상태 표시줄 스크립트만 쓴다. 메인은 읽기만 한다.
   * 두 쪽이 같은 파일을 고치지 않으므로 읽고-병합-쓰기가 겹쳐 값을 잃는 일이 없고, 쓰기는 모두 임시 파일 + 이름 바꾸기다.
   */
  private readRecord(file: string): ClaudeUsage | null {
    try {
      return existsSync(file) ? parseUsageRecord(JSON.parse(readFileSync(file, 'utf8'))) : null
    } catch {
      // 쓰는 도중이었거나 깨진 파일: 없는 것으로 본다(다음 변경 때 다시 읽는다)
      return null
    }
  }

  /** 시작할 때 한 번: 메인이 지난번에 병합해 둔 값을 읽는다 */
  private loadUsage(): void {
    for (const a of this.accounts()) {
      const usage = this.readRecord(join(this.usageDir, `${a.id}.json`))
      if (usage) this.usages.set(a.id, usage)
    }
  }

  /** 상태 표시줄 스크립트가 쓴 파일을 읽어 병합한다. 바뀐 계정이 있으면 true */
  private ingestStatusline(): boolean {
    let changed = false
    for (const a of this.accounts()) {
      const fresh = this.readRecord(join(this.usageDir, `${a.id}${STATUSLINE_SUFFIX}`))
      if (fresh && this.applyUsage(a.id, fresh.windows, null)) changed = true
    }
    return changed
  }

  /**
   * 새로 받은 창을 그 계정의 사용량에 병합하고(창 단위, 더 늦게 받은 쪽이 이긴다) 파일에 적는다. 값이 바뀌었으면 true.
   * 값이 새로 왔으면 지난 확인의 실패 문구는 지운다.
   */
  private applyUsage(id: string, updates: readonly UsageUpdate[], raw: unknown, fullAt: number | null = null): boolean {
    if (updates.length === 0) return false
    const prev = this.usages.get(id) ?? null
    // fullAt 이 있으면 전체 그림(`/usage`)이다: 이번에 오지 않았고 그 시각보다 먼저 받은 창은 지운다
    const next = fullAt === null ? mergeUsage(prev, updates) : replaceUsage(prev, updates, fullAt)
    if (!next || JSON.stringify(prev) === JSON.stringify(next)) return false
    this.usages.set(id, next)
    this.usageErrors.delete(id)
    try {
      mkdirSync(this.usageDir, { recursive: true })
      const file = join(this.usageDir, `${id}.json`)
      const tmp = `${file}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(usageRecord(id, next, raw)), 'utf8')
      renameSync(tmp, file)
    } catch (e: unknown) {
      console.error('사용량을 기록하지 못했습니다', e)
    }
    return true
  }

  /** 화면 없는 실행(사용량 확인, 할 일)의 출력에서 받은 사용량 이벤트를 그 계정에 반영한다 */
  applyRateLimit(id: string, event: RateLimitEvent): void {
    if (!this.accounts().some((a) => a.id === id)) return
    if (this.applyUsage(id, event.windows, event.raw)) this.emit()
  }

  // ───────── 사용량 확인 실행(probe) ─────────

  private autoProbe(id: string): void {
    if (this.opt.autoProbe === false || this.disposed) return
    this.probeUsage(id, 'auto').catch((e: unknown) => console.error('사용량을 확인하지 못했습니다', e))
  }

  /**
   * 그 계정의 사용량을 지금 확인한다: 그 계정의 환경으로 Claude Code 를 화면 없이 한 번 실행해 `/usage` 의 출력을 읽는다
   * (창을 하나도 읽지 못하면 짧은 프롬프트의 사용량 이벤트로 한 번 대체한다 — 이때는 실제 요청 1건을 쓴다).
   * 계정당 최소 간격을 두고, 같은 계정에 동시에 두 번 돌지 않는다.
   * 실행하지 않았으면 그 이유("방금 확인했습니다" 등)를, 실행했으면 ''를 돌려준다. 실패는 던지지 않고 그 계정의 usageError 에 남긴다.
   */
  probeUsage(id: string, mode: 'auto' | 'manual'): Promise<string> {
    const account = this.find(id)
    const running = this.probes.get(account.id)
    if (running) return running.promise
    const state = this.auths.get(account.id)?.state
    if (state === 'out') return Promise.resolve('로그인한 뒤에 확인할 수 있습니다.')
    const last = this.probedAt.get(account.id)
    const gap = this.opt.probeMinIntervalMs ?? PROBE_MIN_INTERVAL_MS
    if (last !== undefined && this.now() - last < gap) return Promise.resolve(mode === 'manual' ? `${PROBE_RECENT_TEXT}. 잠시 뒤에 다시 시도해 주세요.` : PROBE_RECENT_TEXT)

    this.probedAt.set(account.id, this.now())
    const entry: { promise: Promise<string>; handle: ProbeHandle | null } = { promise: Promise.resolve(''), handle: null }
    entry.promise = this.runProbe(account, entry)
      .then((reason) => {
        if (reason === '') this.usageErrors.delete(account.id)
        else this.usageErrors.set(account.id, reason)
      })
      .catch((e: unknown) => {
        console.error('사용량을 확인하지 못했습니다', e)
        this.usageErrors.set(account.id, message(e))
      })
      .then(() => {
        this.probes.delete(account.id)
        this.emit()
        return ''
      })
    this.probes.set(account.id, entry)
    this.emit()
    return entry.promise
  }

  /** 확인 실행을 돌린다. 사용량을 받았으면 '', 아니면 실패 사유 */
  private async runProbe(account: ClaudeAccount, entry: { handle: ProbeHandle | null }): Promise<string> {
    const cwd = join(this.usageDir, PROBE_DIR_NAME)
    mkdirSync(cwd, { recursive: true })
    const env = this.envOf(account)
    const once = async (args: readonly string[], prompt: string): Promise<ProbeRun> => {
      const handle = runUsageProbe(
        this.authLaunch(args), env, cwd, this.opt.probeTimeoutMs ?? PROBE_TIMEOUT_MS, this.now,
        (event) => this.applyRateLimit(account.id, event), prompt
      )
      entry.handle = handle
      try {
        return await handle.done
      } finally {
        entry.handle = null
      }
    }

    // 1) `/usage`: 모델 요청 없이 5시간·주간·모델별 창을 글로 받는다
    let withModel = true
    let noPersist = true
    let run = await once(usageProbeArgs(withModel, noPersist), USAGE_COMMAND)
    let read = parseUsageText(run.stdout, this.now())
    // 옵션을 모르거나(구버전) 모델 별칭이 거부됐으면 그것만 빼고 다시 시도한다(각각 한 번)
    for (let i = 0; i < 2 && !this.disposed && read.windows.length === 0 && run.error === '' && run.code !== 0; i++) {
      if (noPersist && isOptionRejected(run.text, NO_PERSIST_OPTION)) noPersist = false
      else if (withModel && isModelRejected(run.text)) withModel = false
      else break
      run = await once(usageProbeArgs(withModel, noPersist), USAGE_COMMAND)
      read = parseUsageText(run.stdout, this.now())
    }
    if (read.windows.length > 0) {
      // 전체 그림이므로 이번에 없는 창(이 시각보다 먼저 받은 것)은 지운다
      if (this.applyUsage(account.id, read.windows, { source: USAGE_COMMAND, text: read.raw }, read.windows[0].at)) this.emit()
      return ''
    }
    if (run.error !== '' || this.disposed) return run.error !== '' ? run.error : read.reason

    // 2) 창을 하나도 읽지 못했을 때만(구버전 등) 예전 방식으로 한 번: 짧은 프롬프트의 stream-json 에서 사용량 이벤트를 받는다
    let old = await once(probeArgs(withModel), PROBE_PROMPT)
    if (withModel && !this.disposed && old.events === 0 && old.error === '' && (old.code !== 0 || old.failed) && isModelRejected(old.text)) old = await once(probeArgs(false), PROBE_PROMPT)
    if (old.events > 0) return ''
    if (old.error !== '') return old.error
    // `/usage` 가 무언가 출력했으면 그 첫 줄(로그인 필요 문구 등)이 사유다
    if (read.firstLine !== '') return read.reason
    if (old.text !== '' && (old.code !== 0 || old.failed)) return old.text
    if (old.code !== 0) return `종료 코드 ${old.code ?? '알 수 없음'}`
    return '사용량 정보가 오지 않았습니다(구독 계정이 아니면 제공되지 않습니다).'
  }

  /** 돌고 있는 사용량 확인 실행의 프로세스 트리를 종료하고 끝나기를 기다린다(앱 종료) */
  async stopProbes(): Promise<void> {
    this.disposed = true
    const entries = [...this.probes.values()]
    await Promise.all(entries.map((p) => p.handle?.kill()))
    await Promise.all(entries.map((p) => p.promise))
  }

  /** 기다릴 수 없는 순간(프로세스 종료 직전)의 동기 정리 */
  killSync(): void {
    this.disposed = true
    for (const p of this.probes.values()) {
      try {
        p.handle?.killSync()
      } catch (e: unknown) {
        console.error('사용량 확인 실행을 정리하지 못했습니다', e)
      }
    }
  }

  /** 사용량 폴더를 지켜보다가 상태 표시줄 스크립트가 값을 쓰면 병합해 화면에 알린다 */
  watch(): void {
    if (this.watcher) return
    try {
      mkdirSync(this.usageDir, { recursive: true })
      this.watcher = watch(this.usageDir, () => {
        if (this.watchTimer) clearTimeout(this.watchTimer)
        this.watchTimer = setTimeout(() => {
          this.watchTimer = null
          if (this.ingestStatusline()) this.emit()
        }, WATCH_DEBOUNCE_MS)
      })
      this.watcher.on('error', (e) => console.error('사용량 폴더를 지켜보지 못했습니다', e))
      this.watcher.unref()
    } catch (e: unknown) {
      console.error('사용량 폴더를 지켜보지 못했습니다', e)
    }
  }

  dispose(): void {
    this.killSync()
    if (this.watchTimer) clearTimeout(this.watchTimer)
    this.watchTimer = null
    try {
      this.watcher?.close()
    } catch (e: unknown) {
      console.error(e)
    }
    this.watcher = null
  }

  private loadLimits(): void {
    try {
      const file = join(this.usageDir, LIMITS_NAME)
      if (!existsSync(file)) return
      const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (typeof data !== 'object' || data === null) return
      for (const [id, at] of Object.entries(data)) if (typeof at === 'number' && Number.isFinite(at)) this.limits.set(id, at)
    } catch (e: unknown) {
      console.error('한도 표시를 읽지 못했습니다', e)
    }
  }

  /** 화면 없는 실행(할 일)은 상태 표시줄이 돌지 않으므로, 실행기가 사용량 한도를 만났을 때 그 계정에 표시만 남긴다 */
  markLimit(id: string = this.active().id): void {
    this.limits.set(id, this.now())
    try {
      mkdirSync(this.usageDir, { recursive: true })
      const file = join(this.usageDir, LIMITS_NAME)
      writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(this.limits)), 'utf8')
      renameSync(`${file}.tmp`, file)
    } catch (e: unknown) {
      console.error('한도 표시를 기록하지 못했습니다', e)
    }
    this.emit()
  }
}
