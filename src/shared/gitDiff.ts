/** unified diff 를 화면에 그릴 줄 목록으로 바꾼다 */

/** ctx 그대로 / add 추가 / del 삭제 / hunk "@@ … @@" 구간 머리 / meta 파일 머리·"줄 끝 줄바꿈 없음" 같은 안내 */
export type DiffLineKind = 'ctx' | 'add' | 'del' | 'hunk' | 'meta'

export interface DiffLine {
  kind: DiffLineKind
  text: string
  /** 바뀌기 전 파일의 줄 번호. 해당 없으면 null */
  oldNo: number | null
  /** 바뀐 뒤 파일의 줄 번호. 해당 없으면 null */
  newNo: number | null
}

export interface FileDiff {
  binary: boolean
  lines: DiffLine[]
  added: number
  deleted: number
  /** 너무 커서 뒤를 잘랐으면 true */
  truncated: boolean
}

export const DIFF_MAX_LINES = 3000
export const DIFF_MAX_LINE_LENGTH = 1000
export const DIFF_MAX_BYTES = 2 * 1024 * 1024

export interface DiffLimits { maxLines?: number; maxLineLength?: number }

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + ' …' : text
}

/**
 * `git diff` 한 파일(이름 변경이 풀려 두 파일로 나오는 경우 포함)의 출력을 읽는다.
 * inputTruncated 는 출력을 다 받지 못하고 끊었을 때 true 로 준다(마지막 줄은 잘렸을 수 있어 버린다).
 */
export function parseDiff(text: string, inputTruncated = false, limits: DiffLimits = {}): FileDiff {
  const maxLines = limits.maxLines ?? DIFF_MAX_LINES
  const maxLen = limits.maxLineLength ?? DIFF_MAX_LINE_LENGTH
  const out: FileDiff = { binary: false, lines: [], added: 0, deleted: 0, truncated: inputTruncated }
  const raw = text.split('\n')
  if (raw.length > 0 && (inputTruncated || raw[raw.length - 1] === '')) raw.pop()

  let oldNo = 0
  let newNo = 0
  let oldLeft = 0
  let newLeft = 0
  let files = 0
  for (const rawLine of raw) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    const inHunk = oldLeft > 0 || newLeft > 0
    if (!inHunk) {
      if (line.startsWith('diff --git ')) {
        files++
        // 두 번째 파일부터는 어디서 갈리는지 보여 준다
        if (files > 1) out.lines.push({ kind: 'meta', text: clip(line.slice('diff --git '.length), maxLen), oldNo: null, newNo: null })
        continue
      }
      if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
        out.binary = true
        continue
      }
      const m = HUNK.exec(line)
      if (m) {
        oldNo = Number(m[1])
        newNo = Number(m[3])
        oldLeft = m[2] === undefined ? 1 : Number(m[2])
        newLeft = m[4] === undefined ? 1 : Number(m[4])
        if (out.lines.length >= maxLines) { out.truncated = true; break }
        out.lines.push({ kind: 'hunk', text: clip(line, maxLen), oldNo: null, newNo: null })
        continue
      }
      if (line.startsWith('\\')) {
        out.lines.push({ kind: 'meta', text: '줄 끝에 줄바꿈 없음', oldNo: null, newNo: null })
      }
      // 그 밖의 머리말(index, ---, +++, rename from 등)은 건너뛴다
      continue
    }
    if (out.lines.length >= maxLines) { out.truncated = true; break }
    const mark = line[0]
    const body = clip(line.slice(1), maxLen)
    if (mark === '+') {
      out.lines.push({ kind: 'add', text: body, oldNo: null, newNo: newNo++ })
      out.added++
      newLeft--
    } else if (mark === '-') {
      out.lines.push({ kind: 'del', text: body, oldNo: oldNo++, newNo: null })
      out.deleted++
      oldLeft--
    } else if (mark === '\\') {
      out.lines.push({ kind: 'meta', text: '줄 끝에 줄바꿈 없음', oldNo: null, newNo: null })
    } else {
      // 빈 문맥 줄은 앞의 공백이 떨어져 나간 채로 올 수 있다
      out.lines.push({ kind: 'ctx', text: body, oldNo: oldNo++, newNo: newNo++ })
      oldLeft--
      newLeft--
    }
  }
  return out
}

/** 바이너리로 볼 내용인지(NUL 문자가 있으면 바이너리) */
export function looksBinary(text: string): boolean {
  return text.includes('\u0000')
}

/** 줄 수(마지막 줄바꿈 뒤의 빈 줄은 세지 않는다) */
export function countLines(text: string): number {
  if (text === '') return 0
  const n = text.split('\n').length
  return text.endsWith('\n') ? n - 1 : n
}

/** 추적 안 되는 새 파일: 전체를 추가된 줄로 보여 준다 */
export function addedFileDiff(text: string, inputTruncated = false, limits: DiffLimits = {}): FileDiff {
  const maxLines = limits.maxLines ?? DIFF_MAX_LINES
  const maxLen = limits.maxLineLength ?? DIFF_MAX_LINE_LENGTH
  if (looksBinary(text)) return { binary: true, lines: [], added: 0, deleted: 0, truncated: false }
  const raw = text.split('\n')
  if (raw.length > 0 && (inputTruncated || raw[raw.length - 1] === '')) raw.pop()
  const out: FileDiff = { binary: false, lines: [], added: raw.length, deleted: 0, truncated: inputTruncated || raw.length > maxLines }
  if (raw.length > 0) out.lines.push({ kind: 'hunk', text: `@@ -0,0 +1,${raw.length} @@`, oldNo: null, newNo: null })
  raw.slice(0, maxLines).forEach((l, i) => {
    out.lines.push({ kind: 'add', text: clip(l.endsWith('\r') ? l.slice(0, -1) : l, maxLen), oldNo: null, newNo: i + 1 })
  })
  return out
}
