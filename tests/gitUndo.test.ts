import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { chunkPaths, createGitView, type GitActContext } from '../src/main/gitView'
import { discardPatchName, planDiscard, planUndo, safeFileSegment, type GitCommitInfo, type GitFile, type GitFileCode } from '../src/shared/git'

const view = createGitView(() => 'git')
const made: string[] = []

function sh(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' })
}
function tmp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}
function initRepo(dir: string): void {
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  sh(dir, 'config', 'core.autocrlf', 'false')
  sh(dir, 'config', 'user.name', '테스트')
  sh(dir, 'config', 'user.email', 't@example.com')
  sh(dir, 'config', 'commit.gpgsign', 'false')
}
function commitFile(dir: string, name: string, text: string, message: string): string {
  mkdirSync(join(dir, name, '..'), { recursive: true })
  writeFileSync(join(dir, name), text)
  sh(dir, 'add', '-A')
  sh(dir, 'commit', '-q', '-m', message)
  return sh(dir, 'rev-parse', 'HEAD').trim()
}
/** 원격(bare)과 그것을 추적하는 작업 저장소. 커밋 2개가 푸시돼 있다. */
function makePair(): { repo: string; remote: string; pushed: string } {
  const remote = tmp('kiri-gu-remote-')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  const repo = tmp('kiri-gu-')
  initRepo(repo)
  commitFile(repo, 'app.txt', '하나\n둘\n셋\n', '처음')
  const pushed = commitFile(repo, 'src/화면 목록.ts', 'export const a = 1\n', '화면 목록 추가')
  sh(repo, 'remote', 'add', 'origin', remote)
  sh(repo, 'push', '-q', '-u', 'origin', 'main')
  return { repo, remote, pushed }
}
/** 휴지통 대신 폴더로 옮기는 가짜 */
function makeCtx(): { ctx: GitActContext; backupDir: string; trashDir: string; trashed: string[] } {
  const backupDir = join(tmp('kiri-gu-backup-'), 'discarded', 'A업체')
  const trashDir = tmp('kiri-gu-trash-')
  const trashed: string[] = []
  const ctx: GitActContext = {
    backupDir,
    now: () => new Date(2026, 11, 4, 1, 30, 45).getTime(),
    trash: async (file) => {
      trashed.push(file)
      renameSync(file, join(trashDir, `${trashed.length}-${basename(file)}`))
    }
  }
  return { ctx, backupDir, trashDir, trashed }
}
const names = (list: GitFile[]): string[] => list.map((f) => f.path).sort()
async function state(repo: string): Promise<{ staged: string[]; unstaged: string[]; unpushed: string[]; head: string }> {
  const v = await view.status(repo)
  if (!v.ok) throw new Error(v.message)
  return { staged: names(v.repo.staged), unstaged: names(v.repo.unstaged), unpushed: v.repo.unpushed.map((c) => c.subject), head: v.repo.head }
}

afterEach(() => {
  for (const dir of made.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch (e: unknown) {
      console.error(e)
    }
  }
})

function f(code: GitFileCode, path: string): GitFile {
  return { code, path, oldPath: '', added: null, deleted: null, binary: false }
}
function c(hash: string, parents: string[], subject = hash): GitCommitInfo {
  return { hash, parents, author: '', email: '', time: 0, subject, refs: [] }
}

describe('planDiscard', () => {
  const unstaged = [f('M', 'a.txt'), f('D', 'b.txt'), f('?', 'new.txt'), f('U', 'conflict.txt'), f('T', 'link')]
  it('추적되는 파일, 새 파일, 충돌 파일로 나눈다', () => {
    const p = planDiscard(unstaged, null)
    expect(names(p.tracked)).toEqual(['a.txt', 'b.txt', 'link'])
    expect(names(p.untracked)).toEqual(['new.txt'])
    expect(names(p.conflicted)).toEqual(['conflict.txt'])
  })
  it('고른 경로만 담고, 목록에 없는 경로는 무시한다', () => {
    const p = planDiscard(unstaged, ['a.txt', 'new.txt', '없는 파일.txt', 'conflict.txt'])
    expect([names(p.tracked), names(p.untracked), names(p.conflicted)]).toEqual([['a.txt'], ['new.txt'], ['conflict.txt']])
    expect(planDiscard(unstaged, [])).toEqual({ tracked: [], untracked: [], conflicted: [] })
  })
})

describe('discardPatchName / safeFileSegment / chunkPaths', () => {
  it('시각과 저장소 이름으로 patch 파일 이름을 만든다', () => {
    const t = new Date(2026, 11, 4, 1, 3, 9).getTime()
    expect(discardPatchName(t, 'app_be')).toBe('20261204-010309-app_be.patch')
    expect(discardPatchName(t, 'app_be', 2)).toBe('20261204-010309-app_be-2.patch')
    expect(discardPatchName(t, '백엔드 저장소')).toBe('20261204-010309-백엔드 저장소.patch')
  })
  it('파일 이름에 못 쓰는 글자를 바꾼다', () => {
    expect(safeFileSegment('a/b\\c:d*e?"<>|')).toBe('a_b_c_d_e_____')
    expect(safeFileSegment('이름. ')).toBe('이름')
    expect(safeFileSegment('..')).toBe('_')
    expect(safeFileSegment('')).toBe('_')
    expect(safeFileSegment('A업체')).toBe('A업체')
  })
  it('경로 목록을 명령줄 길이에 맞게 나눈다', () => {
    expect(chunkPaths([])).toEqual([])
    expect(chunkPaths(['a', 'b'])).toEqual([['a', 'b']])
    expect(chunkPaths(['aaaa', 'bbbb', 'cccc'], 15)).toEqual([['aaaa', 'bbbb'], ['cccc']])
    expect(chunkPaths(['x'.repeat(100)], 10)).toEqual([['x'.repeat(100)]])
  })
})

describe('planUndo', () => {
  // 최근 것부터: d → c → b → a(푸시된 p 위)
  const line = [c('d', ['c']), c('c', ['b']), c('b', ['a']), c('a', ['p'])]
  it('맨 위 커밋 하나를 취소한다', () => {
    expect(planUndo(line, 'd', 'd')).toMatchObject({ reason: '', target: 'c', hasMerge: false })
    expect(planUndo(line, 'd', 'd').commits.map((x) => x.hash)).toEqual(['d'])
  })
  it('아래 커밋을 고르면 그 커밋과 그 위의 커밋을 한꺼번에 취소한다', () => {
    const p = planUndo(line, 'd', 'b')
    expect(p.commits.map((x) => x.hash)).toEqual(['d', 'c', 'b'])
    expect(p.target).toBe('a')
    expect(planUndo(line, 'd', 'a').commits).toHaveLength(4)
    expect(planUndo(line, 'd', 'a').target).toBe('p')
  })
  it('부모가 없는 첫 커밋은 대상에서 뺀다', () => {
    const p = planUndo([c('b', ['a']), c('a', [])], 'b', 'a')
    expect(p.reason).toContain('첫 커밋')
    expect(p.commits).toEqual([])
    expect(planUndo([c('b', ['a']), c('a', [])], 'b', 'b').reason).toBe('')
  })
  it('목록에 없는 커밋은 거절한다', () => {
    expect(planUndo(line, 'd', 'zzz').reason).toContain('푸시 전 커밋이 아닙니다')
  })
  it('머지 커밋이 범위에 있으면 알리고, 머지로 들어온 쪽의 커밋은 따로 고를 수 없다', () => {
    // m(머지: 첫 부모 b, 둘째 부모 s2) → b → a / s2 → s1 → a
    const merged = [c('m', ['b', 's2']), c('s2', ['s1']), c('b', ['a']), c('s1', ['a']), c('a', ['p'])]
    const top = planUndo(merged, 'm', 'm')
    expect(top).toMatchObject({ reason: '', hasMerge: true, target: 'b' })
    // 머지를 취소하면 머지로 들어온 쪽의 커밋도 브랜치에서 빠진다
    expect(top.commits.map((x) => x.hash)).toEqual(['m', 's2', 's1'])
    expect(planUndo(merged, 'm', 's2').reason).toContain('머지로 들어온 커밋')
    expect(planUndo(merged, 'm', 'b').commits.map((x) => x.hash)).toEqual(['m', 's2', 'b', 's1'])
    expect(planUndo(merged, 'm', 'a').hasMerge).toBe(true)
  })
})

describe('변경 취소', () => {
  it('파일 하나: diff 를 patch 로 백업한 뒤 되돌리고, 다른 파일과 스테이지는 그대로 둔다', async () => {
    const { repo } = makePair()
    const { ctx, backupDir } = makeCtx()
    writeFileSync(join(repo, 'app.txt'), '하나\n둘 고침\n셋\n')
    writeFileSync(join(repo, 'src/화면 목록.ts'), 'export const a = 2\n')
    const r = await view.act(repo, { type: 'discard', paths: ['app.txt'] }, ctx)
    expect(r.ok).toBe(true)
    expect(readFileSync(join(repo, 'app.txt'), 'utf8')).toBe('하나\n둘\n셋\n')
    expect(readFileSync(join(repo, 'src/화면 목록.ts'), 'utf8')).toBe('export const a = 2\n')
    const files = readdirSync(backupDir)
    expect(files).toEqual([`20261204-013045-${basename(repo)}.patch`])
    const patch = readFileSync(join(backupDir, files[0]), 'utf8')
    expect(patch).toContain('+둘 고침')
    expect(patch).not.toContain('화면 목록')
    if (r.ok) expect(r.output).toContain(join(backupDir, files[0]))
    // 백업한 patch 를 다시 적용하면 취소한 변경이 돌아온다
    sh(repo, 'apply', join(backupDir, files[0]))
    expect(readFileSync(join(repo, 'app.txt'), 'utf8')).toBe('하나\n둘 고침\n셋\n')
  })

  it('스테이지해 둔 내용은 남기고 그 뒤에 고친 것만 되돌린다', async () => {
    const { repo } = makePair()
    const { ctx } = makeCtx()
    writeFileSync(join(repo, 'app.txt'), '스테이지한 내용\n')
    sh(repo, 'add', 'app.txt')
    writeFileSync(join(repo, 'app.txt'), '그 뒤에 더 고침\n')
    expect(await view.act(repo, { type: 'discard', paths: ['app.txt'] }, ctx)).toMatchObject({ ok: true })
    expect(readFileSync(join(repo, 'app.txt'), 'utf8')).toBe('스테이지한 내용\n')
    expect(await state(repo)).toMatchObject({ staged: ['app.txt'], unstaged: [] })
  })

  it('지운 파일은 되살리고, 바이너리 변경도 patch 에 담는다', async () => {
    const { repo } = makePair()
    const { ctx, backupDir } = makeCtx()
    writeFileSync(join(repo, 'img.bin'), Buffer.from([0, 1, 2, 3, 0, 255]))
    sh(repo, 'add', '-A')
    sh(repo, 'commit', '-q', '-m', '바이너리')
    rmSync(join(repo, 'app.txt'))
    writeFileSync(join(repo, 'img.bin'), Buffer.from([9, 9, 0, 9]))
    expect(await view.act(repo, { type: 'discard', paths: ['app.txt', 'img.bin'] }, ctx)).toMatchObject({ ok: true })
    expect(existsSync(join(repo, 'app.txt'))).toBe(true)
    expect([...readFileSync(join(repo, 'img.bin'))]).toEqual([0, 1, 2, 3, 0, 255])
    expect(readFileSync(join(backupDir, readdirSync(backupDir)[0]), 'utf8')).toContain('GIT binary patch')
  })

  it('새 파일은 영구 삭제하지 않고 휴지통으로 보낸다(patch 는 만들지 않는다)', async () => {
    const { repo } = makePair()
    const { ctx, backupDir, trashDir, trashed } = makeCtx()
    writeFileSync(join(repo, '새 파일.txt'), '새 내용\n')
    const r = await view.act(repo, { type: 'discard', paths: ['새 파일.txt'] }, ctx)
    expect(r).toMatchObject({ ok: true })
    expect(existsSync(join(repo, '새 파일.txt'))).toBe(false)
    expect(trashed).toEqual([join(repo, '새 파일.txt')])
    expect(readFileSync(join(trashDir, '1-새 파일.txt'), 'utf8')).toBe('새 내용\n')
    expect(existsSync(backupDir)).toBe(false)
  })

  it('전체 취소: 추적되는 파일은 한 patch 로 백업해 되돌리고 새 파일은 휴지통으로, 스테이지된 것은 그대로', async () => {
    const { repo } = makePair()
    const { ctx, backupDir, trashed } = makeCtx()
    writeFileSync(join(repo, 'staged.txt'), '스테이지\n')
    sh(repo, 'add', 'staged.txt')
    writeFileSync(join(repo, 'app.txt'), '고침\n')
    writeFileSync(join(repo, 'src/화면 목록.ts'), 'export const a = 3\n')
    mkdirSync(join(repo, 'pages'))
    writeFileSync(join(repo, 'pages/[id].vue'), '<template />\n')
    const r = await view.act(repo, { type: 'discardAll' }, ctx)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.output).toContain('파일 2개의 변경을 취소했습니다.')
      expect(r.output).toContain('새 파일 1개를 휴지통으로 보냈습니다.')
    }
    expect(await state(repo)).toMatchObject({ staged: ['staged.txt'], unstaged: [] })
    expect(trashed).toEqual([join(repo, 'pages/[id].vue')])
    const patch = readFileSync(join(backupDir, readdirSync(backupDir)[0]), 'utf8')
    expect(patch).toContain('+고침')
    expect(patch).toContain('+export const a = 3')
  })

  it('같은 시각에 두 번 취소해도 앞의 patch 를 덮어쓰지 않는다', async () => {
    const { repo } = makePair()
    const { ctx, backupDir } = makeCtx()
    writeFileSync(join(repo, 'app.txt'), '첫째\n')
    await view.act(repo, { type: 'discardAll' }, ctx)
    writeFileSync(join(repo, 'app.txt'), '둘째\n')
    await view.act(repo, { type: 'discardAll' }, ctx)
    const files = readdirSync(backupDir).sort()
    expect(files).toEqual([`20261204-013045-${basename(repo)}-2.patch`, `20261204-013045-${basename(repo)}.patch`])
    expect(readFileSync(join(backupDir, files[1]), 'utf8')).toContain('+첫째')
    expect(readFileSync(join(backupDir, files[0]), 'utf8')).toContain('+둘째')
  })

  it('충돌 상태의 파일은 취소하지 않고 알린다', async () => {
    const { repo } = makePair()
    const { ctx } = makeCtx()
    sh(repo, 'checkout', '-q', '-b', 'side')
    commitFile(repo, 'app.txt', '옆 가지\n', '옆')
    sh(repo, 'checkout', '-q', 'main')
    commitFile(repo, 'app.txt', '본 가지\n', '본')
    try {
      sh(repo, 'merge', 'side')
    } catch {
      // 충돌이 나야 한다
    }
    writeFileSync(join(repo, 'src/화면 목록.ts'), 'export const a = 9\n')
    const before = readFileSync(join(repo, 'app.txt'), 'utf8')
    const only = await view.act(repo, { type: 'discard', paths: ['app.txt'] }, ctx)
    expect(only.ok).toBe(false)
    if (!only.ok) expect(only.error).toContain('충돌 상태의 파일 1개')
    const all = await view.act(repo, { type: 'discardAll' }, ctx)
    expect(all.ok).toBe(true)
    if (all.ok) expect(all.output).toContain('충돌 상태의 파일 1개는 취소하지 않았습니다.')
    expect(readFileSync(join(repo, 'app.txt'), 'utf8')).toBe(before)
    expect(readFileSync(join(repo, 'src/화면 목록.ts'), 'utf8')).toBe('export const a = 1\n')
  })

  it('백업할 곳이 없으면 아무것도 되돌리지 않는다', async () => {
    const { repo } = makePair()
    writeFileSync(join(repo, 'app.txt'), '고침\n')
    expect(await view.act(repo, { type: 'discardAll' })).toMatchObject({ ok: false })
    // 백업 폴더 자리에 파일이 있어 patch 를 쓸 수 없는 경우
    const blocker = join(tmp('kiri-gu-block-'), '파일')
    writeFileSync(blocker, '')
    const r = await view.act(repo, { type: 'discardAll' }, { backupDir: join(blocker, 'x'), trash: async () => undefined })
    expect(r.ok).toBe(false)
    expect(readFileSync(join(repo, 'app.txt'), 'utf8')).toBe('고침\n')
  })

  it('저장소 밖을 가리키는 경로와 바뀐 것이 없는 요청은 거절한다', async () => {
    const { repo } = makePair()
    const { ctx } = makeCtx()
    expect(await view.act(repo, { type: 'discard', paths: ['../밖.txt'] }, ctx)).toMatchObject({ ok: false })
    expect(await view.act(repo, { type: 'discard', paths: [] }, ctx)).toMatchObject({ ok: false })
    const none = await view.act(repo, { type: 'discard', paths: ['app.txt'] }, ctx)
    expect(none).toMatchObject({ ok: false })
    if (!none.ok) expect(none.error).toContain('취소할 변경 사항이 없습니다')
  })
})

describe('커밋 취소', () => {
  it('맨 위 커밋 하나: 커밋은 사라지고 변경 내용은 스테이지에 남는다', async () => {
    const { repo } = makePair()
    commitFile(repo, 'one.txt', '1\n', '첫째')
    const top = commitFile(repo, 'two.txt', '2\n', '둘째')
    writeFileSync(join(repo, 'app.txt'), '작업 중\n')
    const r = await view.act(repo, { type: 'undoCommits', hash: top })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.output).toContain('커밋 1개를 취소했습니다')
    const s = await state(repo)
    expect(s.unpushed).toEqual(['첫째'])
    expect(s.staged).toEqual(['two.txt'])
    // 커밋 안 한 수정도 그대로다
    expect(s.unstaged).toEqual(['app.txt'])
    expect(readFileSync(join(repo, 'two.txt'), 'utf8')).toBe('2\n')
  })

  it('여기까지 취소: 고른 커밋과 그 위의 커밋을 한꺼번에', async () => {
    const { repo, pushed } = makePair()
    commitFile(repo, 'one.txt', '1\n', '첫째')
    const second = commitFile(repo, 'two.txt', '2\n', '둘째')
    commitFile(repo, 'three.txt', '3\n', '셋째')
    expect(await view.act(repo, { type: 'undoCommits', hash: second })).toMatchObject({ ok: true })
    const s = await state(repo)
    expect(s.unpushed).toEqual(['첫째'])
    expect(s.staged).toEqual(['three.txt', 'two.txt'])
    expect(sh(repo, 'rev-parse', 'HEAD~1').trim()).toBe(pushed)
  })

  it('모든 커밋 취소: 추적 브랜치까지 되돌리고 변경은 스테이지에', async () => {
    const { repo, pushed } = makePair()
    commitFile(repo, 'one.txt', '1\n', '첫째')
    commitFile(repo, 'two.txt', '2\n', '둘째')
    const r = await view.act(repo, { type: 'undoAllCommits' })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.output).toContain('커밋 2개를 취소했습니다')
    const s = await state(repo)
    expect(s.head).toBe(pushed)
    expect(s.unpushed).toEqual([])
    expect(s.staged).toEqual(['one.txt', 'two.txt'])
  })

  it('원격보다 뒤처져 있으면 받을 커밋을 끌어오지 않고 갈라진 지점까지만 되돌린다', async () => {
    const { repo, remote, pushed } = makePair()
    const other = tmp('kiri-gu-other-')
    execFileSync('git', ['clone', '-q', remote, other])
    sh(other, 'config', 'user.name', '다른 사람')
    sh(other, 'config', 'user.email', 'o@example.com')
    commitFile(other, 'remote.txt', '원격\n', '원격의 새 커밋')
    sh(other, 'push', '-q')
    commitFile(repo, 'one.txt', '1\n', '첫째')
    sh(repo, 'fetch', '-q')
    expect(await view.act(repo, { type: 'undoAllCommits' })).toMatchObject({ ok: true })
    const s = await state(repo)
    expect(s.head).toBe(pushed)
    expect(s.staged).toEqual(['one.txt'])
  })

  it('이미 푸시된 커밋과 취소할 것이 없을 때는 거절한다', async () => {
    const { repo, pushed } = makePair()
    const before = sh(repo, 'rev-parse', 'HEAD').trim()
    const r = await view.act(repo, { type: 'undoCommits', hash: pushed })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('이미 푸시된 커밋은 취소하지 않습니다')
    expect(await view.act(repo, { type: 'undoAllCommits' })).toMatchObject({ ok: false })
    expect(await view.act(repo, { type: 'undoCommits', hash: 'HEAD~1' })).toMatchObject({ ok: false })
    expect(sh(repo, 'rev-parse', 'HEAD').trim()).toBe(before)
  })

  it('추적 브랜치가 없으면 "모든 커밋 취소"는 거절하고, 커밋을 골라 취소하는 것은 된다', async () => {
    const { repo } = makePair()
    sh(repo, 'checkout', '-q', '-b', 'feature')
    commitFile(repo, 'one.txt', '1\n', '첫째')
    const top = commitFile(repo, 'two.txt', '2\n', '둘째')
    const all = await view.act(repo, { type: 'undoAllCommits' })
    expect(all.ok).toBe(false)
    if (!all.ok) expect(all.error).toContain('추적 브랜치가 없어')
    expect(await view.act(repo, { type: 'undoCommits', hash: top })).toMatchObject({ ok: true })
    expect((await state(repo)).unpushed).toEqual(['첫째'])
  })

  it('원격이 없는 저장소와 첫 커밋은 거절한다', async () => {
    const solo = tmp('kiri-gu-solo-')
    initRepo(solo)
    const root = commitFile(solo, 'a.txt', 'a\n', '처음')
    const noRemote = await view.act(solo, { type: 'undoCommits', hash: root })
    expect(noRemote.ok).toBe(false)
    // 원격은 있지만 아무것도 올리지 않은 저장소: 첫 커밋도 "푸시 전"이지만 돌아갈 곳이 없다
    const remote = tmp('kiri-gu-remote-')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
    sh(solo, 'remote', 'add', 'origin', remote)
    const second = commitFile(solo, 'b.txt', 'b\n', '둘째')
    const first = await view.act(solo, { type: 'undoCommits', hash: root })
    expect(first.ok).toBe(false)
    if (!first.ok) expect(first.error).toContain('첫 커밋')
    expect(await view.act(solo, { type: 'undoCommits', hash: second })).toMatchObject({ ok: true })
    expect(sh(solo, 'rev-parse', 'HEAD').trim()).toBe(root)
  })

  it('머지로 들어온 쪽의 커밋은 따로 취소할 수 없고, 머지 커밋은 취소할 수 있다', async () => {
    const { repo } = makePair()
    sh(repo, 'checkout', '-q', '-b', 'side')
    const side = commitFile(repo, 'side.txt', 's\n', '옆 가지 커밋')
    sh(repo, 'checkout', '-q', 'main')
    const mine = commitFile(repo, 'mine.txt', 'm\n', '본 가지 커밋')
    sh(repo, 'merge', '-q', '--no-ff', '-m', '머지', 'side')
    const merge = sh(repo, 'rev-parse', 'HEAD').trim()
    expect(await view.act(repo, { type: 'undoCommits', hash: side })).toMatchObject({ ok: false })
    expect(sh(repo, 'rev-parse', 'HEAD').trim()).toBe(merge)
    expect(await view.act(repo, { type: 'undoCommits', hash: merge })).toMatchObject({ ok: true })
    expect(sh(repo, 'rev-parse', 'HEAD').trim()).toBe(mine)
    // 머지로 들어왔던 변경은 스테이지에 남는다
    expect((await state(repo)).staged).toEqual(['side.txt'])
  })
})
