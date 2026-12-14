import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_RUNTIME_PATTERNS, globToRegExp, literalDir, matchesRuntime, normalizePatterns, parseAlreadyExists, patternsFromText
} from '../src/shared/runtimeFiles'
import { createGitOps, type TrashFn } from '../src/main/gitSwitch'
import { stashLabel } from '../src/shared/switch'

describe('glob 매칭(순수 함수)', () => {
  const P = [...DEFAULT_RUNTIME_PATTERNS]
  it('기본 패턴: data 바로 아래 .db·-shm·-wal·-journal 만', () => {
    expect(matchesRuntime('data/sensor_env_buffer.db', P)).toBe(true)
    expect(matchesRuntime('data/sensor_env_buffer.db-shm', P)).toBe(true)
    expect(matchesRuntime('data/sensor_env_buffer.db-wal', P)).toBe(true)
    expect(matchesRuntime('data/x.db-journal', P)).toBe(true)
    expect(matchesRuntime('data\\x.DB', P)).toBe(true)
    expect(matchesRuntime('data/sub/x.db', P)).toBe(false)
    expect(matchesRuntime('other/x.db', P)).toBe(false)
    expect(matchesRuntime('data/x.dbx', P)).toBe(false)
    expect(matchesRuntime('data/readme.txt', P)).toBe(false)
  })
  it('*, ?, ** 와 경로 구분자', () => {
    expect(globToRegExp('a/*.log').test('a/x.log')).toBe(true)
    expect(globToRegExp('a/*.log').test('a/b/x.log')).toBe(false)
    expect(globToRegExp('a/?.log').test('a/x.log')).toBe(true)
    expect(globToRegExp('a/?.log').test('a/xy.log')).toBe(false)
    expect(globToRegExp('**/*.db').test('x.db')).toBe(true)
    expect(globToRegExp('**/*.db').test('a/b/x.db')).toBe(true)
    expect(globToRegExp('a/**').test('a/b/c')).toBe(true)
    expect(globToRegExp('a/**/z.txt').test('a/z.txt')).toBe(true)
    expect(globToRegExp('a/**/z.txt').test('a/b/c/z.txt')).toBe(true)
    expect(globToRegExp('a\\*.db').test('a/x.db')).toBe(true)
    expect(globToRegExp('a.b(1)+/x').test('a.b(1)+/x')).toBe(true)
    expect(globToRegExp('a.b/x').test('aXb/x')).toBe(false)
  })
  it('저장소 밖(.., 절대 경로)은 패턴에서도 경로에서도 무시한다', () => {
    expect(normalizePatterns(['../x/*.db', 'C:\\data\\*.db', '/etc/*.db', ' ./data/*.db ', '', '# 주석', 'data/*.db', 'data/'])).toEqual(['data/*.db'])
    expect(matchesRuntime('../data/x.db', ['**/*.db'])).toBe(false)
    expect(matchesRuntime('C:/data/x.db', ['**/*.db'])).toBe(false)
    expect(normalizePatterns('data/*.db')).toEqual([])
  })
  it('여러 줄 글, 찾을 범위, already exists 줄 읽기', () => {
    expect(patternsFromText('data/*.db\r\n\r\n logs/*.tmp \n')).toEqual(['data/*.db', 'logs/*.tmp'])
    expect(literalDir('data/*.db')).toBe('data')
    expect(literalDir('a/b/*/x.db')).toBe('a/b')
    expect(literalDir('**/*.db')).toBe('')
    expect(literalDir('x.db')).toBe('')
    expect(parseAlreadyExists('data/a.db already exists, no checkout\ndata/a.db-wal already exists, no checkout\nerror: could not restore untracked files from stash'))
      .toEqual(['data/a.db', 'data/a.db-wal'])
  })
})

// ───────── 실제 git, 임시 저장소 ─────────

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch (e: unknown) {
      console.error(e)
    }
  }
})

function sh(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, '-c', 'user.name=테스트', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' })
}
/** 실패해도 던지지 않는 git(일부러 막히는 pop 을 재현할 때) */
function shTry(repo: string, ...args: string[]): void {
  try {
    sh(repo, ...args)
  } catch {
    // 일부러 실패시키는 호출
  }
}
function write(repo: string, rel: string, text: string): void {
  const file = join(repo, rel)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
}
const read = (repo: string, rel: string): string => readFileSync(join(repo, rel), 'utf8')

/** main, other 두 브랜치. data/keep.db 는 추적 중인 파일 */
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kiri-rt-'))
  made.push(dir)
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  execFileSync('git', ['-C', dir, 'config', 'core.autocrlf', 'false'])
  write(dir, 'app.txt', '1\n2\n3\n4\n5\n6\n7\n8\n')
  write(dir, 'data/keep.db', 'tracked')
  write(dir, '.gitignore', 'data/*.db-wal\n')
  sh(dir, 'add', '-A')
  sh(dir, 'commit', '-q', '-m', '처음')
  sh(dir, 'branch', 'other')
  return dir
}

/** 휴지통 대신: 실제로 지우고 기록한다 */
function trashRig(): { trash: TrashFn; trashed: string[] } {
  const trashed: string[] = []
  return { trashed, trash: async (p) => { rmSync(p); trashed.push(p) } }
}
function opsWith(trash: TrashFn, patterns: string[] = [...DEFAULT_RUNTIME_PATTERNS]): ReturnType<typeof createGitOps> {
  return createGitOps(() => 'git', { patterns: () => patterns, trash })
}
const label = (): string => stashLabel('A업체', new Date(2026, 11, 3, 14, 0, 0))

describe('런타임 파일 정리(cleanRuntime)', () => {
  it('패턴에 맞는 추적 안 되는 파일(무시된 것 포함)만 치우고, 추적 중인 파일·폴더·패턴 밖은 건드리지 않는다', async () => {
    const repo = makeRepo()
    write(repo, 'data/buf.db', 'x')
    write(repo, 'data/buf.db-wal', 'x')
    write(repo, 'data/sub/deep.db', 'x')
    write(repo, 'data/readme.txt', 'x')
    mkdirSync(join(repo, 'data', 'folder.db'))
    write(repo, 'data/folder.db/inside.txt', 'x')
    write(repo, 'data/keep.db', 'changed')
    const { trash, trashed } = trashRig()
    const r = await opsWith(trash).cleanRuntime(repo)
    expect(r.removed.sort()).toEqual(['data/buf.db', 'data/buf.db-wal'])
    expect(trashed.sort()).toEqual([join(repo, 'data', 'buf.db'), join(repo, 'data', 'buf.db-wal')].sort())
    expect(read(repo, 'data/keep.db')).toBe('changed')
    expect(existsSync(join(repo, 'data', 'sub', 'deep.db'))).toBe(true)
    expect(existsSync(join(repo, 'data', 'readme.txt'))).toBe(true)
    expect(existsSync(join(repo, 'data', 'folder.db', 'inside.txt'))).toBe(true)
  })

  it('휴지통으로 옮기지 못한 파일은 건너뛰고 알린다', async () => {
    const repo = makeRepo()
    write(repo, 'data/a.db', 'x')
    write(repo, 'data/b.db', 'x')
    const trash: TrashFn = async (p) => {
      if (p.endsWith('a.db')) throw new Error('잠김')
      rmSync(p)
    }
    const r = await opsWith(trash).cleanRuntime(repo)
    expect(r).toEqual({ removed: ['data/b.db'], failed: ['data/a.db'] })
    expect(existsSync(join(repo, 'data', 'a.db'))).toBe(true)
  })

  it('cleanup 을 주지 않으면 아무것도 치우지 않는다', async () => {
    const repo = makeRepo()
    write(repo, 'data/a.db', 'x')
    expect(await createGitOps(() => 'git').cleanRuntime(repo)).toEqual({ removed: [], failed: [] })
    expect(existsSync(join(repo, 'data', 'a.db'))).toBe(true)
  })
})

describe('보관·꺼내기와 런타임 파일', () => {
  it('정리 → 보관 → 다른 브랜치 → 돌아와 서버가 같은 파일을 만든 상태에서 꺼내도 충돌하지 않는다', async () => {
    const repo = makeRepo()
    const { trash } = trashRig()
    const ops = opsWith(trash)
    write(repo, 'app.txt', '1\n2\n3\n4\n5\n6\n7\n8 수정\n')
    write(repo, 'new.txt', '새 파일')
    write(repo, 'data/sensor.db', '낡은 버퍼')
    write(repo, 'data/sensor.db-shm', '낡은 버퍼')
    expect((await ops.cleanRuntime(repo)).removed).toHaveLength(2)
    const hash = await ops.stashPush(repo, label())
    await ops.checkout(repo, 'other')
    write(repo, 'data/sensor.db', '다른 업체 버퍼')
    expect((await ops.cleanRuntime(repo)).removed).toEqual(['data/sensor.db'])
    await ops.checkout(repo, 'main')
    write(repo, 'data/sensor.db', '서버가 새로 만든 버퍼')
    write(repo, 'data/sensor.db-wal', '서버가 새로 만든 버퍼')
    const r = await ops.stashPop(repo, hash ?? '')
    expect(r.ok).toBe(true)
    expect(read(repo, 'app.txt')).toContain('8 수정')
    expect(read(repo, 'new.txt')).toBe('새 파일')
    expect(read(repo, 'data/sensor.db')).toBe('서버가 새로 만든 버퍼')
    expect(await ops.stashList(repo)).toEqual([])
  })

  it('런타임 파일이 든 옛 보관분: 같은 이름 파일을 먼저 치우고 꺼낸 뒤, 되살아난 낡은 버퍼도 치운다', async () => {
    const repo = makeRepo()
    write(repo, 'app.txt', '1\n2\n3\n4\n5\n6\n7\n8 수정\n')
    write(repo, 'new.txt', '새 파일')
    write(repo, 'data/sensor.db', '낡은 버퍼')
    sh(repo, 'stash', 'push', '--include-untracked', '-m', label())
    write(repo, 'data/sensor.db', '서버가 새로 만든 버퍼')
    const hash = sh(repo, 'rev-parse', 'stash@{0}').trim()
    const { trash, trashed } = trashRig()
    const r = await opsWith(trash).stashPop(repo, hash)
    expect(r).toEqual({ ok: true, cleaned: 2 })
    expect(trashed).toHaveLength(2)
    expect(existsSync(join(repo, 'data', 'sensor.db'))).toBe(false)
    expect(read(repo, 'new.txt')).toBe('새 파일')
    expect(read(repo, 'app.txt')).toContain('8 수정')
    expect(sh(repo, 'stash', 'list')).toBe('')
  })

  it('먼저 치우지 못해 막혔어도(already exists) 막은 파일이 모두 런타임 파일이면 치우고 한 번 더 시도해 풀린다', async () => {
    const repo = makeRepo()
    write(repo, 'app.txt', '1\n2\n3\n4\n5\n6\n7\n8 수정\n')
    write(repo, 'new.txt', '새 파일')
    write(repo, 'data/sensor.db', '낡은 버퍼')
    sh(repo, 'stash', 'push', '--include-untracked', '-m', label())
    write(repo, 'data/sensor.db', '서버가 새로 만든 버퍼')
    const hash = sh(repo, 'rev-parse', 'stash@{0}').trim()
    let calls = 0
    // 첫 번째 치우기(꺼내기 전)만 실패한다
    const trash: TrashFn = async (p) => {
      calls++
      if (calls === 1) throw new Error('잠김')
      rmSync(p)
    }
    const r = await opsWith(trash).stashPop(repo, hash)
    expect(r.ok).toBe(true)
    expect(r.ok && r.recovered).toBe(true)
    expect(read(repo, 'app.txt')).toContain('8 수정')
    expect(read(repo, 'new.txt')).toBe('새 파일')
    expect(existsSync(join(repo, 'data', 'sensor.db'))).toBe(false)
    expect(sh(repo, 'stash', 'list')).toBe('')
  })

  it('예전에 막혀 남은 보관분(추적 파일 변경은 이미 반영됨): 다시 꺼내면 새 파일만 되살리고 보관분을 지운다', async () => {
    const repo = makeRepo()
    write(repo, 'app.txt', '1\n2\n3\n4\n5\n6\n7\n8 수정\n')
    write(repo, 'new.txt', '새 파일')
    write(repo, 'data/sensor.db', '낡은 버퍼')
    sh(repo, 'stash', 'push', '--include-untracked', '-m', label())
    write(repo, 'data/sensor.db', '서버가 새로 만든 버퍼')
    // 예전 앱이 겪은 실패를 그대로 재현: 추적 파일 변경과 다른 새 파일은 반영되고 보관분은 남는다
    shTry(repo, 'stash', 'pop')
    expect(read(repo, 'app.txt')).toContain('8 수정')
    expect(sh(repo, 'stash', 'list')).not.toBe('')
    const hash = sh(repo, 'rev-parse', 'stash@{0}').trim()
    // 그 뒤 사용자가 같은 파일의 다른 줄을 더 고쳤다
    write(repo, 'app.txt', '1 더 고침\n2\n3\n4\n5\n6\n7\n8 수정\n')
    rmSync(join(repo, 'new.txt'))
    const { trash } = trashRig()
    const r = await opsWith(trash).stashPop(repo, hash)
    expect(r.ok && r.recovered).toBe(true)
    expect(read(repo, 'app.txt')).toBe('1 더 고침\n2\n3\n4\n5\n6\n7\n8 수정\n')
    expect(read(repo, 'new.txt')).toBe('새 파일')
    // 런타임 파일은 서버가 만든 것도 보관분의 낡은 것도 남기지 않는다(서버가 다시 만든다)
    expect(existsSync(join(repo, 'data', 'sensor.db'))).toBe(false)
    expect(sh(repo, 'stash', 'list')).toBe('')
  })

  it('settleStale: 같은 업체의 남은 보관분 중 반영된 것만 정리하고, 반영 안 된 것은 남긴다', async () => {
    const repo = makeRepo()
    const ops = opsWith(trashRig().trash)
    // 반영 안 된 보관분(남아야 한다)
    write(repo, 'app.txt', '1\n2\n3 다른 변경\n4\n5\n6\n7\n8\n')
    write(repo, 'other.txt', '다른 변경')
    sh(repo, 'stash', 'push', '--include-untracked', '-m', stashLabel('A업체', new Date(2026, 10, 1)))
    // 예전에 막혀 반영된 보관분
    write(repo, 'app.txt', '1\n2\n3\n4\n5\n6\n7\n8 수정\n')
    write(repo, 'data/sensor.db', '낡은 버퍼')
    sh(repo, 'stash', 'push', '--include-untracked', '-m', label())
    write(repo, 'data/sensor.db', '새 버퍼')
    shTry(repo, 'stash', 'apply', 'stash@{0}')
    const r = await ops.settleStale(repo, 'A업체')
    expect(r.settled).toBe(1)
    expect(r.left).toHaveLength(1)
    expect(r.cleaned).toBe(1)
    expect(existsSync(join(repo, 'other.txt'))).toBe(false)
    expect(sh(repo, 'stash', 'list').trim().split('\n')).toHaveLength(1)
    expect(await ops.settleStale(repo, 'B업체')).toEqual({ settled: 0, left: [], cleaned: 0 })
  })

  it('막은 파일에 패턴 밖 파일이 섞여 있으면 지금처럼 충돌로 알리고 보관분을 남긴다', async () => {
    const repo = makeRepo()
    write(repo, 'app.txt', '1\n2\n3\n4\n5\n6\n7\n8 수정\n')
    write(repo, 'notes.txt', '보관된 메모')
    write(repo, 'data/sensor.db', '낡은 버퍼')
    sh(repo, 'stash', 'push', '--include-untracked', '-m', label())
    const hash = sh(repo, 'rev-parse', 'stash@{0}').trim()
    write(repo, 'notes.txt', '새로 쓴 다른 메모')
    write(repo, 'data/sensor.db', '새 버퍼')
    const trash: TrashFn = async () => { throw new Error('잠김') }
    const r = await opsWith(trash).stashPop(repo, hash)
    expect(r.ok).toBe(false)
    expect(read(repo, 'notes.txt')).toBe('새로 쓴 다른 메모')
    expect(sh(repo, 'stash', 'list')).not.toBe('')
  })
})
