import type { ClientSummary } from '@shared/client'

export type SectionKey = 'favorite' | 'recent' | 'invalid'
export interface ClientSection { key: SectionKey; title: string; items: ClientSummary[] }

const byName = (a: ClientSummary, b: ClientSummary): number => a.name.localeCompare(b.name, 'ko')
const byRecent = (a: ClientSummary, b: ClientSummary): number => b.lastViewed - a.lastViewed || byName(a, b)

/** 목록에 올리는 업체: 개발환경.md 가 있는 업체(머리말이 깨진 "설정 오류" 포함). 폴더만 있는 것은 올리지 않는다. */
export function isListed(c: ClientSummary): boolean {
  return c.status !== 'unregistered'
}

export interface ClientSplit {
  /** 등록된 업체(설정 오류 포함): 사이드바·팔레트·할 일·전환 대상 */
  listed: ClientSummary[]
  /** 옵시디언에 폴더만 있고 아직 등록하지 않은 것: "업체 추가" 창의 "옵시디언 폴더 가져오기" 후보 */
  candidates: ClientSummary[]
}

/** 옵시디언 업체 폴더 전체를 등록된 업체와 가져오기 후보로 나눈다. 순서는 그대로 둔다. */
export function splitClients(all: ClientSummary[]): ClientSplit {
  return { listed: all.filter(isListed), candidates: all.filter((c) => !isListed(c)) }
}

/** 가져오기 후보: 등록하지 않은 폴더만, 이름 부분 일치(대소문자 무시)로 좁히고 이름순으로 돌려준다. */
export function importCandidates(all: ClientSummary[], query: string): ClientSummary[] {
  return filterClients(all.filter((c) => !isListed(c)), query).sort(byName)
}

/** 같은 이름의 폴더 찾기(앞뒤 공백과 대소문자 무시: Windows 폴더 이름 기준). 없으면 null */
export function findByFolderName(all: ClientSummary[], name: string): ClientSummary | null {
  const n = name.trim().toLowerCase()
  if (n === '') return null
  return all.find((c) => c.name.toLowerCase() === n) ?? null
}

/** 이름 부분 일치(대소문자 무시). 검색어가 비면 전체를 돌려준다. */
export function filterClients(list: ClientSummary[], query: string): ClientSummary[] {
  const q = query.trim().toLowerCase()
  if (q === '') return list
  return list.filter((c) => c.name.toLowerCase().includes(q))
}

/**
 * 사이드바 구역 나누기. 등록된 업체만 보여 준다(미등록 폴더는 넘어와도 뺀다). 빈 구역은 만들지 않는다.
 * 순서는 이름순으로 고정한다(눌러 본 업체가 위로 올라오지 않는다). 현재 업체(active)만 그 구역의 맨 위에 둔다.
 */
export function buildSections(list: ClientSummary[], query: string, active = ''): ClientSection[] {
  const order = (a: ClientSummary, b: ClientSummary): number => Number(b.name === active) - Number(a.name === active) || byName(a, b)
  const shown = filterClients(list.filter(isListed), query)
  const isFavorite = (c: ClientSummary): boolean => c.status === 'registered' && c.profile?.favorite === true
  const favorites = shown.filter(isFavorite).sort(order)
  const recents = shown.filter((c) => c.status === 'registered' && !isFavorite(c)).sort(order)
  const broken = shown.filter((c) => c.status === 'invalid').sort(byName)
  const sections: ClientSection[] = [
    { key: 'favorite', title: '즐겨찾기', items: favorites },
    { key: 'recent', title: '업체', items: recents },
    { key: 'invalid', title: '설정 오류', items: broken }
  ]
  return sections.filter((s) => s.items.length > 0)
}

export function flattenSections(sections: ClientSection[]): ClientSummary[] {
  return sections.flatMap((s) => s.items)
}

export const PALETTE_RECENT_LIMIT = 5

/** 팔레트 결과(등록된 업체만). 입력이 비면 최근 작업 5개, 아니면 이름 부분 일치(앞부분 일치 우선). */
export function paletteResults(list: ClientSummary[], query: string): ClientSummary[] {
  const q = query.trim().toLowerCase()
  const listed = list.filter(isListed)
  if (q === '') {
    return listed.filter((c) => c.lastViewed > 0).sort(byRecent).slice(0, PALETTE_RECENT_LIMIT)
  }
  const hits = listed.filter((c) => c.name.toLowerCase().includes(q))
  const rank = (c: ClientSummary): number => (c.name.toLowerCase().startsWith(q) ? 0 : 1)
  return hits.sort((a, b) => rank(a) - rank(b) || byRecent(a, b))
}

export interface NamePart { text: string; hit: boolean }

/** 이름을 검색어와 일치하는 부분/아닌 부분으로 나눈다(일치 부분만 굵게 표시하기 위해). */
export function splitMatch(name: string, query: string): NamePart[] {
  const q = query.trim().toLowerCase()
  const lower = name.toLowerCase()
  if (q === '' || lower.length !== name.length) return [{ text: name, hit: false }]
  const parts: NamePart[] = []
  let from = 0
  for (;;) {
    const at = lower.indexOf(q, from)
    if (at < 0) break
    if (at > from) parts.push({ text: name.slice(from, at), hit: false })
    parts.push({ text: name.slice(at, at + q.length), hit: true })
    from = at + q.length
  }
  if (from < name.length) parts.push({ text: name.slice(from), hit: false })
  return parts.length > 0 ? parts : [{ text: name, hit: false }]
}

/** 팔레트에서 ↑↓ 로 이동한 위치. 양 끝에서는 멈춘다. 결과가 없으면 0. */
export function moveActive(current: number, delta: number, length: number): number {
  if (length <= 0) return 0
  return Math.min(length - 1, Math.max(0, current + delta))
}
