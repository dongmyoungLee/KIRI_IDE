import { describe, expect, it } from 'vitest'
import {
  isCommitHash, isSafeRepoPath, parseLog, parseNameStatus, parseNumstat, parseRefs, parseStatus, pushBoundaryIndex, pushStates, relativeTime,
  withNumstat, type GitCommitInfo
} from '../src/shared/git'

const Z = '\u0000'
const U = '\u001f'

describe('parseStatus', () => {
  it('브랜치, 추적 브랜치, 앞섬/뒤처짐을 읽는다', () => {
    const s = parseStatus(['# branch.oid abc123', '# branch.head client-a-dev', '# branch.upstream origin/client-a-dev', '# branch.ab +2 -1', ''].join(Z))
    expect(s).toMatchObject({ branch: 'client-a-dev', detached: false, head: 'abc123', upstream: 'origin/client-a-dev', upstreamGone: false, ahead: 2, behind: 1 })
    expect(s.staged).toEqual([])
    expect(s.unstaged).toEqual([])
  })

  it('추적 브랜치 없음, 사라진 추적 브랜치, 분리된 HEAD, 첫 커밋 전', () => {
    expect(parseStatus(`# branch.oid a${Z}# branch.head main${Z}`)).toMatchObject({ upstream: '', upstreamGone: false, ahead: 0, behind: 0 })
    expect(parseStatus(`# branch.oid a${Z}# branch.head main${Z}# branch.upstream origin/gone${Z}`)).toMatchObject({ upstream: 'origin/gone', upstreamGone: true })
    expect(parseStatus(`# branch.oid a${Z}# branch.head (detached)${Z}`)).toMatchObject({ branch: '', detached: true })
    expect(parseStatus(`# branch.oid (initial)${Z}# branch.head main${Z}`)).toMatchObject({ head: '', branch: 'main' })
  })

  it('스테이지된 것과 작업 폴더의 것을 나눈다(공백·한글 경로, 이름 변경, 추적 안 됨, 충돌)', () => {
    const s = parseStatus([
      '# branch.oid a', '# branch.head main',
      '1 M. N... 100644 100644 100644 1111 2222 src/스테이지 됨.ts',
      '1 .M N... 100644 100644 100644 1111 1111 src/수정만.ts',
      '1 MM N... 100644 100644 100644 1111 2222 둘 다.ts',
      '1 A. N... 000000 100644 100644 0000 2222 새 파일.ts',
      '1 .D N... 100644 100644 000000 1111 1111 지움.ts',
      '2 R. N... 100644 100644 100644 1111 1111 R100 새 이름.ts', '옛 이름.ts',
      'u UU N... 100644 100644 100644 100644 1 2 3 충돌 파일.ts',
      '? 추적 안 됨/메모 1.txt',
      ''
    ].join(Z))
    expect(s.staged.map((f) => [f.code, f.path, f.oldPath])).toEqual([
      ['M', 'src/스테이지 됨.ts', ''], ['M', '둘 다.ts', ''], ['A', '새 파일.ts', ''], ['R', '새 이름.ts', '옛 이름.ts']
    ])
    expect(s.unstaged.map((f) => [f.code, f.path])).toEqual([
      ['M', 'src/수정만.ts'], ['M', '둘 다.ts'], ['D', '지움.ts'], ['U', '충돌 파일.ts'], ['?', '추적 안 됨/메모 1.txt']
    ])
  })
})

describe('parseNumstat / parseNameStatus', () => {
  it('줄 수, 바이너리, 이름 변경을 읽는다', () => {
    const m = parseNumstat(['3\t1\tsrc/가 나.ts', '-\t-\t로고.png', '0\t0\t', '옛 이름.ts', '새 이름.ts', '12\t0\t끝.ts', ''].join(Z))
    expect(m.get('src/가 나.ts')).toEqual({ added: 3, deleted: 1, binary: false })
    expect(m.get('로고.png')).toEqual({ added: null, deleted: null, binary: true })
    expect(m.get('새 이름.ts')).toEqual({ added: 0, deleted: 0, binary: false })
    expect(m.get('끝.ts')).toEqual({ added: 12, deleted: 0, binary: false })
    expect(m.size).toBe(4)
  })

  it('상태 글자와 경로를 읽고 줄 수를 합친다', () => {
    const files = parseNameStatus(['M', 'a b.ts', 'R087', '옛.ts', '새.ts', 'D', '지움.ts', 'A', '로고.png', ''].join(Z))
    expect(files.map((f) => [f.code, f.path, f.oldPath])).toEqual([['M', 'a b.ts', ''], ['R', '새.ts', '옛.ts'], ['D', '지움.ts', ''], ['A', '로고.png', '']])
    const merged = withNumstat(files, parseNumstat(['1\t2\ta b.ts', '-\t-\t로고.png', ''].join(Z)))
    expect(merged[0]).toMatchObject({ added: 1, deleted: 2, binary: false })
    expect(merged[1]).toMatchObject({ added: null, deleted: null, binary: false })
    expect(merged[3]).toMatchObject({ added: null, binary: true })
  })
})

describe('parseRefs / parseLog', () => {
  it('이름표를 종류별로 나누고 원격의 HEAD 표시는 뺀다', () => {
    expect(parseRefs('HEAD -> refs/heads/client-a-dev, tag: refs/tags/v1.0, refs/remotes/origin/client-a-dev, refs/remotes/origin/HEAD, refs/heads/기능/한글')).toEqual([
      { kind: 'branch', name: 'client-a-dev', current: true },
      { kind: 'tag', name: 'v1.0', current: false },
      { kind: 'remote', name: 'origin/client-a-dev', current: false },
      { kind: 'branch', name: '기능/한글', current: false }
    ])
    expect(parseRefs('HEAD, refs/heads/main')).toEqual([{ kind: 'head', name: 'HEAD', current: true }, { kind: 'branch', name: 'main', current: false }])
    expect(parseRefs('')).toEqual([])
  })

  it('커밋 기록을 읽는다(머지, 첫 커밋, 구분 문자가 든 제목)', () => {
    const out = [
      ['c3', 'c2 x1', '홍 길동', 'h@example.com', '1700000300', 'HEAD -> refs/heads/main', 'Merge: 기능 합침'].join(U),
      ['c2', 'c1', '홍 길동', 'h@example.com', '1700000200', '', `제목에 ${U} 가 있어도`].join(U),
      ['c1', '', 'Kim', 'k@example.com', '1700000100', 'tag: refs/tags/v0', '처음'].join(U),
      ''
    ].join(Z)
    const log = parseLog(out)
    expect(log).toHaveLength(3)
    expect(log[0]).toMatchObject({ hash: 'c3', parents: ['c2', 'x1'], author: '홍 길동', time: 1700000300000, subject: 'Merge: 기능 합침' })
    expect(log[0].refs).toEqual([{ kind: 'branch', name: 'main', current: true }])
    expect(log[1].subject).toBe(`제목에 ${U} 가 있어도`)
    expect(log[2]).toMatchObject({ parents: [], refs: [{ kind: 'tag', name: 'v0', current: false }] })
  })
})

describe('pushStates / pushBoundaryIndex', () => {
  const c = (hash: string, ...parents: string[]): GitCommitInfo => ({ hash, parents, author: '', email: '', time: 0, subject: '', refs: [] })
  // i(받을 것) - p2 ; h2 - h1 - p2 - p1 ; o(다른 로컬 브랜치) - p1
  const commits = [c('i', 'p2'), c('h2', 'h1'), c('o', 'p1'), c('h1', 'p2'), c('p2', 'p1'), c('p1')]

  it('커밋마다 푸시 상태를 정한다', () => {
    const s = pushStates({ commits, unpushed: ['h2', 'h1'], incoming: ['i'], localOnly: ['h2', 'h1', 'o'], hasRemote: true })
    expect([...s.entries()]).toEqual([['i', 'incoming'], ['h2', 'unpushed'], ['o', 'local'], ['h1', 'unpushed'], ['p2', 'pushed'], ['p1', 'pushed']])
  })

  it('원격이 없으면 구분하지 않는다', () => {
    const s = pushStates({ commits, unpushed: [], incoming: [], localOnly: [], hasRemote: false })
    expect(new Set(s.values())).toEqual(new Set(['none']))
    expect(pushBoundaryIndex(commits, 'h2', s)).toBe(-1)
  })

  it('경계선은 HEAD 에서 내려가며 처음 만나는 푸시된 커밋 위에 긋는다', () => {
    const s = pushStates({ commits, unpushed: ['h2', 'h1'], incoming: ['i'], localOnly: ['h2', 'h1', 'o'], hasRemote: true })
    expect(pushBoundaryIndex(commits, 'h2', s)).toBe(4)
    // 모두 푸시된 상태면 HEAD 바로 위
    const synced = pushStates({ commits, unpushed: [], incoming: [], localOnly: ['o'], hasRemote: true })
    expect(pushBoundaryIndex(commits, 'h2', synced)).toBe(1)
    // 푸시된 커밋이 읽은 범위에 없거나 HEAD 가 없으면 긋지 않는다
    const none = pushStates({ commits: commits.slice(0, 4), unpushed: ['h2', 'h1'], incoming: ['i'], localOnly: [], hasRemote: true })
    expect(pushBoundaryIndex(commits.slice(0, 4), 'h2', none)).toBe(-1)
    expect(pushBoundaryIndex(commits, '', s)).toBe(-1)
  })
})

describe('입력 확인', () => {
  it('저장소 안 상대 경로만 받는다', () => {
    for (const ok of ['a.ts', 'src/가 나.ts', 'pages/[id].vue', 'a..b/c', '.env']) expect(isSafeRepoPath(ok)).toBe(true)
    for (const bad of ['', '/etc/passwd', '\\\\server\\x', 'C:\\x', 'c:/x', '../x', 'a/../b', 'a\\..\\b', '-x', 'a\u0000b', 'a\nb', 3, null]) expect(isSafeRepoPath(bad)).toBe(false)
  })

  it('커밋 해시만 받는다', () => {
    expect(isCommitHash('abc1234')).toBe(true)
    expect(isCommitHash('a'.repeat(40))).toBe(true)
    for (const bad of ['', 'abc', 'HEAD', 'abc1234;rm', '--all', 'ABC1234', 7]) expect(isCommitHash(bad)).toBe(false)
  })

  it('상대 시각', () => {
    const now = 1700000000000
    expect(relativeTime(now - 5000, now)).toBe('방금')
    expect(relativeTime(now - 5 * 60000, now)).toBe('5분 전')
    expect(relativeTime(now - 3 * 3600000, now)).toBe('3시간 전')
    expect(relativeTime(now - 2 * 86400000, now)).toBe('2일 전')
    expect(relativeTime(now - 70 * 86400000, now)).toBe('2달 전')
    expect(relativeTime(now - 800 * 86400000, now)).toBe('2년 전')
    expect(relativeTime(now + 5000, now)).toBe('방금')
  })
})
