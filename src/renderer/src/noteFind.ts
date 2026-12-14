/** 노트 안에서 찾기: 일치하는 범위를 계산하는 순수 함수들(화면·DOM 을 건드리지 않는다) */

/** 글 안의 범위 [start, end) */
export interface TextRange { start: number; end: number }

/** 여러 토막(텍스트 노드)에 걸친 범위. 토막 번호와 그 안의 위치로 적는다. 끝은 포함하지 않는다 */
export interface SegmentRange { startSeg: number; startOffset: number; endSeg: number; endOffset: number }

/**
 * 대소문자를 무시하려고 소문자로 바꾼다. 글자 수(위치)가 달라지면 범위가 어긋나므로,
 * 소문자로 바꿨을 때 길이가 달라지는 글자는 그대로 둔다.
 */
export function foldCase(s: string): string {
  const lower = s.toLowerCase()
  if (lower.length === s.length) return lower
  let out = ''
  for (const ch of s) {
    const l = ch.toLowerCase()
    out += l.length === ch.length ? l : ch
  }
  return out
}

/** text 에서 query 가 나오는 범위 전부(대소문자 무시, 서로 겹치지 않음, 앞에서부터). 빈 검색어는 결과 없음 */
export function findRanges(text: string, query: string): TextRange[] {
  if (query === '') return []
  const hay = foldCase(text)
  const needle = foldCase(query)
  const out: TextRange[] = []
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
    out.push({ start: at, end: at + needle.length })
  }
  return out
}

/**
 * 이어 붙인 토막들에서 query 를 찾는다. 굵은 글씨처럼 태그가 달라 토막이 나뉜 글도 이어서 찾는다.
 * 돌려주는 범위는 토막 번호와 토막 안의 위치다.
 */
export function findInSegments(segments: string[], query: string): SegmentRange[] {
  const ranges = findRanges(segments.join(''), query)
  if (ranges.length === 0) return []
  // 토막마다 이어 붙인 글에서의 시작 위치
  const starts: number[] = []
  let total = 0
  for (const s of segments) {
    starts.push(total)
    total += s.length
  }
  const out: SegmentRange[] = []
  let seg = 0
  for (const r of ranges) {
    // 시작: 그 위치의 글자를 담은 토막(빈 토막은 건너뛴다)
    while (seg + 1 < segments.length && starts[seg + 1] <= r.start) seg++
    // 끝: 마지막 글자를 담은 토막
    let endSeg = seg
    while (endSeg + 1 < segments.length && starts[endSeg + 1] < r.end) endSeg++
    out.push({ startSeg: seg, startOffset: r.start - starts[seg], endSeg, endOffset: r.end - starts[endSeg] })
  }
  return out
}

/** 이전·다음으로 옮긴 번호(끝에서 처음으로 돌아간다). 결과가 없으면 -1 */
export function stepIndex(current: number, total: number, dir: 1 | -1): number {
  if (total <= 0) return -1
  if (current < 0 || current >= total) return dir === 1 ? 0 : total - 1
  return (current + dir + total) % total
}

/** 위치 pos 이후(같은 위치 포함)에서 시작하는 첫 범위의 번호. 없으면 처음으로 돌아가 0, 결과가 없으면 -1 */
export function firstIndexFrom(ranges: TextRange[], pos: number): number {
  if (ranges.length === 0) return -1
  const i = ranges.findIndex((r) => r.start >= pos)
  return i < 0 ? 0 : i
}

/** "n / 전체" 표시. 검색어가 없으면 빈 글 */
export function countLabel(current: number, total: number, query: string): string {
  if (query === '') return ''
  return total === 0 ? '결과 없음' : `${current + 1} / ${total}`
}
