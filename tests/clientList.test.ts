import { describe, it, expect } from 'vitest'
import type { ClientProfile, ClientSummary } from '../src/shared/client'
import { buildSections, filterClients, findByFolderName, flattenSections, importCandidates, isListed, moveActive, paletteResults, splitClients, splitMatch } from '../src/renderer/src/clientList'

const SVC = { path: 'C:\\w', branch: 'dev', command: 'npm run dev', cwd: '.', url: '' }

function profile(favorite: boolean): ClientProfile {
  return { frontend: SVC, backend: null, favorite }
}

function reg(name: string, lastViewed = 0, favorite = false): ClientSummary {
  return { name, status: 'registered', profile: profile(favorite), error: '', notes: [], lastViewed }
}
function unreg(name: string): ClientSummary {
  return { name, status: 'unregistered', profile: null, error: '', notes: [], lastViewed: 0 }
}
function invalid(name: string): ClientSummary {
  return { name, status: 'invalid', profile: null, error: '머리말 오류', notes: [], lastViewed: 0 }
}

const LIST: ClientSummary[] = [
  reg('다업체', 100),
  reg('가업체', 300),
  reg('나업체', 200, true),
  reg('마업체', 0, true),
  invalid('바업체'),
  unreg('라업체')
]

describe('buildSections', () => {
  it('즐겨찾기, 최근 작업, 설정 오류 순으로 나누고 즐겨찾기는 최근 작업에 중복되지 않는다', () => {
    const s = buildSections(LIST, '')
    expect(s.map((x) => x.key)).toEqual(['favorite', 'recent', 'invalid'])
    expect(s[0].items.map((c) => c.name)).toEqual(['나업체', '마업체'])
    expect(s[1].items.map((c) => c.name)).toEqual(['가업체', '다업체'])
    expect(s[2].items.map((c) => c.name)).toEqual(['바업체'])
  })

  it('등록하지 않은 폴더는 어느 구역에도 나오지 않는다(검색해도)', () => {
    expect(flattenSections(buildSections(LIST, '')).map((c) => c.name)).not.toContain('라업체')
    expect(buildSections(LIST, '라업체')).toEqual([])
    expect(buildSections([unreg('가'), unreg('나')], '')).toEqual([])
  })

  it('순서는 이름순으로 고정한다(최근에 본 업체가 위로 올라오지 않는다)', () => {
    const s = buildSections([reg('나', 0), reg('가', 0), reg('다', 5)], '')
    expect(s[0].items.map((c) => c.name)).toEqual(['가', '나', '다'])
  })

  it('현재 업체만 그 구역의 맨 위에 둔다', () => {
    const s = buildSections([reg('나', 0), reg('가', 9), reg('다', 5)], '', '다')
    expect(s[0].items.map((c) => c.name)).toEqual(['다', '가', '나'])
    const f = buildSections(LIST, '', '마업체')
    expect(f[0].items.map((c) => c.name)).toEqual(['마업체', '나업체'])
    expect(f[1].items.map((c) => c.name)).toEqual(['가업체', '다업체'])
  })

  it('빈 구역은 숨긴다', () => {
    const s = buildSections([reg('가업체', 1)], '')
    expect(s.map((x) => x.key)).toEqual(['recent'])
    expect(buildSections([], '')).toEqual([])
  })

  it('검색어는 모든 구역에서 부분 일치만 남긴다', () => {
    const s = buildSections([reg('Alpha', 1, true), reg('alphabet', 2), reg('Beta', 3), unreg('ALPS')], 'alp')
    expect(flattenSections(s).map((c) => c.name)).toEqual(['Alpha', 'alphabet'])
    expect(buildSections(LIST, '없는이름')).toEqual([])
  })
})

describe('isListed / splitClients', () => {
  it('개발환경.md 가 있는 업체(설정 오류 포함)만 목록에 올린다', () => {
    expect(isListed(reg('가'))).toBe(true)
    expect(isListed(invalid('나'))).toBe(true)
    expect(isListed(unreg('다'))).toBe(false)
  })

  it('등록된 업체와 가져오기 후보로 빠짐없이 나누고 순서를 지킨다', () => {
    const { listed, candidates } = splitClients(LIST)
    expect(listed.map((c) => c.name)).toEqual(['다업체', '가업체', '나업체', '마업체', '바업체'])
    expect(candidates.map((c) => c.name)).toEqual(['라업체'])
    expect(listed.length + candidates.length).toBe(LIST.length)
    expect(splitClients([])).toEqual({ listed: [], candidates: [] })
  })

  it('등록 해제하면 후보로, 등록하면 목록으로 옮겨 간다', () => {
    const before = splitClients([reg('가'), unreg('나')])
    expect(before.candidates.map((c) => c.name)).toEqual(['나'])
    const after = splitClients([unreg('가'), reg('나')])
    expect(after.listed.map((c) => c.name)).toEqual(['나'])
    expect(after.candidates.map((c) => c.name)).toEqual(['가'])
  })
})

describe('importCandidates', () => {
  const ALL = [unreg('다폴더'), reg('가업체', 9), unreg('가폴더'), invalid('나오류'), unreg('Beta'), unreg('alpha')]

  it('등록하지 않은 폴더만 이름순(localeCompare ko)으로 돌려준다', () => {
    const names = importCandidates(ALL, '').map((c) => c.name)
    expect([...names].sort()).toEqual(['Beta', 'alpha', '가폴더', '다폴더'])
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'ko')))
    expect(names.indexOf('가폴더')).toBeLessThan(names.indexOf('다폴더'))
    expect(names.indexOf('alpha')).toBeLessThan(names.indexOf('Beta'))
  })

  it('검색어는 이름 부분 일치(대소문자·앞뒤 공백 무시)로 좁힌다', () => {
    expect(importCandidates(ALL, '폴더').map((c) => c.name)).toEqual(['가폴더', '다폴더'])
    expect(importCandidates(ALL, ' ALP ').map((c) => c.name)).toEqual(['alpha'])
    expect(importCandidates(ALL, '가업체')).toEqual([])
    expect(importCandidates(ALL, '없는이름')).toEqual([])
  })

  it('후보가 없으면 빈 배열이고 넘겨받은 배열을 바꾸지 않는다', () => {
    expect(importCandidates([reg('가'), invalid('나')], '')).toEqual([])
    const input = [unreg('나'), unreg('가')]
    importCandidates(input, '')
    expect(input.map((c) => c.name)).toEqual(['나', '가'])
  })
})

describe('findByFolderName', () => {
  it('앞뒤 공백과 대소문자를 무시하고 같은 이름을 찾는다', () => {
    const list = [unreg('Alpha'), unreg('가폴더')]
    expect(findByFolderName(list, ' alpha ')?.name).toBe('Alpha')
    expect(findByFolderName(list, '가폴더')?.name).toBe('가폴더')
    expect(findByFolderName(list, '가')).toBeNull()
    expect(findByFolderName(list, '  ')).toBeNull()
  })
})

describe('filterClients', () => {
  it('공백만 있는 검색어는 전체를 돌려준다', () => {
    expect(filterClients(LIST, '  ')).toHaveLength(LIST.length)
  })
})

describe('paletteResults', () => {
  it('입력이 비면 최근 작업 5개만(본 적 없는 업체 제외)', () => {
    const many = [1, 2, 3, 4, 5, 6, 7].map((n) => reg(`업체${n}`, n * 10))
    many.push(unreg('안본업체'))
    const r = paletteResults(many, '')
    expect(r.map((c) => c.name)).toEqual(['업체7', '업체6', '업체5', '업체4', '업체3'])
  })

  it('입력하면 이름 부분 일치이고 앞부분 일치가 먼저 나온다', () => {
    const r = paletteResults([reg('xxABxx', 900), reg('ABzz', 1), invalid('abc')], 'ab')
    expect(r.map((c) => c.name)).toEqual(['ABzz', 'abc', 'xxABxx'])
  })

  it('등록하지 않은 폴더는 검색어와 일치해도 나오지 않는다', () => {
    expect(paletteResults([reg('AB상사', 1), unreg('AB물산')], 'ab').map((c) => c.name)).toEqual(['AB상사'])
    expect(paletteResults([unreg('AB물산')], 'ab')).toEqual([])
    expect(paletteResults([{ ...unreg('본적있음'), lastViewed: 50 }], '')).toEqual([])
  })

  it('일치하는 것이 없으면 빈 배열', () => {
    expect(paletteResults(LIST, 'zzz')).toEqual([])
  })
})

describe('splitMatch', () => {
  it('일치 부분만 hit 으로 나눈다(대소문자 무시)', () => {
    expect(splitMatch('가나Ab다', 'ab')).toEqual([
      { text: '가나', hit: false },
      { text: 'Ab', hit: true },
      { text: '다', hit: false }
    ])
  })
  it('검색어가 비거나 일치가 없으면 통째로 hit 아님', () => {
    expect(splitMatch('가업체', '')).toEqual([{ text: '가업체', hit: false }])
    expect(splitMatch('가업체', 'x')).toEqual([{ text: '가업체', hit: false }])
  })
})

describe('moveActive', () => {
  it('양 끝에서 멈추고 결과가 없으면 0', () => {
    expect(moveActive(0, 1, 3)).toBe(1)
    expect(moveActive(2, 1, 3)).toBe(2)
    expect(moveActive(0, -1, 3)).toBe(0)
    expect(moveActive(5, 1, 0)).toBe(0)
  })
})
