export interface NoteSection {
  /** 저장 키·날짜 판별용 제목(앞의 기호·이모지를 뗀 것) */
  title: string
  /** 화면에 그대로 보여 줄 제목 줄(### 뒤의 글 전부) */
  heading: string
  date: string
  kind: string
  startLine: number
  bodyStartLine: number
  body: string
  total: number
  done: number
}
/** 문서를 위에서 아래로 나눈 조각. text 는 카드 밖에 그대로 그리는 글, section 은 ### 구역(카드) */
export type NoteBlock =
  | { kind: 'text'; body: string; startLine: number }
  | { kind: 'section'; section: NoteSection }
export interface ParsedNote {
  preamble: string
  preambleStartLine: number
  sections: NoteSection[]
  /** 파일에 적힌 순서 그대로의 조각 전부. 이것만 차례로 그리면 원문의 모든 줄이 한 번씩 나온다 */
  blocks: NoteBlock[]
}

export interface CheckboxLine { checked: boolean; indent: string; marker: string; rest: string }
export type TagTone = 'info' | 'err' | 'warn' | 'run' | 'neutral'

// 완료 표시는 [x] 와 [OK] 둘 다 인정한다(대소문자 무시)
const CHECKBOX = /^(\s*)([-*+])\s+\[( |x|X|[oO][kK]|)\]\s?(.*)$/
const CHECKBOX_BRACKET = /^(\s*[-*+]\s+)\[( |x|X|[oO][kK]|)\]/
const DONE_OK = /^\s*[-*+]\s+\[[oO][kK]\]/gm
const DONE_X = /^\s*[-*+]\s+\[[xX]\]/gm

export type DoneMarker = 'x' | 'OK'

/** 문서가 완료를 [OK] 로 더 많이 적으면 'OK', 아니면 'x' */
export function detectDoneMarker(md: string): DoneMarker {
  const ok = md.match(DONE_OK)?.length ?? 0
  const x = md.match(DONE_X)?.length ?? 0
  return ok > x ? 'OK' : 'x'
}
const FENCE = /^\s*(```|~~~)/

export function parseCheckboxLine(line: string): CheckboxLine | null {
  const m = CHECKBOX.exec(line)
  if (!m) return null
  return { checked: m[3].trim() !== '', indent: m[1], marker: m[2], rest: m[4] }
}

export function setCheckboxLine(line: string, checked: boolean, doneMarker: DoneMarker = 'x'): string | null {
  if (!CHECKBOX.test(line)) return null
  return line.replace(CHECKBOX_BRACKET, `$1[${checked ? doneMarker : ' '}]`)
}

function normalizeDate(title: string): string {
  const m = /(\d{4})[./-](\d{1,2})[./-](\d{1,2})/.exec(title)
  if (!m) return ''
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return ''
  return `${m[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function buildSection(lines: string[], start: number, end: number): NoteSection {
  const title = lines[start].slice(4).replace(/^[^\p{L}\p{N}[(]+/u, '').trim()
  const kindMatch = /\(([^()]*)\)\s*$/.exec(title)
  const bodyLines = lines.slice(start + 1, end)
  let total = 0
  let done = 0
  let inFence = false
  for (const line of bodyLines) {
    if (FENCE.test(line)) { inFence = !inFence; continue }
    if (inFence) continue
    const cb = parseCheckboxLine(line)
    if (!cb) continue
    total++
    if (cb.checked) done++
  }
  // 끝의 빈 줄만 뗀다. 구분선(---) 같은 내용은 그대로 둔다
  const trimmed = [...bodyLines]
  while (trimmed.length > 0 && trimmed[trimmed.length - 1].trim() === '') trimmed.pop()
  return {
    title,
    heading: lines[start].slice(4).trim(),
    date: normalizeDate(title),
    kind: kindMatch ? kindMatch[1].trim() : '',
    startLine: start,
    bodyStartLine: start + 1,
    body: trimmed.join('\n'),
    total,
    done
  }
}

/**
 * 문서를 ### 구역(카드)과 그 사이의 글로 나눈다. 순서는 파일 그대로이고 빠지는 줄이 없다.
 * 구역은 다음 제목(#, ##, ###)에서 끝난다. #### 이하는 구역 안에 남는다.
 * 구역 뒤에 오는 #·## 제목과 그 아래 글은 카드 밖의 글 조각이 된다(앞 카드에 딸려 들어가지 않는다).
 */
export function splitSections(md: string): ParsedNote {
  const lines = md.split(/\r?\n/)
  // 조각이 시작하는 줄: 맨 앞(머리말), ### 구역, 구역 뒤에 오는 #·## 제목
  const marks: { line: number; section: boolean }[] = [{ line: 0, section: false }]
  let inFence = false
  let inSection = false
  lines.forEach((line, i) => {
    if (FENCE.test(line)) { inFence = !inFence; return }
    if (inFence) return
    if (line.startsWith('### ')) {
      marks.push({ line: i, section: true })
      inSection = true
    } else if (inSection && /^#{1,2} /.test(line)) {
      marks.push({ line: i, section: false })
      inSection = false
    }
  })
  const blocks: NoteBlock[] = []
  marks.forEach((m, k) => {
    const end = k + 1 < marks.length ? marks[k + 1].line : lines.length
    if (m.section) {
      blocks.push({ kind: 'section', section: buildSection(lines, m.line, end) })
      return
    }
    const body = lines.slice(m.line, end).join('\n')
    if (body.trim() !== '') blocks.push({ kind: 'text', body, startLine: m.line })
  })
  const sections: NoteSection[] = []
  for (const b of blocks) if (b.kind === 'section') sections.push(b.section)
  const first = marks.find((m) => m.section)
  return {
    preamble: lines.slice(0, first ? first.line : lines.length).join('\n'),
    preambleStartLine: 0,
    sections,
    blocks
  }
}

/** 글 한 토막을 적힌 순서대로 글과 [태그] 로 나눈 것 */
export type TagPart = { tag: string } | { text: string }

/**
 * 글 속의 [태그] 를 제자리에서 나눈다(글의 순서와 띄어쓰기는 그대로).
 * [x]·[OK], 링크 [글](주소), 위키링크 [[글]], 참조 [글][참조], 각주 [^1] 는 태그가 아니다.
 */
export function splitTags(text: string): TagPart[] {
  const parts: TagPart[] = []
  const re = /\[([^\s[\]]{1,12})\](?!\()/g
  let last = 0
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const before = text[m.index - 1] ?? ''
    const after = text[m.index + m[0].length] ?? ''
    if (/^(x|ok)$/i.test(m[1]) || m[1].startsWith('^')) continue
    if (before === '[' || before === ']' || after === '[' || after === ']') continue
    if (m.index > last) parts.push({ text: text.slice(last, m.index) })
    parts.push({ tag: m[1] })
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}

export function extractTags(text: string): { text: string; tags: string[] } {
  const tags: string[] = []
  const stripped = text.replace(/\[([^\s[\]]{1,12})\](?!\()/g, (whole: string, inner: string) => {
    if (/^(x|ok)$/i.test(inner)) return whole
    tags.push(inner)
    return ''
  })
  return { text: tags.length === 0 ? text : stripped.replace(/\s{2,}/g, ' ').trim(), tags }
}

export function tagTone(tag: string): TagTone {
  if (tag === '미팅필요') return 'info'
  if (tag === '긴급' || tag === '오류' || tag === '버그') return 'err'
  if (tag === '확인필요' || tag === '보류' || tag === '대기') return 'warn'
  if (tag === '완료') return 'run'
  return 'neutral'
}
