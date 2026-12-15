import { addDirsFor, claudeCommandLine, quoteShellPath, type ShellKind, type TerminalInfo } from './terminal'
import { hasOption, splitCommand } from './todo'
import { CONTEXT_FILE_OPTION, SYSTEM_PROMPT_OPTIONS } from './claudeContext'
import type { ClaudeInstall } from './claudeInstall'

/**
 * Claude 계정. 앱은 로그인 화면을 만들지 않고 자격 증명도 다루지 않는다.
 * 계정마다 Claude Code 의 설정 폴더(CLAUDE_CONFIG_DIR)를 따로 두고, 로그인은 Claude Code 가 그 폴더 안에서 직접 한다.
 *   default: CLAUDE_CONFIG_DIR 를 주지 않는다(PC 에 로그인된 상태 그대로). 항상 있고 제거할 수 없다.
 *   profile: 앱 설정 폴더 아래의 계정 폴더를 CLAUDE_CONFIG_DIR 로 준다.
 */
export type ClaudeAccountKind = 'default' | 'profile'
export interface ClaudeAccount {
  id: string
  name: string
  kind: ClaudeAccountKind
  /** CLAUDE_CONFIG_DIR 로 줄 폴더. 기본 계정은 ''(변수를 주지 않는다) */
  configDir: string
}
/** 앱 설정(settings.json)에 저장하는 모양 */
export interface StoredAccount { id: string; name: string; configDir: string }

export const DEFAULT_ACCOUNT_ID = 'default'
export const DEFAULT_ACCOUNT_NAME = '기본'
export const MAX_ACCOUNT_NAME = 30
const PROFILE_ID = /^acc-[a-z0-9]{6,32}$/

/** 로그인 창이 쓰는 숨은 터미널이 속한 "업체" 이름(업체 폴더 이름에는 쓸 수 없는 글자를 넣어 겹치지 않게 한다) */
export const CLAUDE_AUTH_CLIENT = ':claude-auth'

export function isAuthTerminal(t: Pick<TerminalInfo, 'client'>): boolean {
  return t.client === CLAUDE_AUTH_CLIENT
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

export function isProfileId(id: unknown): id is string {
  return typeof id === 'string' && PROFILE_ID.test(id)
}

/** 구분자를 하나로 맞춰 잇는다(끝의 구분자는 뗀다). 화면과 메인이 함께 쓰므로 node:path 를 쓰지 않는다. */
export function joinPath(dir: string, ...names: string[]): string {
  return [dir.replace(/[\\/]+$/, ''), ...names].join('\\')
}

/** 추가 계정의 설정 폴더: {앱 설정 폴더}\claude-accounts\{id}\home */
export function accountHome(userData: string, id: string): string {
  return joinPath(userData, 'claude-accounts', id, 'home')
}

/**
 * 저장된 목록을 계정 목록으로 읽는다. 기본 계정이 항상 맨 앞에 있다.
 *   defaultDir: 기본 계정에 줄 CLAUDE_CONFIG_DIR. 보통 ''(주지 않음)이고, 검증용 재정의가 있을 때만 그 폴더다.
 *   homeOf: 추가 계정의 폴더는 저장된 값을 믿지 않고 id 로 다시 정한다.
 */
export function listAccounts(stored: unknown, defaultDir: string, homeOf: (id: string) => string): ClaudeAccount[] {
  const out: ClaudeAccount[] = [{ id: DEFAULT_ACCOUNT_ID, name: DEFAULT_ACCOUNT_NAME, kind: 'default', configDir: defaultDir }]
  if (!Array.isArray(stored)) return out
  for (const raw of stored) {
    if (!isRecord(raw)) continue
    const name = str(raw.name).trim().slice(0, MAX_ACCOUNT_NAME)
    if (raw.id === DEFAULT_ACCOUNT_ID) {
      if (name !== '') out[0] = { ...out[0], name }
    } else if (isProfileId(raw.id) && name !== '' && !out.some((a) => a.id === raw.id)) {
      out.push({ id: raw.id, name, kind: 'profile', configDir: homeOf(raw.id) })
    }
  }
  return out
}

/** 저장할 모양으로 */
export function toStored(accounts: readonly ClaudeAccount[]): StoredAccount[] {
  return accounts.map((a) => ({ id: a.id, name: a.name, configDir: a.configDir }))
}

/** 현재 계정. 저장된 id 가 목록에 없으면 기본 계정 */
export function activeAccount(accounts: readonly ClaudeAccount[], activeId: unknown): ClaudeAccount {
  return accounts.find((a) => a.id === activeId) ?? accounts[0]
}

/** 계정 이름으로 쓸 수 없는 이유. 쓸 수 있으면 '' */
export function accountNameProblem(name: string, others: readonly string[]): string {
  const n = name.trim()
  if (n === '') return '계정 이름을 입력해 주세요.'
  if (n.length > MAX_ACCOUNT_NAME) return `계정 이름은 ${MAX_ACCOUNT_NAME}자까지 쓸 수 있습니다.`
  if (/[\u0000-\u001f]/.test(n)) return '계정 이름에 쓸 수 없는 글자가 있습니다.'
  if (others.some((o) => o.trim() === n)) return '같은 이름의 계정이 이미 있습니다.'
  return ''
}

const EMAIL = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/

/** 로그인 화면에 미리 채울 이메일로 쓸 수 있는지(명령줄에 들어가므로 좁게 받는다). 비어 있으면 쓰지 않는다는 뜻이라 통과 */
export function emailProblem(email: string): string {
  const e = email.trim()
  if (e === '') return ''
  return e.length <= 120 && EMAIL.test(e) ? '' : '이메일 형식이 올바르지 않습니다.'
}

// ───────── 환경 변수 ─────────

/** 계정을 가르는 변수와 상태 표시줄 스크립트에 넘기는 변수 */
export const ENV_CONFIG_DIR = 'CLAUDE_CONFIG_DIR'
export const ENV_ACCOUNT = 'KIRI_CLAUDE_ACCOUNT'
export const ENV_ORIG_STATUSLINE = 'KIRI_ORIG_STATUSLINE'
const ACCOUNT_ENV = new Set([ENV_CONFIG_DIR, ENV_ACCOUNT, ENV_ORIG_STATUSLINE])

/**
 * 그 계정으로 실행할 때의 환경. 기본 계정이면 CLAUDE_CONFIG_DIR 를 넣지 않고, 상속된 값이 있으면 뺀다.
 *   origStatusLine: 사용자가 원래 쓰던 상태 표시줄 명령(없으면 '')
 */
export function accountEnv(env: Record<string, string>, account: ClaudeAccount, origStatusLine = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (!ACCOUNT_ENV.has(key.toUpperCase())) out[key] = value
  }
  if (account.configDir !== '') out[ENV_CONFIG_DIR] = account.configDir
  out[ENV_ACCOUNT] = account.id
  if (origStatusLine.trim() !== '') out[ENV_ORIG_STATUSLINE] = origStatusLine
  return out
}

/** 로그인보다 우선하는 환경 변수 */
export const AUTH_OVERRIDE_ENV: readonly string[] = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']

/** 환경에 잡혀 있는 우선 변수의 이름(값은 보지 않는다) */
export function authOverrides(env: Record<string, string | undefined>): string[] {
  const set = new Set<string>()
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && value !== '') set.add(key.toUpperCase())
  }
  return AUTH_OVERRIDE_ENV.filter((n) => set.has(n))
}

// ───────── 계정 폴더 준비 ─────────

/** 기본 폴더와 함께 쓰는 폴더(디렉터리 정션). 대화 기록(projects)이 공유되므로 계정을 바꿔도 같은 세션을 이어 열 수 있다. */
export const SHARED_DIRS: readonly string[] = [
  'projects', 'todos', 'plans', 'plugins', 'skills', 'agents', 'commands', 'tasks', 'transcripts',
  'file-history', 'paste-cache', 'session-env', 'shell-snapshots'
]
/** 함께 쓰는 파일(하드 링크) */
export const LINKED_FILES: readonly string[] = ['history.jsonl']
/** 만들 때 한 번 복사해 맞추는 파일. 자격 증명(.credentials.json, .claude.json)은 여기에 없고 앱이 건드리지 않는다. */
export const COPIED_FILES: readonly string[] = ['settings.json', 'keybindings.json', 'CLAUDE.md']

export type PathKind = 'dir' | 'file' | 'none'
export type HomeOp = 'junction' | 'hardlink' | 'copy'
export interface HomeStep { op: HomeOp; name: string; from: string; to: string }
export interface HomePlan {
  steps: HomeStep[]
  /** 기본 폴더에 없어 건너뛴 항목(기본 폴더에 새로 만들지 않는다) */
  missing: string[]
  /** 계정 폴더에 이미 있어 그대로 둔 항목 */
  existing: string[]
  /** 대화 기록(projects)을 함께 쓰게 되는지 */
  projectsShared: boolean
}

/**
 * 계정 폴더(home)를 채울 계획. 기본 폴더(baseDir)는 읽기만 하고, 만드는 것은 모두 home 안이다.
 * 기본 폴더에 없는 항목은 건너뛰고(기본 폴더에 새 폴더를 만들지 않는다), home 에 이미 있는 항목은 그대로 둔다.
 */
export function planAccountHome(baseDir: string, home: string, kindOf: (path: string) => PathKind): HomePlan {
  const plan: HomePlan = { steps: [], missing: [], existing: [], projectsShared: false }
  const add = (op: HomeOp, name: string, want: PathKind): void => {
    const from = joinPath(baseDir, name)
    const to = joinPath(home, name)
    if (kindOf(to) !== 'none') {
      plan.existing.push(name)
      if (name === 'projects') plan.projectsShared = true
    } else if (kindOf(from) !== want) {
      plan.missing.push(name)
    } else {
      plan.steps.push({ op, name, from, to })
      if (name === 'projects') plan.projectsShared = true
    }
  }
  for (const name of SHARED_DIRS) add('junction', name, 'dir')
  for (const name of LINKED_FILES) add('hardlink', name, 'file')
  for (const name of COPIED_FILES) add('copy', name, 'file')
  return plan
}

// ───────── 로그인 상태 ─────────

/** in: 로그인됨 / out: 로그인 안 됨 / error: 확인 실패 */
export type AuthState = 'in' | 'out' | 'error'
export interface ClaudeAuth {
  state: AuthState
  authMethod: string
  email: string
  org: string
  /** 구독 종류 등. 없으면 '' */
  plan: string
  /** 로그인 만료 시각(ms). 모르면 null */
  expiresAt: number | null
  checkedAt: number
  /** 확인 실패의 사유 */
  error: string
}

export const AUTH_STATE_LABELS: Record<AuthState, string> = { in: '로그인됨', out: '로그인 안 됨', error: '확인 실패' }

/** 초 단위(Unix)·밀리초·날짜 문자열을 ms 로 */
function toMs(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v < 1e11 ? Math.round(v * 1000) : Math.round(v)
  if (typeof v === 'string' && v.trim() !== '') {
    if (/^\d+(\.\d+)?$/.test(v.trim())) return toMs(Number(v))
    const t = Date.parse(v)
    return Number.isFinite(t) ? t : null
  }
  return null
}

function firstStr(...values: unknown[]): string {
  for (const v of values) if (typeof v === 'string' && v.trim() !== '') return v.trim()
  return ''
}

function findJson(text: string): Record<string, unknown> | null {
  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const v: unknown = JSON.parse(s)
      return isRecord(v) ? v : null
    } catch {
      return null
    }
  }
  const whole = tryParse(text.trim())
  if (whole) return whole
  const from = text.indexOf('{')
  const to = text.lastIndexOf('}')
  return from >= 0 && to > from ? tryParse(text.slice(from, to + 1)) : null
}

/**
 * 구독 이름을 화면에 보일 모양으로: 세부 등급(planTier)이 있으면 그것을, 없으면 구독 종류(subscriptionType)를 쓴다.
 * "max_20x" → "Max 20x", "max" → "Max", 둘 다 없으면 ''
 */
export function planLabel(subscription: string, tier: string): string {
  const source = tier.trim() !== '' ? tier : subscription
  return source.split(/[^A-Za-z0-9]+/).filter((w) => w !== '').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')
}

/** 계정 카드의 한 줄: "로그인됨 · dev@example.com · Max 20x"(있는 것만). 로그인 상태가 아니면 상태 이름만 */
export function authSummary(auth: ClaudeAuth | null): string {
  if (!auth) return '확인 전'
  if (auth.state !== 'in') return AUTH_STATE_LABELS[auth.state]
  return [AUTH_STATE_LABELS.in, auth.email, auth.plan].filter((t) => t !== '').join(' · ')
}

/**
 * `claude auth status` 의 출력을 읽는다. 문서화된 것은 종료 코드(로그인 0, 아니면 1)와 authMethod·loginExpiresAt 정도이므로
 * 형식을 단정하지 않는다: 있는 칸만 쓰고, JSON 이 아니면 종료 코드로만 판단한다.
 */
export function parseAuthStatus(stdout: string, code: number | null, now: number): ClaudeAuth {
  const base: ClaudeAuth = { state: 'error', authMethod: '', email: '', org: '', plan: '', expiresAt: null, checkedAt: now, error: '' }
  const data = findJson(stdout)
  if (!data) {
    if (code === 0) return { ...base, state: 'in' }
    if (code === 1) return { ...base, state: 'out' }
    return { ...base, error: code === null ? '상태 확인이 끝나지 않았습니다.' : `상태를 읽지 못했습니다(종료 코드 ${code}).` }
  }
  const account = isRecord(data.account) ? data.account : {}
  const org = isRecord(data.organization) ? data.organization : {}
  const logged = typeof data.loggedIn === 'boolean' ? data.loggedIn : typeof data.logged_in === 'boolean' ? data.logged_in : null
  if (logged === null && code !== 0 && code !== 1) {
    return { ...base, error: firstStr(data.error, data.message) || (code === null ? '상태 확인이 끝나지 않았습니다.' : `상태를 읽지 못했습니다(종료 코드 ${code}).`) }
  }
  return {
    ...base,
    state: (logged ?? code === 0) ? 'in' : 'out',
    authMethod: firstStr(data.authMethod, data.auth_method),
    email: firstStr(data.email, data.emailAddress, account.email, account.emailAddress),
    org: firstStr(data.orgName, data.organizationName, typeof data.organization === 'string' ? data.organization : '', org.name),
    plan: planLabel(firstStr(data.subscriptionType, data.plan), firstStr(data.planTier, data.plan_tier)),
    expiresAt: toMs(data.loginExpiresAt ?? data.expiresAt)
  }
}

// ───────── 명령 조립 ─────────

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** 사용자가 직접 세션을 정하는 옵션. 명령어에 들어 있으면 앱이 세션 ID 를 붙이지 않는다. */
const SESSION_OPTIONS = ['--session-id', '--resume', '-r', '--continue', '-c']

export function isSessionId(id: unknown): id is string {
  return typeof id === 'string' && SESSION_ID.test(id)
}

export interface ClaudeLineOptions {
  /** --add-dir 로 붙일 다른 쪽 저장소 폴더. 없으면 '' */
  addDir: string
  /** --add-dir 로 함께 붙일 그 업체의 옵시디언 노트 폴더. 없으면 ''(또는 생략) */
  notesDir?: string
  /** 앱이 정한 세션 ID. '' 이면 붙이지 않는다 */
  sessionId: string
  /** new: --session-id 로 새 대화를 연다 / resume: --resume 으로 그 대화를 이어 연다 */
  session: 'new' | 'resume'
  /** --settings 로 줄 설정 파일(사용량 수집용 상태 표시줄). 없으면 '' */
  settingsFile: string
  /** --append-system-prompt-file 로 줄 글 파일(지금 업체의 작업 환경). 없으면 '' */
  contextFile: string
  /**
   * 새 대화를 열 때 첫 프롬프트(지금 작업 환경을 말하게 한다)를 붙일지. 새로 여는 탭만 true(이어 열기·같은 ID 로 다시 열기는 false).
   * 글 파일을 붙이지 못했으면 true 여도 붙이지 않는다(답의 근거가 없다).
   */
  firstPrompt: boolean
}
export interface ClaudeLine {
  line: string
  /** 실제로 붙인 세션 ID. 붙이지 않았으면 ''(계정을 바꿀 때 이어 열 수 없다) */
  sessionId: string
  /** --settings 를 붙였는지(사용량 수집) */
  usage: boolean
  /** --append-system-prompt-file 을 붙였는지(업체 정보 전달) */
  context: boolean
  /** 업체 노트 폴더를 --add-dir 로 붙였는지 */
  notes: boolean
}

/**
 * Claude 탭이 셸에 입력할 명령줄: 명령어 + --add-dir + 세션 ID + --settings + --append-system-prompt-file + (새 대화면) 첫 프롬프트.
 * 사용자가 명령어에 이미 넣은 옵션(--add-dir, --session-id/--resume/--continue, --settings, 시스템 프롬프트 옵션)은 다시 붙이지 않는다.
 */
export function claudeTabLine(command: string, shell: ShellKind, opt: ClaudeLineOptions): ClaudeLine {
  const notesDir = opt.notesDir ?? ''
  const dirs = addDirsFor(command, shell, [opt.addDir, notesDir])
  let line = claudeCommandLine(command, shell, dirs)
  if (line === '') return { line: '', sessionId: '', usage: false, context: false, notes: false }
  const notes = notesDir !== '' && dirs.includes(notesDir)
  const tokens = splitCommand(command)
  let sessionId = ''
  let usage = false
  let context = false
  if (isSessionId(opt.sessionId) && !hasOption(tokens, SESSION_OPTIONS)) {
    line += ` ${opt.session === 'resume' ? '--resume' : '--session-id'} ${opt.sessionId}`
    sessionId = opt.sessionId
  }
  if (opt.settingsFile !== '' && !hasOption(tokens, ['--settings'])) {
    const quoted = quoteShellPath(shell, opt.settingsFile)
    if (quoted !== null) {
      line += ` --settings ${quoted}`
      usage = true
    }
  }
  if (opt.contextFile !== '' && !hasOwnSystemPrompt(command)) {
    const quoted = quoteShellPath(shell, opt.contextFile)
    if (quoted !== null) {
      line += ` ${CONTEXT_FILE_OPTION} ${quoted}`
      context = true
    }
  }
  // 첫 프롬프트는 위치 인자라 맨 끝에 둔다(바로 앞 옵션이 값을 하나만 받는 --append-system-prompt-file 이라 옵션 값으로 먹히지 않는다)
  // 사용자가 세션을 직접 정했으면(--resume/--continue 등) 새 대화가 아닐 수 있으므로 붙이지 않는다
  if (context && opt.firstPrompt && opt.session === 'new' && !hasOption(tokens, SESSION_OPTIONS) && !hasOwnPrompt(command)) {
    line += ` ${shell === 'cmd' ? `"${CLAUDE_FIRST_PROMPT}"` : `'${CLAUDE_FIRST_PROMPT}'`}`
  }
  return { line, sessionId, usage, context, notes }
}

/**
 * 새로 연 Claude 탭이 켜지자마자 받는 첫 프롬프트: 지금 어느 업체·폴더·브랜치 기준인지 스스로 말하게 한다(답의 근거는 업체 정보 글).
 * 명령줄에 따옴표로 묶어 넣으므로 어느 셸에서도 풀리지 않는 글자만 쓴다: 따옴표, %, $, 백틱, 줄바꿈이 없는 고정 한 줄.
 */
export const CLAUDE_FIRST_PROMPT = '지금 작업 환경을 확인해 줘. 업체, 백엔드 폴더와 브랜치, 프론트엔드 폴더와 브랜치를 짧게 말하고 기다려.'

/** 값 없이 쓰는 옵션. 그 뒤의 낱말은 옵션 값이 아니라 위치 인자(프롬프트)다 */
const FLAG_OPTIONS: readonly string[] = [
  '--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--verbose', '--continue', '-c', '--ide', '--bare',
  '--print', '-p', '--no-session-persistence', '--fork-session', '--strict-mcp-config', '--chrome', '--no-chrome'
]

/**
 * 명령어에 사용자의 프롬프트(위치 인자)나 화면 없는 실행(-p/--print)이 이미 들어 있는지. 들어 있으면 첫 프롬프트를 붙이지 않는다.
 * 옵션마다 값을 받는지 다 알 수는 없으므로 어림한다:
 *   첫 옵션 뒤: 옵션이 아닌 낱말이 다른 값 뒤나 값 없는 옵션 뒤에 오면 프롬프트로 본다(옵션 바로 뒤의 낱말은 그 옵션의 값으로 본다).
 *   첫 옵션 앞: 프로그램 뒤에 빈칸이 든 낱말이 있고 경로(\ 나 /)가 아니면 프롬프트로 본다(`node "C:\x\cli.js"` 같은 프로그램과 구분).
 */
export function hasOwnPrompt(command: string): boolean {
  const tokens = splitCommand(command)
  if (hasOption(tokens, ['-p', '--print'])) return true
  const first = tokens.findIndex((t, i) => i > 0 && t.startsWith('-'))
  const head = first < 0 ? tokens : tokens.slice(0, first)
  if (head.slice(1).some((t) => /\s/.test(t) && !/[\\/]/.test(t))) return true
  if (first < 0) return false
  for (let i = first + 1; i < tokens.length; i++) {
    const prev = tokens[i - 1]
    if (tokens[i].startsWith('-')) continue
    if (!prev.startsWith('-') || prev.includes('=') || FLAG_OPTIONS.includes(prev)) return true
  }
  return false
}

/** 명령어에 시스템 프롬프트 옵션이 이미 들어 있는지(들어 있으면 업체 정보 글을 붙이지 않는다) */
export function hasOwnSystemPrompt(command: string): boolean {
  return hasOption(splitCommand(command), SYSTEM_PROMPT_OPTIONS)
}

/** 명령어에 --settings 가 이미 들어 있는지(들어 있으면 사용량 수집을 주입하지 않는다) */
export function hasOwnSettings(command: string): boolean {
  return hasOption(splitCommand(command), ['--settings'])
}

/**
 * 명령어에서 프로그램 부분만: 첫 옵션(- 로 시작하는 낱말) 앞까지의 원문.
 * "claude --dangerously-skip-permissions" → "claude", "node \"C:\\x\\fake.cjs\" --fake-dir d" → "node \"C:\\x\\fake.cjs\""
 */
export function programPart(command: string): string {
  const text = command.trim()
  let quote = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote !== '') {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch) && text[i + 1] === '-') {
      return text.slice(0, i).trim()
    }
  }
  return text
}

/** `claude auth …` 에 붙일 인자. 모두 고정된 낱말이거나 검사를 거친 이메일이다. */
export function authArgs(action: 'status' | 'login' | 'logout', email = ''): string[] {
  const e = email.trim()
  if (action === 'login' && e !== '' && emailProblem(e) === '') return ['auth', 'login', '--email', e]
  return ['auth', action]
}

export interface AuthLaunch {
  /** true 면 commandLine 을 셸(cmd)로, false 면 file 과 args 를 인자 배열로 실행한다 */
  shell: boolean
  file: string
  args: string[]
  commandLine: string
}

/**
 * `claude auth status` 같은 계정 명령을 실행할 방법. 설정의 Claude 명령어에서 프로그램 부분만 쓴다(옵션은 뺀다).
 *   exe: 프로그램의 첫 낱말을 PATH 에서 찾은 실행 파일 경로(못 찾았으면 '')
 * .exe 면 셸 없이 인자 배열로 띄우고, .cmd/.bat 이거나 찾지 못했으면 셸(cmd)을 거친다(붙는 인자는 authArgs 가 만든 것뿐이다).
 */
export function planAuthLaunch(command: string, args: readonly string[], exe: string): AuthLaunch | { error: string } {
  const program = programPart(command)
  const tokens = splitCommand(program)
  if (tokens.length === 0) return { error: '설정의 "Claude 실행 명령어"가 비어 있습니다.' }
  if (/\.(exe|com)$/i.test(exe)) return { shell: false, file: exe, args: [...tokens.slice(1), ...args], commandLine: '' }
  return { shell: true, file: '', args: [], commandLine: [program, ...args].join(' ') }
}

/** 로그인 창의 터미널이 셸에 입력할 내용: `claude auth login [--email …]` 을 실행하고 끝나면 셸도 닫는다. */
export function authLoginInput(command: string, shell: ShellKind, email: string): string {
  const program = programPart(command)
  if (program === '') return ''
  const line = [program, ...authArgs('login', email)].join(' ')
  return `${line}${shell === 'cmd' ? ' & exit' : '; exit'}\r`
}

// ───────── 사용량 ─────────

/**
 * 사용량 창 하나. usedPercentage 는 0~100, resetsAt 은 ms(모르면 null), limited 는 그 창의 한도에 도달했는지.
 * resetsText 는 초기화 시각을 시각으로 바꾸지 못했을 때 남기는 원문 글(`/usage` 출력의 "Dec 8, 4am (Asia/Seoul)" 등). 화면에 그대로 보인다.
 */
export interface UsageWindow { usedPercentage: number; resetsAt: number | null; limited?: boolean; resetsText?: string }
/** 새로 받은 창 하나(상태 표시줄이나 rate_limit_event 에서). at 은 받은 시각(ms) */
export interface UsageUpdate extends UsageWindow { key: string; at: number; limited: boolean }
/**
 * 창의 종류. five: 5시간, week: 주간(모든 모델), fable: 이름에 fable 이 든 창(주간 모델 한도), other: 그 밖의 모르는 창.
 * 문서에 있는 키는 five_hour, seven_day 뿐이지만 모델별 창이 더 올 수 있어 rate_limits 안의 모든 창을 받는다.
 */
export type UsageKind = 'five' | 'week' | 'fable' | 'other'
export interface UsageEntry extends UsageWindow {
  /** rate_limits 안의 키 이름 그대로(예: seven_day_fable) */
  key: string
  kind: UsageKind
  /** 화면에 보일 이름: "5시간", "주간", "Fable", "주간 Opus" */
  label: string
  /** 이 창의 값을 받은 시각(ms). 창마다 따로 온다 */
  at: number
  limited: boolean
}
export interface ClaudeUsage {
  /** 마지막으로 값을 받은 시각(ms): 창들의 받은 시각 가운데 가장 늦은 것 */
  at: number
  /** 보여 줄 순서대로: 5시간, 주간, Fable, 그 밖의 창(키 이름순) */
  windows: UsageEntry[]
  /** 전체 그림(`/usage` 출력)을 마지막으로 받은 시각(ms). 이보다 먼저 받은 창은 그때 없던 창이므로 다시 받아들이지 않는다 */
  fullAt?: number
}

function clampPct(pct: number): number {
  return Math.min(100, Math.max(0, pct))
}

/** 기록 파일의 창 하나({ used_percentage, resets_at, at?, limited? }). at 이 없으면 기록 전체의 시각을 쓴다 */
function readWindow(key: string, v: unknown, recordAt: number): UsageUpdate | null {
  if (!isRecord(v)) return null
  const pct = num(v.used_percentage)
  if (pct === null) return null
  const resetsAt = toMs(v.resets_at)
  const text = str(v.resets_text).trim()
  return {
    key, usedPercentage: clampPct(pct), resetsAt, at: toMs(v.at) ?? recordAt, limited: v.limited === true,
    ...(resetsAt === null && text !== '' ? { resetsText: text } : {})
  }
}

export function usageKind(key: string): UsageKind {
  if (key === 'five_hour') return 'five'
  if (key === 'seven_day') return 'week'
  return /fable/i.test(key) ? 'fable' : 'other'
}

/** 창의 키 이름 → 화면에 보일 이름. 모르는 창은 읽기 좋게 바꾼다(seven_day_opus → "주간 Opus", five_hour_x → "5시간 X") */
export function usageLabel(key: string): string {
  const kind = usageKind(key)
  if (kind === 'five') return '5시간'
  if (kind === 'week') return '주간'
  if (kind === 'fable') return 'Fable'
  const span = key.startsWith('seven_day') ? '주간' : key.startsWith('five_hour') ? '5시간' : ''
  const rest = (span === '' ? key : key.slice('seven_day'.length))
    .split(/[^A-Za-z0-9]+/).filter((w) => w !== '').map((w) => w[0].toUpperCase() + w.slice(1))
  const text = [span, ...rest].filter((w) => w !== '').join(' ')
  return text === '' ? key : text
}

const KIND_ORDER: Record<UsageKind, number> = { five: 0, week: 1, fable: 2, other: 3 }

/** 창 목록을 화면에 보일 순서(5시간, 주간, Fable, 그 밖의 창은 키 이름순)로 정리한다. 창이 없으면 null */
export function buildUsage(updates: readonly UsageUpdate[], fullAt: number | null = null): ClaudeUsage | null {
  if (updates.length === 0) return null
  const windows: UsageEntry[] = updates.map((u) => ({
    key: u.key, kind: usageKind(u.key), label: usageLabel(u.key), usedPercentage: u.usedPercentage, resetsAt: u.resetsAt, at: u.at, limited: u.limited,
    ...(u.resetsAt === null && u.resetsText !== undefined && u.resetsText !== '' ? { resetsText: u.resetsText } : {})
  }))
  windows.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return { at: Math.max(...windows.map((w) => w.at)), windows, ...(fullAt === null ? {} : { fullAt }) }
}

/**
 * 사용량 기록 파일({ at, rate_limits: { 창: { used_percentage, resets_at, at?, limited? } } })을 읽는다.
 * 상태 표시줄 스크립트가 쓰는 파일과 메인이 병합해 쓰는 파일이 같은 모양이다. rate_limits 안의 창을 모두 받는다. 쓸 값이 없으면 null
 */
export function parseUsageRecord(raw: unknown): ClaudeUsage | null {
  if (!isRecord(raw) || !isRecord(raw.rate_limits)) return null
  const at = toMs(raw.at)
  if (at === null) return null
  const updates: UsageUpdate[] = []
  for (const [key, value] of Object.entries(raw.rate_limits)) {
    const w = readWindow(key, value, at)
    if (w) updates.push(w)
  }
  return buildUsage(updates, toMs(raw.full_at))
}

function toUpdate(w: UsageEntry): UsageUpdate {
  return {
    key: w.key, usedPercentage: w.usedPercentage, resetsAt: w.resetsAt, at: w.at, limited: w.limited,
    ...(w.resetsText === undefined ? {} : { resetsText: w.resetsText })
  }
}

/**
 * 창 단위 병합: 새로 받은 창은 덮어쓰고, 이번에 오지 않은 창은 이전 값을 그대로 둔다.
 * 같은 창이 양쪽에 있으면 더 늦게 받은 쪽이 이긴다(상태 표시줄과 rate_limit_event 가 뒤섞여 와도 순서가 지켜진다).
 * 초기화 시각이 지난 창도 지우지 않는다(화면이 "초기화됨"으로 흐리게 보인다).
 * 전체 그림을 받은 적이 있으면(fullAt) 그보다 먼저 받은 창은 받아들이지 않는다(그때 지운 옛 값이 상태 표시줄 파일에서 되살아나지 않게).
 */
export function mergeUsage(prev: ClaudeUsage | null, updates: readonly UsageUpdate[]): ClaudeUsage | null {
  const fullAt = prev?.fullAt ?? null
  const byKey = new Map<string, UsageUpdate>()
  for (const w of prev?.windows ?? []) byKey.set(w.key, toUpdate(w))
  for (const u of updates) {
    if (fullAt !== null && u.at < fullAt) continue
    const old = byKey.get(u.key)
    if (!old || u.at >= old.at) byKey.set(u.key, u)
  }
  return buildUsage([...byKey.values()], fullAt)
}

/**
 * 전체 그림(`/usage` 출력)으로 바꾼다: 이번에 온 창은 병합하고, 오지 않은 창은 "없음"이므로 받은 시각(at)보다 오래된 것을 지운다.
 * 그 뒤에 상태 표시줄·rate_limit_event 로 받은 창(at 이후)은 그대로 둔다.
 */
export function replaceUsage(prev: ClaudeUsage | null, updates: readonly UsageUpdate[], at: number): ClaudeUsage | null {
  const fullAt = Math.max(prev?.fullAt ?? 0, at)
  const byKey = new Map<string, UsageUpdate>()
  for (const w of prev?.windows ?? []) if (w.at >= at) byKey.set(w.key, toUpdate(w))
  for (const u of updates) {
    const old = byKey.get(u.key)
    if (!old || u.at >= old.at) byKey.set(u.key, u)
  }
  return buildUsage([...byKey.values()], fullAt)
}

/** 기록 파일에 쓸 모양. raw 는 마지막으로 받은 원본(실제 키 이름과 모양을 나중에 확인할 수 있게) */
export function usageRecord(account: string, usage: ClaudeUsage, raw: unknown): Record<string, unknown> {
  const limits: Record<string, unknown> = {}
  for (const w of usage.windows) {
    limits[w.key] = {
      used_percentage: w.usedPercentage, ...(w.resetsAt === null ? {} : { resets_at: Math.round(w.resetsAt / 1000) }),
      ...(w.resetsAt === null && w.resetsText !== undefined ? { resets_text: w.resetsText } : {}), at: w.at, ...(w.limited ? { limited: true } : {})
    }
  }
  return { account, at: usage.at, ...(usage.fullAt === undefined ? {} : { full_at: usage.fullAt }), rate_limits: limits, raw }
}

/** rate_limit_event 한 줄에서 읽은 것. 쓸 창이 없어도(모르는 모양) 원본은 raw 에 남는다 */
export interface RateLimitEvent { windows: UsageUpdate[]; raw: unknown }

/** 이벤트의 창 하나: utilization(0~1) 또는 used_percentage(0~100). 값이 없어도 한도 도달(rejected)이면 100% 로 본다 */
function eventWindow(key: string, v: Record<string, unknown>, now: number): UsageUpdate | null {
  if (key === '') return null
  const limited = v.status === 'rejected'
  const util = num(v.utilization)
  // 0.07 * 100 같은 계산의 끝자리 오차는 버린다
  const pct = util !== null ? Math.round(util * 10000) / 100 : num(v.used_percentage) ?? (limited ? 100 : null)
  if (pct === null) return null
  return { key, usedPercentage: clampPct(pct), resetsAt: toMs(v.resetsAt ?? v.resets_at), at: now, limited }
}

/**
 * 화면 없는 실행(stream-json)이 내보내는 사용량 이벤트 한 줄을 읽는다. 사용량 이벤트가 아니면 null.
 *   { "type":"rate_limit_event", "rate_limit_info": { status, resetsAt, rateLimitType, unifiedWindows: { seven_day: { utilization, resetsAt, status } } } }
 * unifiedWindows 의 키가 창 이름이고, 없으면 rateLimitType + resetsAt(+ utilization)으로 창 하나를 만든다.
 * 형식을 단정하지 않는다: 모르는 모양은 건너뛴다.
 */
export function parseRateLimitEvent(line: unknown, now: number): RateLimitEvent | null {
  let data: unknown = line
  if (typeof line === 'string') {
    if (!line.includes('rate_limit_event')) return null
    try {
      data = JSON.parse(line)
    } catch {
      return null
    }
  }
  if (!isRecord(data) || data.type !== 'rate_limit_event') return null
  const info = isRecord(data.rate_limit_info) ? data.rate_limit_info : null
  if (!info) return { windows: [], raw: data }
  const windows: UsageUpdate[] = []
  if (isRecord(info.unifiedWindows)) {
    for (const [key, value] of Object.entries(info.unifiedWindows)) {
      const w = isRecord(value) ? eventWindow(key, value, now) : null
      if (w) windows.push(w)
    }
  }
  // 이벤트 전체의 상태는 rateLimitType 이 가리키는 창의 것이다
  const type = str(info.rateLimitType)
  const named = windows.find((w) => w.key === type)
  if (named) {
    if (info.status === 'rejected') named.limited = true
  } else {
    const w = eventWindow(type, info, now)
    if (w) windows.push(w)
  }
  return { windows, raw: info }
}

/** 그 종류의 첫 창(없으면 null) */
export function usageOf(usage: ClaudeUsage | null, kind: UsageKind): UsageEntry | null {
  return usage?.windows.find((w) => w.kind === kind) ?? null
}

export type UsageLevel = 'ok' | 'warn' | 'err'
/** 70% 이상 경고, 90% 이상 오류 */
export function usageLevel(pct: number): UsageLevel {
  return pct >= 90 ? 'err' : pct >= 70 ? 'warn' : 'ok'
}

/** "2일 3시간", "4시간 12분", "12분", "1분 미만" */
export function durationText(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60000)
  if (min < 1) return '1분 미만'
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  const m = min % 60
  if (d > 0) return h > 0 ? `${d}일 ${h}시간` : `${d}일`
  if (h > 0) return m > 0 ? `${h}시간 ${m}분` : `${h}시간`
  return `${m}분`
}

export interface UsageBar {
  label: string
  /** 반올림한 사용률(0~100) */
  pct: number
  level: UsageLevel
  /** 초기화 시각이 지나 값이 옛것이면 true(흐리게 보인다) */
  stale: boolean
  text: string
}

/** 사용률 막대 하나에 보일 내용. 값이 없으면 null */
export function usageBar(label: string, w: UsageWindow | null, now: number): UsageBar | null {
  if (!w) return null
  const pct = Math.round(w.usedPercentage)
  if (w.resetsAt !== null && w.resetsAt <= now) return { label, pct, level: 'ok', stale: true, text: `초기화됨(마지막 값 ${pct}%)` }
  // 초기화 시각을 시각으로 바꾸지 못했으면 받은 글을 그대로 보인다("Dec 8, 4am 초기화")
  const reset = w.resetsAt !== null ? `${durationText(w.resetsAt - now)} 뒤 초기화` : w.resetsText !== undefined && w.resetsText !== '' ? `${w.resetsText} 초기화` : ''
  // 한도에 도달한 창은 사용률과 무관하게 오류 단계로 보인다
  if (w.limited === true) return { label, pct, level: 'err', stale: false, text: ['한도 도달', reset].filter((t) => t !== '').join(' · ') }
  return { label, pct, level: usageLevel(pct), stale: false, text: reset }
}

export interface UsageRow extends UsageBar { key: string; kind: UsageKind }

/** 있는 창을 보여 줄 순서대로 막대로 만든다 */
export function usageBars(usage: ClaudeUsage | null, now: number): UsageRow[] {
  if (!usage) return []
  const rows: UsageRow[] = []
  for (const w of usage.windows) {
    const bar = usageBar(w.label, w, now)
    if (bar) rows.push({ ...bar, key: w.key, kind: w.kind })
  }
  return rows
}

/** 사용량 자리 하나. row 가 null 이면 그 창의 값을 받은 적이 없다(화면은 "–" 로 흐리게 둔다. 없는 값을 지어내지 않는다) */
export interface UsageSlot { key: string; kind: UsageKind; label: string; row: UsageRow | null }

const FIXED_SLOTS: readonly (readonly [UsageKind, string, string])[] = [['five', 'five_hour', '5시간'], ['week', 'seven_day', '주간'], ['fable', 'fable', 'Fable']]

/**
 * 화면의 사용량 자리: 5시간 · 주간 · Fable 은 항상 이 순서로 자리가 있고(받지 못한 창은 row 가 null), 그 밖의 창이 뒤에 붙는다.
 * 받은 창이 하나도 없으면 빈 목록(자리 대신 "확인 중/실패/없음" 문구를 보인다).
 */
export function usageSlots(usage: ClaudeUsage | null, now: number): UsageSlot[] {
  const rows = usageBars(usage, now)
  if (rows.length === 0) return []
  const used = new Set<string>()
  const slots: UsageSlot[] = FIXED_SLOTS.map(([kind, key, label]) => {
    const row = rows.find((r) => r.kind === kind) ?? null
    if (row) used.add(row.key)
    return { key: row?.key ?? key, kind, label: row?.label ?? label, row }
  })
  for (const row of rows) if (!used.has(row.key)) slots.push({ key: row.key, kind: row.kind, label: row.label, row })
  return slots
}

// ───────── 사용량 확인 실행(probe) ─────────

/** 같은 계정을 다시 확인하기까지의 최소 간격(수동 새로 고침 포함). 대체 실행으로 넘어가면 실제 요청 1건을 쓴다 */
export const PROBE_MIN_INTERVAL_MS = 60 * 1000
/** 저장된 사용량이 이보다 오래됐으면 앱 시작·계정 전환 때 한 번 다시 확인한다 */
export const USAGE_FRESH_MS = 60 * 1000
export const PROBE_TIMEOUT_MS = 60 * 1000
/** 대체 실행에 stdin 으로 넘기는 프롬프트(도구를 쓸 일이 없는 한 줄 응답) */
export const PROBE_PROMPT = 'hi'
export const PROBE_MODEL = 'haiku'

/**
 * 대체 실행(`/usage` 출력에서 창을 읽지 못했을 때)의 인자: 화면 없이 한 번, 가장 작은 모델로, 한 턴만. stream-json 의 사용량 이벤트를 받는다.
 * 사용자의 명령어에 든 옵션(--dangerously-skip-permissions 등)은 붙이지 않는다. 모델 별칭이 거부되면 withModel=false 로 다시 만든다.
 */
export function probeArgs(withModel: boolean): string[] {
  return ['-p', '--output-format', 'stream-json', '--verbose', ...(withModel ? ['--model', PROBE_MODEL] : []), '--max-turns', '1']
}

// ───────── `/usage` 출력 읽기 ─────────

/** 화면 없는 실행에 stdin 으로 넘기면 Claude Code 가 모델 요청 없이 사용량을 글로 출력하는 명령 */
export const USAGE_COMMAND = '/usage'
/** 대화 기록을 남기지 않는 옵션(`claude --help` 에 있는 것을 확인했다). 모르는 옵션이라고 하면 빼고 다시 시도한다 */
export const NO_PERSIST_OPTION = '--no-session-persistence'
export const USAGE_UNREADABLE_TEXT = '사용량을 읽지 못했습니다'
const USAGE_RAW_MAX = 2000
const USAGE_REASON_MAX = 300

/**
 * `/usage` 확인 실행의 인자: 화면 없이 한 번, 출력은 기본(글). 모델·턴 제한은 명령이 모델로 넘어가는 경우(구버전)를 대비한 것이다.
 * 사용자의 명령어에 든 옵션은 붙이지 않는다.
 */
export function usageProbeArgs(withModel: boolean, noPersist: boolean): string[] {
  return ['-p', ...(withModel ? ['--model', PROBE_MODEL] : []), '--max-turns', '1', ...(noPersist ? [NO_PERSIST_OPTION] : [])]
}

/** 실패 문구에 그 옵션을 모른다는 뜻이 보이는지 */
export function isOptionRejected(text: string, option: string): boolean {
  return /unknown (?:option|argument)|unrecognized (?:option|argument)/i.test(text) && text.includes(option)
}

const MONTHS: readonly string[] = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAY_MS = 86400000

interface WallClock { y: number; m: number; d: number; h: number; mi: number }

/** 그 순간의 달력 시각. tz 가 '' 이면 로컬, 아니면 그 IANA 시간대. 모르는 시간대면 null */
function wallClock(ms: number, tz: string): WallClock | null {
  if (tz === '') {
    const d = new Date(ms)
    return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), mi: d.getMinutes() }
  }
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric'
    }).formatToParts(new Date(ms))
    const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? NaN)
    const out = { y: get('year'), m: get('month'), d: get('day'), h: get('hour') % 24, mi: get('minute') }
    return Object.values(out).every((n) => Number.isFinite(n)) ? out : null
  } catch {
    // 모르는 시간대 이름
    return null
  }
}

/** 달력 시각 → ms. 날짜가 넘치면(32일 등) 다음 달로 넘어간다 */
function wallToMs(w: WallClock, tz: string): number | null {
  if (tz === '') return new Date(w.y, w.m - 1, w.d, w.h, w.mi).getTime()
  const wall = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi)
  let ms = wall
  // 그 시간대의 오프셋만큼 되돌린다(서머타임 경계에서 오프셋이 달라질 수 있어 두 번 맞춘다)
  for (let i = 0; i < 2; i++) {
    const shown = wallClock(ms, tz)
    if (!shown) return null
    ms -= Date.UTC(shown.y, shown.m - 1, shown.d, shown.h, shown.mi) - wall
  }
  return ms
}

/**
 * `/usage` 출력의 초기화 시각 글을 ms 로: "Dec 8, 4am (Asia/Seoul)", "5pm (Asia/Seoul)", "Dec 8, 4:30am", "17:00".
 *   괄호의 IANA 시간대가 있으면 그 시간대, 없으면 로컬.
 *   월·일이 없으면 오늘(이미 지난 시각이면 내일), 연도는 올해(하루 넘게 지난 날짜면 내년).
 * 읽지 못한 글(모르는 낱말이 남음, 시각 없음, 모르는 시간대)은 null — 지어내지 않는다.
 */
export function parseResetText(raw: string, now: number): number | null {
  let text = raw.trim()
  let tz = ''
  const zone = /\(([^()]*)\)\s*$/.exec(text)
  if (zone) {
    tz = zone[1].trim()
    text = text.slice(0, zone.index)
  }
  const today = wallClock(now, tz)
  if (!today) return null
  const date = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(text)
  if (date) text = text.replace(date[0], ' ')
  const half = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b\.?/i.exec(text)
  const time = half ?? /\b(\d{1,2}):(\d{2})\b/.exec(text)
  if (!time) return null
  text = text.replace(time[0], ' ')
  if (/[\p{L}\p{N}]/u.test(text.replace(/\bat\b/gi, ' '))) return null

  let h = Number(time[1])
  const mi = time[2] === undefined ? 0 : Number(time[2])
  if (mi > 59) return null
  if (half) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (half[3].toLowerCase() === 'p' ? 12 : 0)
  } else if (h > 23) {
    return null
  }
  if (!date) {
    const ms = wallToMs({ ...today, h, mi }, tz)
    return ms !== null && ms <= now ? wallToMs({ ...today, d: today.d + 1, h, mi }, tz) : ms
  }
  const m = MONTHS.indexOf(date[1].toLowerCase()) + 1
  const d = Number(date[2])
  if (d < 1 || d > 31) return null
  const ms = wallToMs({ y: today.y, m, d, h, mi }, tz)
  return ms !== null && ms < now - DAY_MS ? wallToMs({ y: today.y + 1, m, d, h, mi }, tz) : ms
}

/** `/usage` 출력에서 읽은 것. windows 가 비었으면 reason 에 사유가 있다 */
export interface UsageText {
  windows: UsageUpdate[]
  /** 출력 원문(길면 앞부분만) */
  raw: string
  /** 창을 하나도 읽지 못한 사유: "사용량을 읽지 못했습니다: {출력의 첫 줄}". 읽었으면 '' */
  reason: string
  /** 출력의 첫 줄(없으면 '') */
  firstLine: string
}

const USAGE_LINE = /^\s*Current\s+(session|week)(?:\s*\(([^)]*)\))?\s*:\s*(\d+(?:\.\d+)?)\s*%\s*used\b(.*)$/i
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

/** "session" → five_hour, "week"(괄호 없음·all models) → seven_day, "week (Fable)" → seven_day_fable, "week (Sonnet only)" → seven_day_sonnet_only */
function usageTextKey(span: string, scope: string): string {
  const base = span.toLowerCase() === 'session' ? 'five_hour' : 'seven_day'
  const slug = scope.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return slug === '' || slug === 'all' || slug === 'all_models' ? base : `${base}_${slug}`
}

/**
 * `/usage` 의 글 출력을 읽는다. 줄 단위로 아래 모양만 고르고 나머지 줄(안내, 기여도 표)은 건너뛴다:
 *   Current session: 12% used · resets 5pm (Asia/Seoul)
 *   Current week (all models): 38% used · resets Dec 8, 4am (Asia/Seoul)
 *   Current week (Fable): 39% used · resets Dec 8, 4am (Asia/Seoul)
 * 초기화 시각을 읽지 못하면 resetsAt 없이 원문 글(resetsText)만 남긴다. 같은 창이 두 번 나오면 처음 것을 쓴다.
 */
export function parseUsageText(stdout: string, now: number): UsageText {
  const lines = stdout.replace(ANSI, '').split(/\r?\n/)
  const windows: UsageUpdate[] = []
  for (const line of lines) {
    const m = USAGE_LINE.exec(line)
    if (!m) continue
    const key = usageTextKey(m[1], m[2] ?? '')
    if (windows.some((w) => w.key === key)) continue
    const pct = clampPct(Number(m[3]))
    const reset = /\bresets?\b\s*:?\s*(.+?)\s*$/i.exec(m[4])
    const text = reset ? reset[1] : ''
    const resetsAt = text === '' ? null : parseResetText(text, now)
    windows.push({ key, usedPercentage: pct, resetsAt, at: now, limited: pct >= 100, ...(resetsAt === null && text !== '' ? { resetsText: text } : {}) })
  }
  const firstLine = (lines.find((l) => l.trim() !== '') ?? '').trim()
  const reason = windows.length > 0 ? '' : firstLine === '' ? USAGE_UNREADABLE_TEXT : `${USAGE_UNREADABLE_TEXT}: ${firstLine}`
  return {
    windows, firstLine, raw: stdout.length > USAGE_RAW_MAX ? stdout.slice(0, USAGE_RAW_MAX) : stdout,
    reason: reason.length > USAGE_REASON_MAX ? `${reason.slice(0, USAGE_REASON_MAX)}…` : reason
  }
}

/** 저장된 사용량이 없거나 오래됐는지(자동 확인의 조건) */
export function usageIsOld(usage: ClaudeUsage | null, now: number): boolean {
  return usage === null || now - usage.at > USAGE_FRESH_MS
}

/** 다음 확인까지 남은 시간(ms). 바로 확인할 수 있으면 0 */
export function probeWaitMs(lastAt: number | null, now: number): number {
  return lastAt === null ? 0 : Math.max(0, PROBE_MIN_INTERVAL_MS - (now - lastAt))
}

/** 확인 실행의 실패 문구에 모델을 받아들이지 않았다는 뜻이 보이는지(보이면 모델 옵션 없이 한 번 더 시도한다) */
export function isModelRejected(text: string): boolean {
  return /model/i.test(text) && /invalid|not (?:found|exist|available|supported|allowed)|unknown|issue with|does not exist|access/i.test(text)
}

export const USAGE_CHECKING_TEXT = '사용량 확인 중…'
export const USAGE_FAILED_TEXT = '사용량을 확인하지 못했습니다'
export const PROBE_RECENT_TEXT = '방금 확인했습니다'

/** checking: 확인 중 / failed: 확인 실패 / none: 받은 값 없음 / ok: 값 있음 */
export type UsageStatus = 'checking' | 'failed' | 'none' | 'ok'
export function usageStatus(a: Pick<ClaudeAccountView, 'probing' | 'usageError' | 'usage'>): UsageStatus {
  if (a.probing) return 'checking'
  if (a.usageError !== '') return 'failed'
  return a.usage === null ? 'none' : 'ok'
}

/** 값이 없을 때 하단 한 줄에 보일 짧은 문구 */
export const USAGE_STATUS_SHORT: Record<UsageStatus, string> = { checking: USAGE_CHECKING_TEXT, failed: '사용량 확인 실패', none: '사용량 없음', ok: '' }

/** "마지막 확인 방금", "마지막 확인 12분 전" */
export function agoText(at: number, now: number): string {
  const ms = now - at
  return ms < 60000 ? '마지막 확인 방금' : `마지막 확인 ${durationText(ms)} 전`
}

export const NO_USAGE_TEXT = 'Claude 를 한 번 실행하면 표시됩니다'

/** 한도 도달 표시를 얼마나 오래 보여 줄지(5시간 창) */
const LIMIT_SHOW_MS = 5 * 60 * 60 * 1000

/** 할 일 실행기가 남긴 "한도 도달" 표시가 아직 유효한지: 그 뒤에 새 사용량 값이 오지 않았고 5시간이 지나지 않았다 */
export function limitActive(limitAt: number | null, usage: ClaudeUsage | null, now: number): boolean {
  if (limitAt === null || now - limitAt >= LIMIT_SHOW_MS) return false
  return usage === null || usage.at <= limitAt
}

const PILL_MARKS: readonly (readonly [UsageKind, string])[] = [['five', '5h'], ['week', '주'], ['fable', 'F']]

/** 상단 알약에 넣을 짧은 값들: 5시간·주간·Fable 가운데 값이 있고 옛것이 아닌 것만 */
export function pillBars(usage: ClaudeUsage | null, now: number): UsageBar[] {
  const out: UsageBar[] = []
  for (const [kind, mark] of PILL_MARKS) {
    const bar = usageBar(mark, usageOf(usage, kind), now)
    if (bar && !bar.stale) out.push(bar)
  }
  return out
}

/** 상단 알약: "기본 · 5h 42% · 주 18%", Fable 값이 있으면 "· F 30%" 까지. 값이 없거나 옛것이면 계정 이름만 */
export function pillText(name: string, usage: ClaudeUsage | null, now: number): string {
  return [name, ...pillBars(usage, now).map((b) => `${b.label} ${b.pct}%`)].join(' · ')
}

/** 알약의 색 단계: 보이는 값 가운데 가장 높은 단계 */
export function pillLevel(usage: ClaudeUsage | null, now: number): UsageLevel {
  const levels = pillBars(usage, now).map((b) => b.level)
  return levels.includes('err') ? 'err' : levels.includes('warn') ? 'warn' : 'ok'
}

// ───────── 계정 전환 ─────────

export interface AccountSwitchPlan {
  /** 새 계정으로 다시 열 Claude 탭 */
  reopen: string[]
  /** 세션 ID 를 몰라 그대로 두는 Claude 탭 */
  fixed: string[]
}

/**
 * 계정을 target 으로 바꿀 때 어느 탭을 다시 열지. 모든 업체의 실행 중인 Claude 탭이 대상이다.
 * 이미 그 계정인 탭, 끝난 탭, 셸 탭, 로그인 창의 터미널은 건드리지 않는다.
 */
export function planAccountSwitch(tabs: readonly TerminalInfo[], target: string): AccountSwitchPlan {
  const plan: AccountSwitchPlan = { reopen: [], fixed: [] }
  for (const t of tabs) {
    if (t.kind !== 'claude' || t.state !== 'running' || isAuthTerminal(t) || t.account === target) continue
    if (isSessionId(t.sessionId)) plan.reopen.push(t.id)
    else plan.fixed.push(t.id)
  }
  return plan
}

/** 다시 연 탭의 화면에 남길 한 줄 */
export function switchNote(name: string): string {
  return `계정 전환: ${name}`
}

/**
 * 셸이 화면에 한 줄을 찍게 하는 명령 앞머리(뒤에 실제 명령을 잇는다).
 * 앱이 출력에 직접 끼워 넣지 않는 이유: 새로 뜬 ConPTY 가 시작하면서 화면을 지우고, 줄 위치도 어긋난다.
 * 따옴표·연산자가 될 수 있는 글자는 빈칸으로 바꾼다(글자, 숫자, 빈칸, : . _ - 만 남긴다).
 */
export function noteCommand(shell: ShellKind, note: string): string {
  const text = note.replace(/[^\p{L}\p{N} :._-]/gu, ' ').replace(/ +/g, ' ').trim()
  if (text === '') return ''
  return shell === 'cmd' ? `echo ${text}& ` : `Write-Host '${text}'; `
}

/** 탭 툴팁에 덧붙일 계정 관련 줄 */
export function accountTabNotes(
  t: Pick<TerminalInfo, 'kind' | 'account' | 'sessionId' | 'usage'>, accounts: readonly Pick<ClaudeAccount, 'id' | 'name'>[], active: string
): string[] {
  const name = accounts.find((a) => a.id === t.account)?.name ?? ''
  const stale = t.account !== '' && t.account !== active
  if (t.kind !== 'claude') return stale ? [`환경은 예전 계정(${name || '제거된 계정'})입니다. 새 탭부터 현재 계정이 적용됩니다.`] : []
  const lines: string[] = []
  if (t.account !== '') lines.push(`계정: ${name || '제거된 계정'}${stale ? ' (현재 계정 아님)' : ''}`)
  if (t.sessionId === '') lines.push('이어 열기 불가(명령어에 세션 옵션이 있습니다)')
  if (!t.usage) lines.push('사용량 수집 꺼짐')
  return lines
}

// ───────── 화면과 주고받는 것 ─────────

export interface ClaudeAccountView extends ClaudeAccount {
  /** 마지막으로 확인한 로그인 상태. 아직 확인하지 않았으면 null */
  auth: ClaudeAuth | null
  checking: boolean
  usage: ClaudeUsage | null
  /** 할 일 실행기가 사용량 한도를 만난 시각(ms). 없으면 null */
  limitAt: number | null
  /** 사용량 확인 실행(probe)이 도는 중인지 */
  probing: boolean
  /** 마지막 사용량 확인이 실패한 사유. 없으면 '' */
  usageError: string
  /** 마지막으로 사용량 확인을 시작한 시각(ms). 한 적이 없으면 null */
  probedAt: number | null
  /** 계정 폴더(기본 계정은 PC 의 기본 폴더). 확인 창과 "폴더 열기"에 쓴다 */
  folder: string
}

export interface ClaudeState {
  accounts: ClaudeAccountView[]
  /** 현재 계정의 id */
  active: string
  /** 로그인보다 우선하는 환경 변수 가운데 잡혀 있는 것의 이름 */
  envOverrides: string[]
  collectUsage: boolean
  /** 사용량을 수집할 수 없는 이유(명령어에 --settings 가 있음 등). 없으면 '' */
  usageNote: string
  /** Claude Code 설치 여부 */
  install: ClaudeInstall
}

export type ClaudeSwitchMode = 'reopen' | 'keep'

export interface ClaudeSwitchPreview {
  /** false 면 전환할 수 없고 reason 에 이유가 있다 */
  allowed: boolean
  reason: string
  target: string
  name: string
  /** 다시 열 Claude 탭 수 */
  tabs: number
  /** 세션 ID 를 몰라 그대로 둘 Claude 탭 수 */
  fixed: number
  /** 대상 계정의 로그인 여부. 아직 모르면 null */
  loggedIn: boolean | null
}

export interface ClaudeSwitchResult {
  state: ClaudeState
  reopened: number
  /** 다시 열지 못한 탭의 사유 */
  failed: string[]
}

export interface ClaudeAddResult {
  state: ClaudeState
  id: string
  /** 사용자에게 알릴 것(대화 기록을 공유하지 못함 등) */
  notes: string[]
}

export interface ClaudeProbeResult {
  state: ClaudeState
  /** 실행하지 않았을 때의 이유("방금 확인했습니다" 등). 실행했으면 '' */
  note: string
}

/** 화면이 쓰는 Claude 계정 API */
export interface ClaudeApi {
  claudeState(): Promise<ClaudeState>
  /** 계정을 추가하고 계정 폴더를 준비한다(기본 폴더는 읽기만 한다) */
  claudeAddAccount(name: string): Promise<ClaudeAddResult>
  claudeRenameAccount(id: string, name: string): Promise<ClaudeState>
  /** 목록에서만 뺀다. 계정 폴더는 남긴다. */
  claudeRemoveAccount(id: string): Promise<ClaudeState>
  /** 로그인 상태를 다시 읽는다. id 가 null 이면 모든 계정 */
  claudeRefresh(id: string | null): Promise<ClaudeState>
  /** 로그인 창의 터미널을 띄운다(그 계정의 환경으로 `claude auth login`). 닫을 때는 closeTerminal */
  claudeLoginStart(id: string, email: string, cols: number, rows: number): Promise<TerminalInfo>
  claudeLogout(id: string): Promise<ClaudeState>
  claudeSwitchPreview(id: string): Promise<ClaudeSwitchPreview>
  /** 현재 계정을 바꾼다. reopen 이면 열려 있는 Claude 탭을 같은 세션으로 다시 연다. */
  claudeSwitch(id: string, mode: ClaudeSwitchMode): Promise<ClaudeSwitchResult>
  /** 계정 폴더를 탐색기로 연다 */
  claudeOpenFolder(id: string): Promise<void>
  /** 그 계정의 사용량을 지금 확인한다(화면 없는 실행 한 번). 최소 간격 안이면 실행하지 않고 note 에 이유를 담는다 */
  claudeProbeUsage(id: string): Promise<ClaudeProbeResult>
  /** Claude Code 설치 여부를 다시 확인한다(있으면 버전도 읽는다) */
  claudeCheckInstall(): Promise<ClaudeState>
  /** 공식 설치 명령을 실행하는 터미널(PowerShell)을 띄운다. 명령이 끝나면 셸도 끝난다. 닫을 때는 closeTerminal */
  claudeInstallStart(cols: number, rows: number): Promise<TerminalInfo>
  onClaudeChanged(cb: (state: ClaudeState) => void): () => void
}

// ───────── 상태 표시줄 명령 ─────────

/**
 * --settings 에 넣을 상태 표시줄 명령. Claude Code 는 이 문자열을 bash(Git Bash)나 PowerShell 로 실행하므로
 * 어느 셸에서나 같은 뜻이 되는 모양만 쓴다: 슬래시(/) 경로를 큰따옴표로 묶는다.
 *   hasNode: PATH 에 node 가 있는지. 있으면 `node "<스크립트>"`, 없으면 앱이 만들어 둔 실행 묶음(wrapper, .cmd)을 부른다.
 * 셸이 풀어 버리는 글자($, 백틱, %)가 경로에 있으면 안전하게 넘길 수 없으므로 ''(수집하지 않음).
 */
export function statusLineCommand(hasNode: boolean, script: string, wrapper: string): string {
  const fwd = (p: string): string => p.replace(/\\/g, '/')
  const target = fwd(hasNode ? script : wrapper)
  if (target === '' || /["$`%\u0000-\u001f]/.test(target)) return ''
  if (hasNode) return `node "${target}"`
  return /\s/.test(target) ? `"${target}"` : target
}
