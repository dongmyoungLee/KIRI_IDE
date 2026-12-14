import { formatMs } from './switch'
import { quoteShellPath } from './terminal'
import { CONTEXT_FILE_OPTION, SYSTEM_PROMPT_OPTIONS } from './claudeContext'

/** 실행형 할 일(plan.md 12장): 적어 둔 프롬프트를 Claude Code 가 화면 없이 수행하는 작업 대기열 */
export type TodoStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped' | 'interrupted'
export const TODO_STATUSES: readonly TodoStatus[] = ['pending', 'running', 'done', 'failed', 'skipped', 'interrupted']
export const TODO_STATUS_LABELS: Record<TodoStatus, string> = {
  pending: '대기', running: '실행 중', done: '완료', failed: '실패', skipped: '건너뜀', interrupted: '중단됨'
}

export interface TodoItem {
  id: string
  /** 이 할 일을 수행할 업체 */
  client: string
  /** Claude Code 에 넘길 프롬프트(여러 줄) */
  prompt: string
  status: TodoStatus
  createdAt: number
  startedAt: number | null
  endedAt: number | null
  /** 결과 요약(마지막 result 이벤트의 글). 없으면 '' */
  summary: string
  /** 실패·건너뜀·중단의 사유. 없으면 '' */
  error: string
  /** 전체 출력 로그 파일. 아직 실행한 적이 없으면 '' */
  logPath: string
  costUsd: number | null
  turns: number | null
  /** Claude Code 가 알려 준 소요 시간(ms) */
  apiMs: number | null
}

/** none: 계속 / afterItem: 지금 항목이 끝나면 멈춤 / now: 프로세스 트리를 종료하고 바로 멈춤 */
export type TodoStop = 'none' | 'afterItem' | 'now'
export type TodoRunPhase = 'running' | 'done' | 'failed' | 'stopped'
export type TodoStage = '' | 'switching' | 'executing'

/** 한 번의 대기열 실행 */
export interface TodoRun {
  runId: number
  phase: TodoRunPhase
  /** 실행하기로 한 항목(순서대로) */
  ids: string[]
  /** 지금 몇 번째 항목인지(1부터). 끝난 뒤에는 마지막으로 다룬 항목 */
  position: number
  total: number
  currentId: string
  currentClient: string
  stage: TodoStage
  startedAt: number
  endedAt: number | null
  stop: TodoStop
  done: number
  failed: number
  skipped: number
  /** 업체 전환 횟수 */
  switches: number
  /** 멈춘 이유(실패 사유, 사용량 한도, 중단). 끝까지 갔으면 '' */
  message: string
}

export interface TodoSnapshot { items: TodoItem[]; run: TodoRun | null }

// ───────── 화면에 보일 출력 ─────────

/** text: 어시스턴트 글 / tool: 도구 사용 한 줄 / info: 진행 안내 / error: 오류 / raw: 모르는 형태의 원문 / result: 마지막 결과 */
export type TodoLineKind = 'text' | 'tool' | 'info' | 'error' | 'raw' | 'result'
export interface TodoOutLine { kind: TodoLineKind; text: string }
/** 실행 중인 항목의 출력 조각. reset 이면 그 항목의 이전 출력을 버리고 새로 시작한다 */
export interface TodoOutputBatch { id: string; lines: TodoOutLine[]; reset: boolean }

export interface StreamResult {
  isError: boolean
  text: string
  costUsd: number | null
  turns: number | null
  durationMs: number | null
}

export interface ParsedLine {
  lines: TodoOutLine[]
  /** result 이벤트였으면 그 내용 */
  result: StreamResult | null
  /** 이 줄에 든 어시스턴트 글(없으면 '') */
  assistantText: string
}

const MAX_SHOWN = 6000
const MAX_RAW = 600
/** 로그 파일에서 앱이 적은 줄(머리말)과 오류 출력 줄의 표식 */
export const LOG_NOTE_PREFIX = '# '
export const LOG_STDERR_PREFIX = '[stderr] '

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).find((l) => l.trim() !== '')?.trim() ?? ''
}

/** 도구 입력에서 한 줄 요약에 쓸 값: 잘 알려진 칸을 먼저 보고, 없으면 처음 나오는 문자열 */
const TOOL_KEYS = ['command', 'file_path', 'path', 'pattern', 'query', 'url', 'description', 'prompt', 'skill']
function toolSummary(name: string, input: unknown): string {
  let detail = ''
  if (isRecord(input)) {
    for (const key of TOOL_KEYS) {
      if (typeof input[key] === 'string' && input[key] !== '') {
        detail = input[key] as string
        break
      }
    }
    if (detail === '') detail = str(Object.values(input).find((v) => typeof v === 'string' && v !== ''))
  }
  const line = firstLine(detail)
  return line === '' ? name : `${name}: ${clip(line, 200)}`
}

/** tool_result 의 내용(문자열이거나 글 조각의 배열) */
function blockText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((c) => (isRecord(c) ? str(c.text) : typeof c === 'string' ? c : '')).filter((t) => t !== '').join('\n')
}

const EMPTY: ParsedLine = { lines: [], result: null, assistantText: '' }

/**
 * stream-json 한 줄을 사람이 읽을 수 있는 줄로 바꾼다. 형식을 단정하지 않는다:
 * JSON 이 아니거나 모르는 형태면 원문을 그대로(길면 잘라서) 보여 주고, 원문 전체는 로그 파일에 남아 있다.
 */
export function parseStreamLine(raw: string): ParsedLine {
  const line = raw.replace(/\r$/, '')
  if (line.trim() === '') return EMPTY
  if (line.startsWith(LOG_NOTE_PREFIX)) return { ...EMPTY, lines: [{ kind: 'info', text: line.slice(LOG_NOTE_PREFIX.length) }] }
  if (line.startsWith(LOG_STDERR_PREFIX)) return { ...EMPTY, lines: [{ kind: 'error', text: line.slice(LOG_STDERR_PREFIX.length) }] }
  const rawLine: ParsedLine = { ...EMPTY, lines: [{ kind: 'raw', text: clip(line, MAX_RAW) }] }
  let data: unknown
  try {
    data = JSON.parse(line)
  } catch {
    return rawLine
  }
  if (!isRecord(data) || typeof data.type !== 'string') return rawLine

  if (data.type === 'result') {
    const subtype = str(data.subtype)
    const isError = data.is_error === true || (subtype !== '' && subtype !== 'success')
    const text = str(data.result) !== '' ? str(data.result) : str(data.error)
    const result: StreamResult = {
      isError, text,
      costUsd: num(data.total_cost_usd) ?? num(data.cost_usd),
      turns: num(data.num_turns),
      durationMs: num(data.duration_ms)
    }
    const shown = text !== '' ? text : subtype !== '' ? `결과: ${subtype}` : '결과 없음'
    return { lines: [{ kind: isError ? 'error' : 'result', text: clip(shown, MAX_SHOWN) }], result, assistantText: '' }
  }

  if (data.type === 'system') {
    const subtype = str(data.subtype)
    if (subtype === 'init') {
      const model = str(data.model)
      return { ...EMPTY, lines: [{ kind: 'info', text: model === '' ? '세션 시작' : `세션 시작 · ${model}` }] }
    }
    return { ...EMPTY, lines: [{ kind: 'info', text: subtype === '' ? 'system' : `system: ${subtype}` }] }
  }

  if (data.type === 'assistant' || data.type === 'user') {
    const message = isRecord(data.message) ? data.message : data
    const content = message.content
    const lines: TodoOutLine[] = []
    /** 아직 줄로 내보내지 않은 글(도구 사용 앞에서 끊어 순서를 지킨다) */
    const texts: string[] = []
    const said: string[] = []
    const say = (text: string): void => {
      if (text.trim() === '') return
      texts.push(text)
      said.push(text)
    }
    if (typeof content === 'string') {
      if (data.type === 'assistant') say(content)
    } else if (Array.isArray(content)) {
      for (const block of content) {
        if (!isRecord(block)) continue
        if (block.type === 'text' && data.type === 'assistant') {
          say(str(block.text))
        } else if (block.type === 'tool_use') {
          flushTexts(texts, lines)
          lines.push({ kind: 'tool', text: toolSummary(str(block.name) || '도구', block.input) })
        } else if (block.type === 'tool_result' && block.is_error === true) {
          lines.push({ kind: 'error', text: `도구 오류: ${clip(firstLine(blockText(block.content)) || '(내용 없음)', 300)}` })
        }
      }
    } else {
      return rawLine
    }
    flushTexts(texts, lines)
    return { lines, result: null, assistantText: said.join('\n').trim() }
  }

  // 글자 단위로 흘러오는 조각(부분 메시지)은 완성된 메시지가 따로 오므로 보이지 않는다
  if (data.type === 'stream_event') return EMPTY
  // 사용량 이벤트는 계정의 사용량 표시로 가고(실행기가 따로 읽는다) 출력에는 보이지 않는다. 원문은 로그 파일에 남는다
  if (data.type === 'rate_limit_event') return EMPTY
  return rawLine
}

function flushTexts(texts: string[], lines: TodoOutLine[]): void {
  if (texts.length === 0) return
  lines.push({ kind: 'text', text: clip(texts.join('\n').trim(), MAX_SHOWN) })
  texts.length = 0
}

/** 조각으로 들어오는 출력을 줄 단위로 나눈다. JSON 한 줄이 조각 사이에 걸쳐도 온전한 줄만 내보낸다. */
export class LineBuffer {
  private rest = ''
  constructor(private readonly maxLength = 16 * 1024 * 1024) {}

  push(chunk: string): string[] {
    const parts = (this.rest + chunk).split('\n')
    this.rest = parts.pop() ?? ''
    // 줄바꿈 없이 끝없이 쌓이는 출력이 메모리를 차지하지 않게 한다
    if (this.rest.length > this.maxLength) {
      parts.push(this.rest)
      this.rest = ''
    }
    return parts.map((p) => p.replace(/\r$/, ''))
  }

  flush(): string[] {
    const rest = this.rest
    this.rest = ''
    return rest === '' ? [] : [rest.replace(/\r$/, '')]
  }
}

// ───────── 결과 판정 ─────────

const LIMIT_PATTERN = /usage limit|rate limit|limit reached|hit your limit|reached your limit|out of (?:extra )?usage|limit will reset|limit resets|사용량 한도/i

/** 사용량 한도에 걸렸다는 문구인지 */
export function isUsageLimit(text: string): boolean {
  return LIMIT_PATTERN.test(text)
}

export const LIMIT_REASON = '사용량 한도'

/** 프로세스 하나가 끝난 결과 */
export interface ExecOutcome {
  /** 종료 코드. 강제 종료 등으로 알 수 없으면 null */
  code: number | null
  /** 실행 자체를 못 했을 때의 사유. 없으면 '' */
  spawnError: string
  result: StreamResult | null
  /** 오류 출력의 마지막 몇 줄 */
  stderrTail: string
  /** 마지막 어시스턴트 글 */
  lastText: string
}

export interface Verdict {
  ok: boolean
  summary: string
  error: string
  /** 사용량 한도에 걸려 실패했다(대기열을 멈춘다) */
  limit: boolean
}

const MAX_SUMMARY = 4000

/** 종료 코드가 0 이 아니거나 result 가 오류면 실패. 실패 문구에 사용량 한도가 보이면 사유를 "사용량 한도"로 둔다. */
export function judge(o: ExecOutcome): Verdict {
  const summary = clip((o.result?.text ?? '') !== '' ? (o.result?.text ?? '') : o.lastText, MAX_SUMMARY)
  if (o.spawnError !== '') return { ok: false, summary: '', error: `실행하지 못했습니다: ${o.spawnError}`, limit: false }
  const failed = o.code !== 0 || o.result?.isError === true
  if (!failed) {
    // 한도 안내만 남기고 정상 종료하는 경우: 짧은 결과 글이 통째로 한도 문구일 때만 한도로 본다
    const text = o.result?.text ?? ''
    if (text !== '' && text.length <= 200 && isUsageLimit(text)) return { ok: false, summary, error: LIMIT_REASON, limit: true }
    return { ok: true, summary, error: '', limit: false }
  }
  if (isUsageLimit(`${o.result?.text ?? ''}\n${o.stderrTail}\n${o.lastText}`)) return { ok: false, summary, error: LIMIT_REASON, limit: true }
  const errTail = o.stderrTail.trim()
  const why = o.result?.isError === true && o.result.text !== '' ? o.result.text.trim()
    : errTail !== '' ? errTail
    : o.code === null ? '프로세스가 비정상 종료됐습니다.' : `종료 코드 ${o.code}`
  return { ok: false, summary, error: clip(why, 600), limit: false }
}

// ───────── 실행 명령 ─────────

/** 명령줄을 인자로 나눈다. 큰따옴표·작은따옴표로 묶은 부분은 한 인자다. 역슬래시는 글자 그대로 둔다(Windows 경로). */
export function splitCommand(command: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote = ''
  let has = false
  for (const ch of command) {
    if (quote !== '') {
      if (ch === quote) quote = ''
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      has = true
    } else if (/\s/.test(ch)) {
      if (has || cur !== '') out.push(cur)
      cur = ''
      has = false
    } else {
      cur += ch
    }
  }
  if (has || cur !== '') out.push(cur)
  return out
}

export function hasOption(tokens: readonly string[], names: readonly string[]): boolean {
  return tokens.some((t) => names.some((n) => t === n || t.startsWith(`${n}=`)))
}

/** 할 일이 쓸 명령어: 전용 명령어가 있으면 그것, 없으면 Claude 탭의 명령어 */
export function baseCommand(claudeCommand: string, todoCommand: string): string {
  return todoCommand.trim() !== '' ? todoCommand.trim() : claudeCommand.trim()
}

/** 화면 없는 실행에 필요한 인자. 명령어에 이미 있는 것은 다시 붙이지 않는다. */
export function headlessArgs(tokens: readonly string[]): string[] {
  const out: string[] = []
  if (!hasOption(tokens, ['-p', '--print'])) out.push('-p')
  if (!hasOption(tokens, ['--output-format'])) out.push('--output-format', 'stream-json')
  if (!hasOption(tokens, ['--verbose'])) out.push('--verbose')
  return out
}

/** 권한 확인을 건너뛰는 옵션이 들어 있는지(확인 창의 경고) */
export function skipsPermissions(command: string): boolean {
  const tokens = splitCommand(command)
  if (hasOption(tokens, ['--dangerously-skip-permissions'])) return true
  const i = tokens.findIndex((t) => t === '--permission-mode' || t.startsWith('--permission-mode='))
  if (i < 0) return false
  const value = tokens[i].includes('=') ? tokens[i].slice(tokens[i].indexOf('=') + 1) : tokens[i + 1] ?? ''
  return value === 'bypassPermissions'
}

export interface TodoLaunch {
  /** true 면 commandLine 을 셸(cmd)로 실행하고, false 면 file 과 args 를 인자 배열로 실행한다 */
  shell: boolean
  file: string
  args: string[]
  commandLine: string
  /** 확인 창과 로그에 보일 명령 */
  display: string
  warnings: string[]
}

function showArg(arg: string): string {
  return arg === '' || /[\s"]/.test(arg) ? `"${arg}"` : arg
}

/**
 * 할 일 하나를 실행할 명령을 정한다. 프롬프트는 여기 들어가지 않는다(stdin 으로 넘긴다).
 *   exe: 명령어의 첫 낱말을 PATH 에서 찾은 실행 파일 경로(못 찾았으면 '')
 * 실행 파일이 .exe 면 셸 없이 인자 배열로 띄우고, .cmd/.bat 이거나 찾지 못했으면 셸(cmd)을 거친다.
 *   contextFile: 지금 업체의 작업 환경 글 파일(Claude 탭과 같은 것). 명령어에 시스템 프롬프트 옵션이 이미 있으면 붙이지 않는다.
 */
export function planTodoLaunch(base: string, addDir: string | readonly string[], exe: string, contextFile = ''): TodoLaunch | { error: string } {
  const tokens = splitCommand(base)
  if (tokens.length === 0) return { error: '실행할 명령어가 비어 있습니다. 설정의 "Claude 실행 명령어" 또는 "할 일 명령어"를 확인해 주세요.' }
  const extra = headlessArgs(tokens)
  // 함께 열 폴더(다른 쪽 저장소, 업체 노트 폴더). 빈 값과 겹친 것은 빼고, 명령어에 --add-dir 가 이미 있으면 하나도 붙이지 않는다
  const dirs = hasOption(tokens, ['--add-dir']) ? [] : [...new Set((typeof addDir === 'string' ? [addDir] : addDir).filter((d) => d !== ''))]
  const wantsContext = contextFile !== '' && !hasOption(tokens, SYSTEM_PROMPT_OPTIONS)
  const warnings: string[] = []
  if (/\.(exe|com)$/i.test(exe)) {
    const args = [...tokens.slice(1), ...extra, ...dirs.flatMap((d) => ['--add-dir', d]), ...(wantsContext ? [CONTEXT_FILE_OPTION, contextFile] : [])]
    return { shell: false, file: exe, args, commandLine: '', display: [tokens[0], ...args].map(showArg).join(' '), warnings }
  }
  let commandLine = [base.trim(), ...extra].join(' ')
  for (const dir of dirs) {
    const quoted = quoteShellPath('cmd', dir)
    if (quoted === null) warnings.push(`폴더 경로를 명령줄에 안전하게 넣을 수 없어 --add-dir 를 붙이지 않았습니다: ${dir}`)
    else commandLine += ` --add-dir ${quoted}`
  }
  if (wantsContext) {
    const quoted = quoteShellPath('cmd', contextFile)
    if (quoted === null) warnings.push(`업체 정보 파일 경로를 명령줄에 안전하게 넣을 수 없어 ${CONTEXT_FILE_OPTION} 을 붙이지 않았습니다: ${contextFile}`)
    else commandLine += ` ${CONTEXT_FILE_OPTION} ${quoted}`
  }
  return { shell: true, file: '', args: [], commandLine, display: commandLine, warnings }
}

// ───────── 대기열 ─────────

/** 이번에 실행할 항목: 대기 상태인 것만, 목록 순서대로. ids 를 주면 그 안에서만 고른다. */
export function pickRunnable(items: readonly TodoItem[], ids: readonly string[] | null): TodoItem[] {
  const wanted = ids === null ? null : new Set(ids)
  return items.filter((t) => t.status === 'pending' && (wanted === null || wanted.has(t.id)))
}

/** 업체 순서에서 연속으로 겹치는 것을 하나로: A, A, B, A → A, B, A */
export function clientRoute(clients: readonly string[]): string[] {
  const out: string[] = []
  for (const c of clients) if (out[out.length - 1] !== c) out.push(c)
  return out
}

/** 그 순서로 실행할 때 업체 전환이 몇 번 일어나는지. active 는 지금 코드가 맞춰져 있는 업체('' 이면 없음) */
export function countSwitches(clients: readonly string[], active: string): number {
  let current = active
  let n = 0
  for (const c of clients) {
    if (c === current) continue
    n++
    current = c
  }
  return n
}

/** 항목을 toIndex 자리로 옮긴다(범위를 벗어나면 끝으로 맞춘다) */
export function reorder<T extends { id: string }>(items: readonly T[], id: string, toIndex: number): T[] {
  const from = items.findIndex((t) => t.id === id)
  if (from < 0) return [...items]
  const out = [...items]
  const [moved] = out.splice(from, 1)
  out.splice(Math.max(0, Math.min(out.length, Math.floor(toIndex))), 0, moved)
  return out
}

/** 앱이 실행 도중 꺼져 "실행 중"으로 남은 항목을 "중단됨"으로 바꾼다 */
export function recoverItems(items: readonly TodoItem[], now: number): { items: TodoItem[]; changed: boolean } {
  let changed = false
  const out = items.map((t) => {
    if (t.status !== 'running') return t
    changed = true
    return { ...t, status: 'interrupted' as const, endedAt: t.endedAt ?? now, error: t.error !== '' ? t.error : '앱이 실행 도중 종료됐습니다.' }
  })
  return { items: out, changed }
}

/** 업체별 대기 항목 수(사이드바 배지) */
export function pendingCounts(items: readonly TodoItem[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const t of items) if (t.status === 'pending') counts[t.client] = (counts[t.client] ?? 0) + 1
  return counts
}

/** 걸린 시간(ms). 아직 안 끝났으면 now 까지, 시작한 적이 없으면 null */
export function elapsedOf(item: Pick<TodoItem, 'startedAt' | 'endedAt'>, now: number): number | null {
  if (item.startedAt === null) return null
  return Math.max(0, (item.endedAt ?? now) - item.startedAt)
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
export const MAX_PROMPT_LENGTH = 100_000

export function isTodoId(id: unknown): id is string {
  return typeof id === 'string' && ID_PATTERN.test(id)
}

/** 파일이나 화면에서 온 값을 항목으로 읽는다. 쓸 수 없는 값이면 null */
export function readTodoItem(v: unknown): TodoItem | null {
  if (!isRecord(v) || !isTodoId(v.id) || typeof v.client !== 'string' || v.client === '' || typeof v.prompt !== 'string') return null
  const status = TODO_STATUSES.find((s) => s === v.status) ?? 'pending'
  return {
    id: v.id, client: v.client, prompt: v.prompt.slice(0, MAX_PROMPT_LENGTH), status,
    createdAt: num(v.createdAt) ?? 0, startedAt: num(v.startedAt), endedAt: num(v.endedAt),
    summary: str(v.summary), error: str(v.error), logPath: str(v.logPath),
    costUsd: num(v.costUsd), turns: num(v.turns), apiMs: num(v.apiMs)
  }
}

// ───────── 문구 ─────────

/** 상단 버튼의 진행 표시: "할 일 2/5 · B업체" */
export function runTitle(run: Pick<TodoRun, 'position' | 'total' | 'currentClient'>): string {
  const where = run.currentClient === '' ? '' : ` · ${run.currentClient}`
  return `할 일 ${Math.max(1, run.position)}/${run.total}${where}`
}

/** 대기열이 끝났을 때의 한 줄(윈도우 알림과 패널 머리): "할 일 5개 완료 (12분 3초)" / "B업체 할 일 실패: …" */
export function finishText(run: TodoRun): string {
  const took = formatMs(Math.max(0, (run.endedAt ?? run.startedAt) - run.startedAt))
  const extra = [run.failed > 0 ? `${run.failed}개 실패` : '', run.skipped > 0 ? `${run.skipped}개 건너뜀` : ''].filter((t) => t !== '')
  if (run.phase === 'failed') return `${run.currentClient === '' ? '' : `${run.currentClient} `}할 일 실패: ${clip(firstLine(run.message) || '알 수 없는 오류', 160)}`
  if (run.phase === 'stopped') return `할 일 중단됨: ${run.total}개 중 ${run.done}개 완료 (${took})`
  return `할 일 ${[`${run.done}개 완료`, ...extra].join(', ')} (${took})`
}

/** 실행 시작 확인 창에 보여 줄 내용 */
export interface TodoRunPreview {
  /** false 면 실행할 수 없고 reason 에 이유가 있다 */
  allowed: boolean
  reason: string
  /** 실행할 항목 수 */
  count: number
  /** 업체 순서(연속으로 겹치는 것은 하나로) */
  route: string[]
  /** 지금 코드가 맞춰져 있는 업체. 없으면 '' */
  active: string
  switches: number
  switchDb: boolean
  startServers: boolean
  /** 실제로 쓰일 명령(프롬프트 제외, --add-dir 의 폴더는 업체마다 다르다) */
  command: string
  skipsPermissions: boolean
  /** 전환으로 종료될 실행 중인 터미널 수 */
  terminals: number
  onFailure: 'stop' | 'skip'
  timeoutMin: number
  /** 실행은 되지만 알아야 할 것(미등록 업체가 섞여 있음 등) */
  warnings: string[]
}

/** 화면이 쓰는 할 일 API */
export interface TodoApi {
  todoSnapshot(): Promise<TodoSnapshot>
  todoAdd(client: string, prompt: string): Promise<TodoSnapshot>
  /** 업체나 프롬프트를 고친다. 실행 중인 항목은 고칠 수 없다. */
  todoUpdate(id: string, patch: { client?: string; prompt?: string }): Promise<TodoSnapshot>
  /** 목록에서 뺀다(휴지통 없음). 실행 중인 항목은 뺄 수 없다. */
  todoRemove(id: string): Promise<TodoSnapshot>
  /** 방금 뺀 항목을 원래 자리에 되돌린다 */
  todoRestore(item: TodoItem, index: number): Promise<TodoSnapshot>
  todoReorder(id: string, toIndex: number): Promise<TodoSnapshot>
  /** 끝난 항목(완료·실패·건너뜀·중단됨)을 다시 대기로 */
  todoRequeue(id: string): Promise<TodoSnapshot>
  /** 완료 항목을 모아 지운다 */
  todoClearDone(): Promise<TodoSnapshot>
  /** ids 가 null 이면 대기 항목 전체 */
  todoPreview(ids: string[] | null): Promise<TodoRunPreview>
  /** 대기열 실행을 시작한다. 끝나기를 기다리지 않는다. */
  todoStart(ids: string[] | null): Promise<TodoSnapshot>
  todoStop(mode: Exclude<TodoStop, 'none'>): Promise<TodoSnapshot>
  /** 그 항목의 출력(실행 중이면 지금까지의 출력, 끝났으면 로그 파일에서 읽은 것) */
  todoOutput(id: string): Promise<TodoOutLine[]>
  /** 로그 파일을 탐색기에서 보여 준다 */
  todoRevealLog(id: string): Promise<void>
  onTodoChanged(cb: (snapshot: TodoSnapshot) => void): () => void
  onTodoOutput(cb: (batch: TodoOutputBatch) => void): () => void
}
