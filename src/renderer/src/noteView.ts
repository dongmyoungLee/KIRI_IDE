import { parseCheckboxLine, type NoteBlock, type NoteSection } from '@shared/noteParse'

/** 화면에 그릴 조각: 카드 밖의 글 또는 ### 구역(카드) */
export type ViewBlock =
  | { kind: 'text'; key: string; body: string; startLine: number }
  | { kind: 'section'; key: string; section: NoteSection }

const FENCE = /^\s*(```|~~~)/

/** `.md` 를 뗀 파일 이름 */
export function fileStem(name: string): string {
  return name.replace(/\.md$/i, '')
}

/** 노트 탭에 보여 줄 파일인지. 앱의 설정 파일(*_개발환경.md)은 아니다 */
export function isNoteFile(name: string): boolean {
  return !name.endsWith('_개발환경.md')
}

/** 처음 보여 줄 파일. 이전에 보던 파일이 있으면 그것, 없으면 수정및피드백, 그것도 없으면 첫 파일 */
export function pickDefaultFile(notes: string[], preferred = ''): string {
  if (preferred !== '' && notes.includes(preferred)) return preferred
  return notes.find((n) => n.includes('수정및피드백')) ?? notes[0] ?? ''
}

/**
 * 화면에 그릴 조각 목록. 순서는 파일에 적힌 그대로다(날짜순으로 다시 늘어놓지 않는다).
 * 구역의 key 는 제목(같은 제목이 또 나오면 순번을 붙임) 기준이라 줄 번호가 바뀌어도 접힘 기억이 유지된다.
 */
export function viewBlocks(blocks: NoteBlock[]): ViewBlock[] {
  const seen = new Map<string, number>()
  return blocks.map((b): ViewBlock => {
    if (b.kind === 'text') return { kind: 'text', key: `text:${b.startLine}`, body: b.body, startLine: b.startLine }
    const n = seen.get(b.section.title) ?? 0
    seen.set(b.section.title, n + 1)
    return { kind: 'section', key: n === 0 ? b.section.title : `${b.section.title}#${n}`, section: b.section }
  })
}

/** 접힘 기억을 담는 localStorage 키. 예전 키(si-ide:folds:…)의 값은 "앞의 3개만 펼침" 시절 것이라 읽지 않는다 */
export function foldStorageKey(client: string, file: string): string {
  return `kiri-ide:note-folds:v2:${client}:${file}`
}

/** 저장된 접힘 기억을 읽는다. 깨진 값이나 예상 밖의 모양은 버린다 */
export function parseFolds(raw: string | null): Record<string, boolean> {
  if (raw === null || raw === '') return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const out: Record<string, boolean> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'boolean') out[k] = v
    }
    return out
  } catch (e: unknown) {
    console.error(e)
    return {}
  }
}

/** 모든 구역을 한꺼번에 접거나 펼친 접힘 기억 */
export function foldAll(keys: string[], open: boolean): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const k of keys) out[k] = open
  return out
}

/** 문서 전체에서 체크 안 된 체크박스 수(코드 블록 안은 제외) */
export function countOpenCheckboxes(md: string): number {
  let inFence = false
  let n = 0
  for (const line of md.split(/\r?\n/)) {
    if (FENCE.test(line)) { inFence = !inFence; continue }
    if (inFence) continue
    const cb = parseCheckboxLine(line)
    if (cb && !cb.checked) n++
  }
  return n
}

/** 첫 줄이 `# 제목` 이면 제목으로 뽑고 그 줄은 비운다(줄 수는 그대로). 아니면 fallback 을 제목으로 쓴다. */
export function extractTitle(md: string, fallback: string): { title: string; text: string } {
  const lines = md.split('\n')
  const first = lines.findIndex((l) => l.trim() !== '')
  if (first < 0 || !/^#\s+\S/.test(lines[first])) return { title: fallback, text: md }
  const title = lines[first].replace(/^#\s+/, '').trim()
  lines[first] = ''
  return { title, text: lines.join('\n') }
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function relativeTime(ms: number, now: number): string {
  const diff = now - ms
  if (diff < 60_000) return '방금 전'
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) return `${minutes}분 전`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}시간 전`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}일 전`
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 카드가 펼쳐져 있는가. 기본은 모두 펼침이고, 사용자가 직접 접은 것(overrides)만 접힌다 */
export function isCardOpen(key: string, overrides: Record<string, boolean>): boolean {
  return Object.hasOwn(overrides, key) ? overrides[key] : true
}

/** textarea 는 줄바꿈을 \n 으로 바꿔 돌려주므로 비교·표시용으로 원문도 같은 형태로 맞춘다 */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

/** 원문이 CRLF 파일이었으면 편집한 글도 CRLF 로 되돌려 저장해 파일 전체의 줄바꿈이 바뀌지 않게 한다 */
export function restoreNewlines(edited: string, original: string): string {
  return original.includes('\r\n') ? edited.replace(/\r?\n/g, '\r\n') : edited
}
