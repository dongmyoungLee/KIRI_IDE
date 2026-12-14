import type { LogLevel } from './server'

const ESC = String.fromCharCode(27)
const BEL = String.fromCharCode(7)
// OSC: ESC ] ... (BEL 또는 ESC \) / CSI: ESC [ 매개변수 최종바이트 / 그 외 두 글자 코드
const ANSI = new RegExp(
  `${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|${ESC}\\[[0-?]*[ -/]*[@-~]|${ESC}[@-Z\\\\^_]|\\u009b[0-?]*[ -/]*[@-~]`,
  'g'
)
// 탭(9)을 뺀 제어 문자
const CONTROL = new RegExp('[\\u0000-\\u0008\\u000b-\\u001f\\u007f]', 'g')

/** ANSI 색·커서 코드와 제어 문자를 지운다 */
export function stripAnsi(text: string): string {
  return text.replace(ANSI, '').replace(CONTROL, '')
}

export const MAX_LINE_LENGTH = 4000

/** 조각으로 들어오는 출력을 줄 단위로 나눈다. CR 로 덮어쓴 진행 표시는 마지막 내용만 남긴다. */
export class LineSplitter {
  private rest = ''
  constructor(private readonly maxLength = MAX_LINE_LENGTH) {}

  push(chunk: string): string[] {
    const out: string[] = []
    const parts = (this.rest + chunk).split('\n')
    this.rest = parts.pop() ?? ''
    for (const part of parts) this.emit(part, out)
    // 줄바꿈 없이 계속 쌓이는 출력이 메모리를 차지하지 않게 잘라 내보낸다
    while (this.rest.length > this.maxLength && !this.rest.includes('\r')) {
      out.push(this.rest.slice(0, this.maxLength))
      this.rest = this.rest.slice(this.maxLength)
    }
    if (this.rest.length > this.maxLength * 4) this.rest = this.rest.slice(this.rest.lastIndexOf('\r'))
    return out
  }

  flush(): string[] {
    const out: string[] = []
    if (this.rest !== '') this.emit(this.rest, out)
    this.rest = ''
    return out
  }

  private emit(raw: string, out: string[]): void {
    const noCr = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    let line = noCr.slice(noCr.lastIndexOf('\r') + 1)
    while (line.length > this.maxLength) {
      out.push(line.slice(0, this.maxLength))
      line = line.slice(this.maxLength)
    }
    out.push(line)
  }
}

const ERROR_PATTERNS: RegExp[] = [
  /\b(?:ERR|ERROR|FATAL)\b/,
  /\bERR!/,
  /\berror:/i,
  /\b[A-Z][A-Za-z]*Error\b/,
  /Unhandled/,
  /\bE(?:ADDRINUSE|CONNREFUSED|ACCES)\b/,
  /\bapp crashed\b/
]
const WARN_PATTERNS: RegExp[] = [/\b(?:WARN|WARNING)\b/, /\bwarning\b/i, /\bnpm warn\b/i, /deprecat(?:ed|ion)/i]

/** 줄 내용으로 수준을 추정한다. stdout/stderr 구분은 쓰지 않는다(정상 출력을 stderr 로 쓰는 도구가 많다). */
export function guessLevel(line: string): LogLevel {
  // DeprecationWarning 처럼 "Error" 가 아닌 경고 이름이 오류 규칙에 걸리지 않게 경고를 먼저 본다
  const warn = WARN_PATTERNS.some((p) => p.test(line))
  if (ERROR_PATTERNS.some((p) => p.test(line)) && !(warn && /Warning\b/.test(line) && !/\b(?:ERR|ERROR|FATAL)\b|\berror:/i.test(line))) return 'error'
  return warn ? 'warn' : 'info'
}

/** 최근 N개만 보관하는 고정 크기 버퍼 */
export class RingBuffer<T> {
  private items: T[] = []
  private head = 0
  constructor(private readonly capacity: number) {}

  get size(): number {
    return this.items.length
  }

  push(item: T): void {
    if (this.items.length < this.capacity) {
      this.items.push(item)
      return
    }
    this.items[this.head] = item
    this.head = (this.head + 1) % this.capacity
  }

  toArray(): T[] {
    return [...this.items.slice(this.head), ...this.items.slice(0, this.head)]
  }

  clear(): void {
    this.items = []
    this.head = 0
  }
}

/** 접속 주소에서 포트를 꺼낸다. 포트가 없으면 http 80 / https 443. 읽을 수 없으면 null */
export function portFromUrl(url: string): number | null {
  const text = url.trim()
  if (text === '') return null
  try {
    const parsed = new URL(text)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (parsed.hostname === '') return null
    if (parsed.port !== '') return Number(parsed.port)
    return parsed.protocol === 'https:' ? 443 : 80
  } catch {
    return null
  }
}

const two = (n: number): string => String(n).padStart(2, '0')

export function formatClock(ms: number): string {
  const d = new Date(ms)
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

/** 로그의 시작·종료 구분 줄 */
export function markerText(label: string, at: number, detail = ''): string {
  return `── ${label} ${formatClock(at)}${detail === '' ? '' : ` · ${detail}`} ──`
}

export interface RangeInput { scrollTop: number; viewport: number; rowHeight: number; total: number; overscan: number }

/** 가상 스크롤: 화면에 보이는 줄 범위 [start, end). 위아래로 overscan 줄만큼 여유를 둔다. */
export function visibleRange(i: RangeInput): { start: number; end: number } {
  if (i.total <= 0) return { start: 0, end: 0 }
  const rows = Math.ceil(i.viewport / i.rowHeight)
  const first = Math.min(Math.max(0, Math.floor(i.scrollTop / i.rowHeight)), Math.max(0, i.total - rows))
  return { start: Math.max(0, first - i.overscan), end: Math.min(i.total, first + rows + i.overscan) }
}
