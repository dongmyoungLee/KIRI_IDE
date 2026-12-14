import type { ClientProfile } from './client'
import { CONTEXT_OFF_TEXT, CONTEXT_ON_TEXT, NOTES_ON_TEXT } from './claudeContext'

export type TerminalKind = 'claude' | 'powershell' | 'cmd'
export type ShellKind = 'powershell' | 'cmd'
/** 터미널을 여는 위치: 프로필의 백엔드 폴더 또는 프론트엔드 폴더 */
export type TerminalWhere = 'backend' | 'frontend'
/** running: 셸이 떠 있음 / exited: 셸이 스스로 끝남(내용은 남아 있다) / waiting: 앱을 켤 때 되살린 Claude 탭으로, 화면에 보일 때 이어 연다(아직 프로세스가 없다) */
export type TerminalState = 'running' | 'exited' | 'waiting'

export const TERMINAL_KINDS: readonly TerminalKind[] = ['claude', 'powershell', 'cmd']
export const SHELL_KINDS: readonly ShellKind[] = ['powershell', 'cmd']
export const TERMINAL_WHERES: readonly TerminalWhere[] = ['backend', 'frontend']

export interface TerminalInfo {
  id: string
  /** 이 터미널이 속한 업체 */
  client: string
  kind: TerminalKind
  /** 탭 이름. 예: Claude Code, Claude Code 2 */
  title: string
  /** 작업 폴더(업체의 저장소 폴더) */
  cwd: string
  /** 연 쪽 */
  where: TerminalWhere
  /** Claude 탭이 --add-dir 로 함께 연 다른 쪽 저장소 폴더. 없으면 '' */
  addDir: string
  state: TerminalState
  /** exited 일 때의 종료 코드. 알 수 없으면 null */
  exitCode: number | null
  pid: number | null
  /** 이 탭을 띄운 환경의 Claude 계정 id. 모르면 '' */
  account: string
  /** Claude 탭에 앱이 붙인 세션 ID(계정을 바꿀 때 --resume 으로 이어 연다). 붙이지 않았으면 '' */
  sessionId: string
  /** Claude 탭에 사용량 수집용 --settings 를 붙였는지 */
  usage: boolean
  /** Claude 탭에 지금 업체의 작업 환경 글(--append-system-prompt-file)을 붙였는지 */
  context: boolean
  /** Claude 탭에 그 업체의 옵시디언 노트 폴더를 --add-dir 로 붙였는지 */
  notes: boolean
  /** 이어 열려던 대화의 기록이 없어 Claude 가 바로 끝났는지(새 대화로 다시 띄우면 풀린다) */
  resumeFailed: boolean
}

/** 화면으로 보내는 출력 조각. offset 은 이 터미널이 지금까지 낸 출력에서 data 가 시작하는 위치 */
export interface TerminalChunk { id: string; data: string; offset: number }
/** 보관 중인 최근 출력. offset 은 data 의 시작 위치 */
export interface TerminalReplay { data: string; offset: number }

/** 여러 터미널을 종료한 결과. left 는 끝내 사라지지 않은 PID */
export interface KillResult { ok: boolean; closed: number; left: number[] }

export interface TerminalSize { cols: number; rows: number }
export const DEFAULT_TERMINAL_SIZE: TerminalSize = { cols: 80, rows: 24 }
/** 터미널별로 보관하는 최근 출력의 글자 수(화면을 다시 불러왔을 때 되살리는 용도) */
export const REPLAY_CAPACITY = 1_000_000

export const FONT_SIZE_RANGE = { min: 8, max: 32 }

const LABELS: Record<TerminalKind, string> = { claude: 'Claude Code', powershell: 'PowerShell', cmd: 'cmd' }

export function kindLabel(kind: TerminalKind): string {
  return LABELS[kind]
}

/** 새 탭 이름. 같은 종류가 이미 있으면 2부터, 비어 있는 가장 작은 번호를 붙인다. */
export function nextTitle(kind: TerminalKind, titles: readonly string[]): string {
  const label = kindLabel(kind)
  const used = new Set(titles)
  if (!used.has(label)) return label
  for (let n = 2; ; n++) {
    const title = `${label} ${n}`
    if (!used.has(title)) return title
  }
}

function folderOf(profile: ClientProfile | null, where: TerminalWhere): string {
  return profile?.[where]?.path.trim() ?? ''
}

/** 프로필만 보고 고른 열 위치(폴더가 실제로 있는지는 planLaunch 가 본다). 고른 쪽이 프로필에 없으면 다른 쪽, 둘 다 없으면 null */
export function resolveWhere(profile: ClientProfile | null, preferred: TerminalWhere): TerminalWhere | null {
  const other: TerminalWhere = preferred === 'backend' ? 'frontend' : 'backend'
  if (folderOf(profile, preferred) !== '') return preferred
  if (folderOf(profile, other) !== '') return other
  return null
}

function otherWhere(where: TerminalWhere): TerminalWhere {
  return where === 'backend' ? 'frontend' : 'backend'
}

function whereName(where: TerminalWhere): string {
  return where === 'backend' ? '백엔드' : '프론트엔드'
}

/** 같은 폴더인지(대소문자, 슬래시 방향, 끝의 구분자는 무시) */
function samePath(a: string, b: string): boolean {
  const norm = (p: string): string => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
  return norm(a) === norm(b)
}

export type FolderProblem = 'unregistered' | 'notFound'

/** 새 터미널을 어디서 열지 정한 결과 */
export interface LaunchPlan {
  /** 열 쪽. 쓸 수 있는 폴더가 하나도 없으면 null */
  where: TerminalWhere | null
  /** 작업 폴더(저장소 폴더). where 가 null 이면 '' */
  cwd: string
  /** 함께 볼 수 있는 다른 쪽 저장소 폴더. 없거나 같은 폴더면 '' */
  other: string
  /** 쓸 수 없는 쪽과 그 이유(고른 쪽부터) */
  problems: { where: TerminalWhere; path: string; problem: FolderProblem }[]
}

/**
 * 새 터미널의 작업 폴더를 정한다. 서버 실행 위치(cwd 하위 폴더)가 아니라 저장소 폴더(path)를 쓴다.
 * 고른 쪽이 등록되지 않았거나 폴더가 없으면 다른 쪽에서 열고, 둘 다 안 되면 홈 폴더로 떨어지지 않고 where 를 null 로 돌려준다.
 */
export function planLaunch(profile: ClientProfile | null, preferred: TerminalWhere, exists: (path: string) => boolean): LaunchPlan {
  const plan: LaunchPlan = { where: null, cwd: '', other: '', problems: [] }
  const usable: { where: TerminalWhere; path: string }[] = []
  for (const where of [preferred, otherWhere(preferred)]) {
    const path = folderOf(profile, where)
    if (path === '') {
      plan.problems.push({ where, path: '', problem: 'unregistered' })
    } else if (!exists(path)) {
      plan.problems.push({ where, path, problem: 'notFound' })
    } else {
      usable.push({ where, path })
    }
  }
  if (usable.length === 0) return plan
  plan.where = usable[0].where
  plan.cwd = usable[0].path
  if (usable.length > 1 && !samePath(usable[0].path, usable[1].path)) plan.other = usable[1].path
  return plan
}

/** Claude 탭이 시작하는 쪽. 다른 쪽(프론트엔드)은 --add-dir 로 붙는다. */
export const CLAUDE_WHERE: TerminalWhere = 'backend'
/** 셸 탭(PowerShell, cmd)을 여는 쪽. 위치를 고르지 않고 항상 백엔드에서 연다(없으면 planLaunch 가 프론트엔드로 넘긴다). */
export const SHELL_WHERE: TerminalWhere = 'backend'

/** + 메뉴와 단축키로 그 종류의 탭을 여는 쪽. 프론트엔드 폴더의 셸은 파일 탭의 "이 폴더에서 터미널 열기"로 연다. */
export function launchWhere(kind: TerminalKind): TerminalWhere {
  return kind === 'claude' ? CLAUDE_WHERE : SHELL_WHERE
}

/** 열 수 없는 이유를 사용자에게 보일 문구로 */
export function launchProblemText(plan: LaunchPlan): string {
  return plan.problems
    .map((p) => (p.problem === 'unregistered' ? `${whereName(p.where)} 폴더가 등록되지 않았습니다.` : `${whereName(p.where)} 폴더를 찾지 못했습니다: ${p.path}`))
    .join(' ')
}

/** 어디서 열렸는지: "백엔드", 다른 쪽도 함께 열었으면 "백엔드 + 프론트엔드" */
export function placeLabel(where: TerminalWhere, addDir: string): string {
  return addDir === '' ? whereName(where) : `${whereName(where)} + ${whereName(otherWhere(where))}`
}

/** 탭에 보일 이름: "Claude Code", "PowerShell", "cmd"(여러 개면 번호). 어디서 열렸는지는 툴팁에만 둔다. */
export function tabLabel(t: Pick<TerminalInfo, 'title'>): string {
  return t.title
}

/** 탭에 마우스를 올렸을 때 보일 설명: 이름, 어디서 열렸는지, 폴더 경로. Claude 탭은 업체 정보를 넘겼는지도 한 줄로(파일 경로는 보이지 않는다) */
export function tabTooltip(t: Pick<TerminalInfo, 'kind' | 'title' | 'where' | 'addDir' | 'cwd' | 'context' | 'notes'>): string {
  const lines = [`${t.title} · ${placeLabel(t.where, t.addDir)}`, t.cwd]
  if (t.addDir !== '') lines.push(`--add-dir ${t.addDir}`)
  if (t.kind === 'claude') lines.push(t.context ? CONTEXT_ON_TEXT : CONTEXT_OFF_TEXT)
  if (t.kind === 'claude' && t.notes) lines.push(NOTES_ON_TEXT)
  return lines.join('\n')
}

/**
 * 셸에 입력할 명령줄에 경로를 한 인자로 넣기 위한 따옴표 처리. 안전하게 넘길 수 없는 경로면 null.
 *   PowerShell: 작은따옴표(안에서는 $ 와 백틱이 풀리지 않는다). 작은따옴표로 통하는 글자는 두 번 쓴다.
 *   cmd: 큰따옴표. 그 안에서도 %이름% 은 풀리고 대화형 cmd 에는 이를 막을 방법이 없으므로 % 가 든 경로는 넘기지 않는다.
 * 큰따옴표와 제어 문자는 Windows 경로에 쓸 수 없는 글자이므로 받지 않는다.
 */
export function quoteShellPath(shell: ShellKind, path: string): string | null {
  if (path === '' || /["\u0000-\u001f]/.test(path)) return null
  // 끝의 구분자는 뗀다: "C:\dir\" 는 프로그램이 인자를 나눌 때 닫는 따옴표가 먹힌다. 드라이브 루트는 "C:\." 로 쓴다.
  let p = path.replace(/[\\/]+$/, '')
  if (/^[A-Za-z]:$/.test(p)) p += '\\.'
  if (shell === 'cmd') return p.includes('%') ? null : `"${p}"`
  return `'${p.replace(/['\u2018\u2019\u201a\u201b]/g, (q) => q + q)}'`
}

const ADD_DIR_OPTION = /(^|\s)--add-dir(\s|=|$)/

/**
 * Claude 탭이 입력할 명령어. 다른 쪽 저장소 폴더(addDir)가 있으면 --add-dir 로 붙여 두 소스를 함께 보게 한다.
 * 사용자가 명령어에 이미 --add-dir 를 넣었으면 다시 붙이지 않는다.
 */
export function claudeCommandLine(command: string, shell: ShellKind, addDir: string | readonly string[]): string {
  const base = command.trim()
  return [base, ...addDirsFor(command, shell, addDir).map((d) => `--add-dir ${quoteShellPath(shell, d)}`)].join(' ')
}

/**
 * 그 명령어에 실제로 --add-dir 로 붙일 폴더들(다른 쪽 저장소, 업체 노트 폴더). 빈 값과 같은 폴더가 두 번 나온 것은 뺀다.
 * 사용자가 명령어에 이미 --add-dir 를 넣었으면 하나도 붙이지 않는다(함께 열 폴더를 사용자가 직접 정한 것으로 본다).
 * 안전하게 따옴표로 묶을 수 없는 경로는 그 폴더만 뺀다.
 */
export function addDirsFor(command: string, shell: ShellKind, addDir: string | readonly string[]): string[] {
  const base = command.trim()
  if (base === '' || ADD_DIR_OPTION.test(base)) return []
  const out: string[] = []
  for (const dir of typeof addDir === 'string' ? [addDir] : addDir) {
    if (dir === '' || out.some((d) => samePath(d, dir)) || quoteShellPath(shell, dir) === null) continue
    out.push(dir)
  }
  return out
}

/** 그 탭이 띄울 셸. Claude 탭은 기본 셸 안에서 명령어를 실행한다. */
export function shellOf(kind: TerminalKind, defaultShell: ShellKind): ShellKind {
  return kind === 'claude' ? defaultShell : kind
}

export interface ShellSpec {
  file: string
  /** 문자열이면 명령줄에 그대로 붙인다(cmd 의 따옴표 규칙 때문에) */
  args: string[] | string
}

// 한글이 깨지지 않게 콘솔 입출력을 UTF-8 로 맞춘다. 인자 따옴표 처리에 걸리지 않도록 큰따옴표 없이 쓴다.
const POWERSHELL_UTF8 =
  '$OutputEncoding = [Console]::InputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false'

/** 셸 실행 파일과 인자. exe 는 찾아 둔 실행 파일 경로 */
export function shellSpec(shell: ShellKind, exe: string): ShellSpec {
  if (shell === 'cmd') return { file: exe, args: '/K chcp 65001>nul' }
  return { file: exe, args: ['-NoLogo', '-NoExit', '-Command', POWERSHELL_UTF8] }
}

/** 셸이 뜬 뒤 대신 입력해 줄 내용. Claude 탭만 설정의 명령어를 입력한다. */
export function startupInput(kind: TerminalKind, claudeCommand: string): string {
  if (kind !== 'claude') return ''
  const command = claudeCommand.trim()
  return command === '' ? '' : `${command}\r`
}

export function terminalsOf(list: readonly TerminalInfo[], client: string): TerminalInfo[] {
  return list.filter((t) => t.client === client)
}

/** 업체별 실행 중인 터미널 수 */
export function runningCounts(list: readonly TerminalInfo[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const t of list) {
    if (t.state === 'running') counts[t.client] = (counts[t.client] ?? 0) + 1
  }
  return counts
}

// 이 앱을 Claude Code 터미널에서 띄웠을 때 따라 들어오는 "그 세션"의 표식.
// 넘기면 탭 안의 Claude 가 다른 세션의 자식으로 오해하므로 뺀다. 설정 성격의 변수는 그대로 둔다(CLAUDE_CONFIG_DIR 는 그 뒤에 계정 환경 accountEnv 가 정한다).
const SESSION_ENV = new Set([
  'CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN'
])

// 앱을 띄운 쪽에서 따라 들어온 "색을 쓰지 마라"·"나는 다른 터미널이다" 표식. 넘기면 탭 안의 프로그램이 흑백으로 나오거나 터미널을 잘못 알아본다.
const DISPLAY_ENV = new Set(['NO_COLOR', 'FORCE_COLOR', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION'])

/** 셸에 넘길 환경 변수. 이 터미널은 24비트 색을 그릴 수 있으므로 COLORTERM 을 알린다. */
export function terminalEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    const name = key.toUpperCase()
    if (value === undefined || SESSION_ENV.has(name) || DISPLAY_ENV.has(name)) continue
    out[key] = value
  }
  out.COLORTERM = 'truecolor'
  return out
}

function clampInt(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback
  return Math.min(max, Math.max(min, Math.floor(v)))
}

/** 화면이 보낸 크기를 pty 가 받을 수 있는 범위로 맞춘다 */
export function clampSize(cols: number, rows: number): TerminalSize {
  return {
    cols: clampInt(cols, 2, 1000, DEFAULT_TERMINAL_SIZE.cols),
    rows: clampInt(rows, 1, 500, DEFAULT_TERMINAL_SIZE.rows)
  }
}

/** 보관 출력 뒤에 새 출력을 붙인다. 용량을 넘으면 앞을 버리고 시작 위치를 민다. */
export function appendReplay(replay: TerminalReplay, data: string, capacity = REPLAY_CAPACITY): TerminalReplay {
  const joined = replay.data + data
  const over = joined.length - capacity
  return over > 0 ? { data: joined.slice(over), offset: replay.offset + over } : { data: joined, offset: replay.offset }
}

/** pos 까지 이미 받았을 때 이 조각에서 새로 쓸 부분 */
export function freshPart(pos: number, chunk: TerminalChunk): string {
  const skip = pos - chunk.offset
  if (skip <= 0) return chunk.data
  return skip >= chunk.data.length ? '' : chunk.data.slice(skip)
}

/** 탭을 닫은 뒤 보여 줄 터미널 탭: 오른쪽 탭, 없으면 왼쪽 탭, 그것도 없으면 ''(고정 탭으로 돌아간다) */
export function neighborAfterClose(ids: readonly string[], closing: string): string {
  const idx = ids.indexOf(closing)
  if (idx < 0) return ''
  return ids[idx + 1] ?? ids[idx - 1] ?? ''
}
