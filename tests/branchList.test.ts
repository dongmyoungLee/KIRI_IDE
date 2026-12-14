import { describe, it, expect } from 'vitest'
import { filterBranches, isUnknownBranch, parseBranchRefs, shownBranches, type BranchOption } from '../src/shared/branchList'

const line = (ref: string, at: number, head = ' '): string => `${ref}\t${at}\t${head}`

describe('parseBranchRefs', () => {
  it('현재 브랜치 → 로컬 → 원격에만 있는 것 순이고 각 묶음은 최근 커밋순', () => {
    const out = [
      line('refs/heads/main', 100),
      line('refs/heads/a-dev', 300),
      line('refs/heads/b-dev', 200, '*'),
      line('refs/heads/old', 50),
      line('refs/remotes/origin/HEAD', 100),
      line('refs/remotes/origin/main', 100),
      line('refs/remotes/origin/c-dev', 400),
      line('refs/remotes/origin/feature/x', 500),
      ''
    ].join('\n')
    const list = parseBranchRefs(out)
    expect(list.map((b) => b.name)).toEqual(['b-dev', 'a-dev', 'main', 'old', 'feature/x', 'c-dev'])
    expect(list[0]).toEqual({ name: 'b-dev', current: true, local: true, remote: false, committedAt: 200 })
    expect(list.find((b) => b.name === 'main')).toEqual({ name: 'main', current: false, local: true, remote: true, committedAt: 100 })
    expect(list.find((b) => b.name === 'c-dev')).toEqual({ name: 'c-dev', current: false, local: false, remote: true, committedAt: 400 })
  })

  it('origin/x 는 x 로 합쳐 한 번만 나오고 원격의 HEAD 는 뺀다', () => {
    const out = [
      line('refs/remotes/origin/HEAD', 9),
      line('refs/remotes/origin', 9),
      line('refs/remotes/origin/main', 9),
      line('refs/heads/main', 5, '*')
    ].join('\r\n')
    expect(parseBranchRefs(out)).toEqual([{ name: 'main', current: true, local: true, remote: true, committedAt: 5 }])
  })

  it('로컬이 있으면 시각은 로컬 것을, 원격에만 있으면 여러 원격 중 가장 최근 것을 쓴다', () => {
    const out = [
      line('refs/remotes/origin/main', 900),
      line('refs/heads/main', 100),
      line('refs/remotes/origin/x', 10),
      line('refs/remotes/upstream/x', 30)
    ].join('\n')
    const list = parseBranchRefs(out)
    expect(list.find((b) => b.name === 'main')?.committedAt).toBe(100)
    expect(list.filter((b) => b.name === 'x')).toEqual([{ name: 'x', current: false, local: false, remote: true, committedAt: 30 }])
  })

  it('커밋 시각이 같으면 이름순이고 시각을 읽지 못하면 0', () => {
    const out = ['refs/heads/b\t7\t ', 'refs/heads/a\t7\t ', 'refs/heads/c\t\t ', 'refs/heads/d'].join('\n')
    const list = parseBranchRefs(out)
    expect(list.map((b) => b.name)).toEqual(['a', 'b', 'c', 'd'])
    expect(list[2].committedAt).toBe(0)
    expect(list[3]).toEqual({ name: 'd', current: false, local: true, remote: false, committedAt: 0 })
  })

  it('분리된 HEAD 면 현재 브랜치가 없고, 빈 출력이나 다른 참조는 빈 목록', () => {
    expect(parseBranchRefs(line('refs/heads/main', 1)).some((b) => b.current)).toBe(false)
    expect(parseBranchRefs('')).toEqual([])
    expect(parseBranchRefs(line('refs/tags/v1', 1) + '\n' + line('refs/stash', 2))).toEqual([])
  })
})

const opt = (name: string, over: Partial<BranchOption> = {}): BranchOption => ({ name, current: false, local: true, remote: false, committedAt: 0, ...over })
const LIST = [opt('main', { current: true }), opt('A-dev'), opt('feature/login'), opt('b-dev', { local: false, remote: true })]

describe('filterBranches', () => {
  it('부분 일치(대소문자·앞뒤 공백 무시)로 좁히고 순서를 지킨다', () => {
    expect(filterBranches(LIST, ' DEV ').map((b) => b.name)).toEqual(['A-dev', 'b-dev'])
    expect(filterBranches(LIST, 'login').map((b) => b.name)).toEqual(['feature/login'])
    expect(filterBranches(LIST, 'zzz')).toEqual([])
  })
  it('검색어가 비면 전체', () => {
    expect(filterBranches(LIST, '  ')).toEqual(LIST)
  })
})

describe('shownBranches', () => {
  it('목록에 있는 이름을 고른 상태면 전체를, 적는 중이면 부분 일치만 보여 준다', () => {
    expect(shownBranches(LIST, 'main')).toEqual(LIST)
    expect(shownBranches(LIST, 'mai').map((b) => b.name)).toEqual(['main'])
    expect(shownBranches(LIST, '')).toEqual(LIST)
  })
})

describe('isUnknownBranch', () => {
  it('값이 있고 목록에 없을 때만 true', () => {
    expect(isUnknownBranch(LIST, 'release/1.0')).toBe(true)
    expect(isUnknownBranch(LIST, ' main ')).toBe(false)
    expect(isUnknownBranch(LIST, 'MAIN')).toBe(true)
    expect(isUnknownBranch(LIST, '')).toBe(false)
    expect(isUnknownBranch([], 'main')).toBe(false)
  })
})
