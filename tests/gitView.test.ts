import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGitView } from '../src/main/gitView'
import { runGit } from '../src/main/gitExec'
import { pushBoundaryIndex, pushStates } from '../src/shared/git'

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

function commitFile(dir: string, name: string, text: string, message: string): void {
  mkdirSync(join(dir, name, '..'), { recursive: true })
  writeFileSync(join(dir, name), text)
  sh(dir, 'add', '-A')
  sh(dir, 'commit', '-q', '-m', message)
}

/** 원격(bare)과 그것을 추적하는 작업 저장소. 커밋 3개가 푸시돼 있다. */
function makePair(): { repo: string; remote: string } {
  const remote = tmp('kiri-gv-remote-')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  const repo = tmp('kiri-gv-')
  initRepo(repo)
  commitFile(repo, 'app.txt', '하나\n둘\n셋\n', '처음')
  commitFile(repo, 'src/화면 목록.ts', 'export const a = 1\n', '화면 목록 추가')
  commitFile(repo, '옛 이름.txt', '이름이 바뀔 파일\n내용은 그대로\n', '이름 바꿀 파일')
  sh(repo, 'remote', 'add', 'origin', remote)
  sh(repo, 'push', '-q', '-u', 'origin', 'main')
  return { repo, remote }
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

describe('문제 구분', () => {
  it('폴더 미등록, 폴더 없음, 저장소 아님, git 없음을 나눠 알린다', async () => {
    expect(await view.status('')).toMatchObject({ ok: false, problem: 'unregistered' })
    expect(await view.status(join(tmpdir(), 'kiri-없는-폴더-zz'))).toMatchObject({ ok: false, problem: 'noFolder' })
    const plain = tmp('kiri-gv-plain-')
    expect(await view.status(plain)).toMatchObject({ ok: false, problem: 'notRepo' })
    expect(await createGitView(() => '').status(plain)).toMatchObject({ ok: false, problem: 'noGit' })
    expect(await createGitView(() => join(plain, '없는-git.exe')).status(plain)).toMatchObject({ ok: false, problem: 'noGit' })
  })

  it('저장소 안의 하위 폴더를 줘도 저장소 전체를 본다', async () => {
    const { repo } = makePair()
    writeFileSync(join(repo, 'app.txt'), '바뀜\n')
    const v = await view.status(join(repo, 'src'))
    expect(v.ok && v.repo.unstaged.map((f) => f.path)).toEqual(['app.txt'])
  })
})

describe('status', () => {
  it('막 만든 저장소(커밋 없음, 원격 없음)', async () => {
    const repo = tmp('kiri-gv-new-')
    initRepo(repo)
    writeFileSync(join(repo, '새 파일.txt'), 'a\nb\n')
    const v = await view.status(repo)
    if (!v.ok) throw new Error(v.message)
    expect(v.repo).toMatchObject({ branch: 'main', head: '', upstream: '', hasRemote: false, pushRemote: '', unpushedCount: 0 })
    expect(v.repo.unstaged).toEqual([{ code: '?', path: '새 파일.txt', oldPath: '', added: 2, deleted: 0, binary: false }])
    expect((await view.log(repo, 50)).commits).toEqual([])
  })

  it('네 구역: 수정됨 / add 됨 / commit 됨(푸시 전) / 푸시됨', async () => {
    const { repo } = makePair()
    commitFile(repo, 'app.txt', '하나\n둘 수정\n셋\n넷\n', '푸시 전 1')
    commitFile(repo, '로고.bin', 'a\u0000b', '푸시 전 2(바이너리)')
    // add 됨: 수정 + 이름 변경
    writeFileSync(join(repo, 'src/화면 목록.ts'), 'export const a = 2\nexport const b = 3\n')
    renameSync(join(repo, '옛 이름.txt'), join(repo, '새 이름.txt'))
    sh(repo, 'add', '-A')
    // 수정됨: 수정 + 추적 안 됨(한글·공백 이름, 바이너리) + 삭제
    writeFileSync(join(repo, 'app.txt'), '하나\n둘 수정\n셋\n넷\n다섯\n')
    mkdirSync(join(repo, '새 폴더'))
    writeFileSync(join(repo, '새 폴더', '메모 1.txt'), '한 줄\n두 줄\n세 줄\n')
    writeFileSync(join(repo, '그림.dat'), Buffer.from([1, 0, 2, 0]))
    rmSync(join(repo, '로고.bin'))

    const v = await view.status(repo)
    if (!v.ok) throw new Error(v.message)
    const r = v.repo
    expect(r).toMatchObject({ branch: 'main', detached: false, upstream: 'origin/main', upstreamGone: false, ahead: 2, behind: 0, hasRemote: true, unpushedCount: 2, filesTruncated: false })
    expect(r.staged).toEqual([
      { code: 'M', path: 'src/화면 목록.ts', oldPath: '', added: 2, deleted: 1, binary: false },
      { code: 'R', path: '새 이름.txt', oldPath: '옛 이름.txt', added: 0, deleted: 0, binary: false }
    ])
    const byPath = new Map(r.unstaged.map((f) => [f.path, f]))
    expect([...byPath.keys()].sort()).toEqual(['app.txt', '그림.dat', '로고.bin', '새 폴더/메모 1.txt'].sort())
    expect(byPath.get('app.txt')).toMatchObject({ code: 'M', added: 1, deleted: 0 })
    expect(byPath.get('로고.bin')).toMatchObject({ code: 'D', binary: true })
    expect(byPath.get('새 폴더/메모 1.txt')).toMatchObject({ code: '?', added: 3, deleted: 0, binary: false })
    expect(byPath.get('그림.dat')).toMatchObject({ code: '?', added: null, binary: true })
    expect(r.unpushed.map((c) => c.subject)).toEqual(['푸시 전 2(바이너리)', '푸시 전 1'])
    expect(r.pushed.map((c) => c.subject)).toEqual(['이름 바꿀 파일', '화면 목록 추가', '처음'])
    expect(r.pushed[0].refs).toContainEqual({ kind: 'remote', name: 'origin/main', current: false })
    expect(r.unpushed[0].refs).toContainEqual({ kind: 'branch', name: 'main', current: true })
  })

  it('추적 브랜치가 없으면 어느 원격에도 없는 커밋을 푸시 전으로 본다', async () => {
    const { repo } = makePair()
    sh(repo, 'checkout', '-q', '-b', '기능/새-화면')
    commitFile(repo, 'n.txt', 'n\n', '새 브랜치 커밋')
    const v = await view.status(repo)
    if (!v.ok) throw new Error(v.message)
    expect(v.repo).toMatchObject({ branch: '기능/새-화면', upstream: '', pushRemote: 'origin', unpushedCount: 1 })
    expect(v.repo.unpushed.map((c) => c.subject)).toEqual(['새 브랜치 커밋'])
    expect(v.repo.pushed.map((c) => c.subject)).toEqual(['이름 바꿀 파일', '화면 목록 추가', '처음'])
  })

  it('브랜치 위치가 바뀌면 refsKey 가 달라진다', async () => {
    const { repo } = makePair()
    const a = await view.status(repo)
    const again = await view.status(repo)
    commitFile(repo, 'x.txt', 'x\n', '하나 더')
    const b = await view.status(repo)
    if (!a.ok || !again.ok || !b.ok) throw new Error('status 실패')
    expect(again.repo.refsKey).toBe(a.repo.refsKey)
    expect(b.repo.refsKey).not.toBe(a.repo.refsKey)
  })
})

describe('log', () => {
  it('분기·머지·받을 커밋을 부모와 함께 읽고 푸시 상태를 나눈다', async () => {
    const { repo, remote } = makePair()
    // 다른 사람이 원격에 올린 커밋(받을 것)
    const other = tmp('kiri-gv-other-')
    execFileSync('git', ['clone', '-q', remote, other])
    initRepoConfig(other)
    commitFile(other, '남의 것.txt', 'x\n', '남이 올린 커밋')
    sh(other, 'push', '-q')
    // 내 쪽: 기능 브랜치를 만들어 머지(푸시 전), 태그
    sh(repo, 'checkout', '-q', '-b', 'feature/엑셀')
    commitFile(repo, 'excel.txt', 'e\n', '엑셀 내려받기')
    sh(repo, 'checkout', '-q', 'main')
    commitFile(repo, 'main.txt', 'm\n', '본선 작업')
    sh(repo, 'merge', '-q', '--no-ff', '-m', '기능 합침', 'feature/엑셀')
    sh(repo, 'tag', 'v1.0')
    sh(repo, 'fetch', '-q')

    const log = await view.log(repo, 50)
    expect(log).toMatchObject({ upstream: 'origin/main', hasRemote: true, hasMore: false })
    const by = new Map(log.commits.map((c) => [c.subject, c]))
    expect(by.size).toBe(7)
    const merge = by.get('기능 합침')
    expect(merge?.parents).toEqual([by.get('본선 작업')?.hash, by.get('엑셀 내려받기')?.hash])
    expect(merge?.refs).toEqual(expect.arrayContaining([{ kind: 'branch', name: 'main', current: true }, { kind: 'tag', name: 'v1.0', current: false }]))
    expect(by.get('엑셀 내려받기')?.refs).toContainEqual({ kind: 'branch', name: 'feature/엑셀', current: false })
    expect(by.get('남이 올린 커밋')?.refs).toContainEqual({ kind: 'remote', name: 'origin/main', current: false })
    expect(log.head).toBe(merge?.hash)

    const states = pushStates(log)
    const stateOf = (subject: string): string | undefined => states.get(by.get(subject)?.hash ?? '')
    expect(stateOf('기능 합침')).toBe('unpushed')
    expect(stateOf('본선 작업')).toBe('unpushed')
    expect(stateOf('엑셀 내려받기')).toBe('unpushed')
    expect(stateOf('남이 올린 커밋')).toBe('incoming')
    expect(stateOf('이름 바꿀 파일')).toBe('pushed')
    expect(stateOf('처음')).toBe('pushed')
    expect(log.commits[pushBoundaryIndex(log.commits, log.head, states)].subject).toBe('이름 바꿀 파일')

    const status = await view.status(repo)
    expect(status.ok && [status.repo.ahead, status.repo.behind]).toEqual([3, 1])
  })

  it('limit 만큼만 읽고 더 있는지 알려 준다', async () => {
    const { repo } = makePair()
    const two = await view.log(repo, 2)
    expect(two.commits.map((c) => c.subject)).toEqual(['이름 바꿀 파일', '화면 목록 추가'])
    expect(two.hasMore).toBe(true)
    expect((await view.log(repo, 3)).hasMore).toBe(false)
  })
})

function initRepoConfig(dir: string): void {
  sh(dir, 'config', 'core.autocrlf', 'false')
  sh(dir, 'config', 'user.name', '다른 사람')
  sh(dir, 'config', 'user.email', 'o@example.com')
  sh(dir, 'config', 'commit.gpgsign', 'false')
}

describe('commit / diff', () => {
  it('커밋의 메시지와 바뀐 파일(이름 변경, 바이너리, 첫 커밋)을 읽는다', async () => {
    const { repo } = makePair()
    renameSync(join(repo, '옛 이름.txt'), join(repo, '새 이름.txt'))
    writeFileSync(join(repo, 'app.txt'), '하나\n둘 수정\n셋\n')
    writeFileSync(join(repo, '로고.bin'), Buffer.from([1, 0, 2]))
    sh(repo, 'add', '-A')
    sh(repo, 'commit', '-q', '-m', '여러 가지 변경', '-m', '본문 첫 줄\n본문 둘째 줄')
    const head = sh(repo, 'rev-parse', 'HEAD').trim()

    const d = await view.commit(repo, head)
    expect(d).toMatchObject({ hash: head, author: '테스트', email: 't@example.com', message: '여러 가지 변경\n\n본문 첫 줄\n본문 둘째 줄', filesTruncated: false })
    expect(d.parents).toHaveLength(1)
    expect(Math.abs(d.time - Date.now())).toBeLessThan(120000)
    expect(d.files).toEqual(expect.arrayContaining([
      { code: 'M', path: 'app.txt', oldPath: '', added: 1, deleted: 1, binary: false },
      { code: 'A', path: '로고.bin', oldPath: '', added: null, deleted: null, binary: true },
      { code: 'R', path: '새 이름.txt', oldPath: '옛 이름.txt', added: 0, deleted: 0, binary: false }
    ]))
    expect(d.files).toHaveLength(3)

    const fileDiff = await view.diff(repo, { kind: 'commit', hash: head, path: 'app.txt', oldPath: '' })
    expect(fileDiff.lines.filter((l) => l.kind !== 'hunk')).toEqual([
      { kind: 'ctx', text: '하나', oldNo: 1, newNo: 1 },
      { kind: 'del', text: '둘', oldNo: 2, newNo: null },
      { kind: 'add', text: '둘 수정', oldNo: null, newNo: 2 },
      { kind: 'ctx', text: '셋', oldNo: 3, newNo: 3 }
    ])
    expect((await view.diff(repo, { kind: 'commit', hash: head, path: '로고.bin', oldPath: '' })).binary).toBe(true)
    expect(await view.diff(repo, { kind: 'commit', hash: head, path: '새 이름.txt', oldPath: '옛 이름.txt' })).toMatchObject({ binary: false, lines: [], added: 0 })

    const root = sh(repo, 'rev-list', '--max-parents=0', 'HEAD').trim()
    const first = await view.commit(repo, root)
    expect(first.parents).toEqual([])
    expect(first.files).toEqual([{ code: 'A', path: 'app.txt', oldPath: '', added: 3, deleted: 0, binary: false }])
    const firstDiff = await view.diff(repo, { kind: 'commit', hash: root, path: 'app.txt', oldPath: '' })
    expect(firstDiff.lines.filter((l) => l.kind === 'add').map((l) => l.text)).toEqual(['하나', '둘', '셋'])
  })

  it('수정됨·add 됨·추적 안 되는 파일의 diff', async () => {
    const { repo } = makePair()
    writeFileSync(join(repo, 'src/화면 목록.ts'), 'export const a = 2\n')
    sh(repo, 'add', '-A')
    writeFileSync(join(repo, 'src/화면 목록.ts'), 'export const a = 2\nexport const b = 3\n')
    mkdirSync(join(repo, 'pages'))
    writeFileSync(join(repo, 'pages', '[id] 상세.vue'), '<template>\n</template>\n')

    const staged = await view.diff(repo, { kind: 'staged', path: 'src/화면 목록.ts', oldPath: '' })
    expect(staged.lines.filter((l) => l.kind !== 'hunk').map((l) => [l.kind, l.text])).toEqual([['del', 'export const a = 1'], ['add', 'export const a = 2']])
    const unstaged = await view.diff(repo, { kind: 'unstaged', path: 'src/화면 목록.ts' })
    expect(unstaged.lines.filter((l) => l.kind !== 'hunk').map((l) => [l.kind, l.text])).toEqual([['ctx', 'export const a = 2'], ['add', 'export const b = 3']])
    const untracked = await view.diff(repo, { kind: 'untracked', path: 'pages/[id] 상세.vue' })
    expect(untracked.lines.map((l) => l.text)).toEqual(['@@ -0,0 +1,2 @@', '<template>', '</template>'])
  })

  it('큰 diff 는 잘라서 주고 잘렸다고 표시한다', async () => {
    const { repo } = makePair()
    writeFileSync(join(repo, 'app.txt'), Array.from({ length: 6000 }, (_, i) => `줄 ${i}`).join('\n') + '\n')
    const d = await view.diff(repo, { kind: 'unstaged', path: 'app.txt' })
    expect(d.truncated).toBe(true)
    expect(d.lines).toHaveLength(3000)
    writeFileSync(join(repo, '큰 새 파일.txt'), Array.from({ length: 6000 }, (_, i) => `줄 ${i}`).join('\n') + '\n')
    const u = await view.diff(repo, { kind: 'untracked', path: '큰 새 파일.txt' })
    expect(u.truncated).toBe(true)
    expect(u.added).toBe(6000)
  })

  it('저장소 밖 경로와 이상한 해시는 거절한다', async () => {
    const { repo } = makePair()
    await expect(view.diff(repo, { kind: 'untracked', path: '../밖.txt' })).rejects.toThrow('잘못된 파일 경로')
    await expect(view.diff(repo, { kind: 'unstaged', path: 'C:\\Windows\\win.ini' })).rejects.toThrow('잘못된 파일 경로')
    await expect(view.diff(repo, { kind: 'commit', hash: '--output=x', path: 'app.txt', oldPath: '' })).rejects.toThrow('잘못된 요청')
    await expect(view.commit(repo, 'HEAD; echo')).rejects.toThrow('잘못된 커밋')
  })
})

describe('동작', () => {
  it('파일 단위 add / add 취소(대괄호·한글·공백 이름, 삭제한 파일, 이름 변경)', async () => {
    const { repo } = makePair()
    mkdirSync(join(repo, 'pages'))
    writeFileSync(join(repo, 'pages', '[id].vue'), 'a\n')
    writeFileSync(join(repo, 'pages', 'i.vue'), 'b\n')
    writeFileSync(join(repo, 'src/화면 목록.ts'), 'export const a = 9\n')
    rmSync(join(repo, 'app.txt'))

    // 대괄호는 패턴이 아니라 글자 그대로다: [id].vue 만 올라가고 i.vue 는 남는다
    expect(await view.act(repo, { type: 'stage', paths: ['pages/[id].vue', 'src/화면 목록.ts', 'app.txt'] })).toMatchObject({ ok: true })
    let v = await view.status(repo)
    if (!v.ok) throw new Error(v.message)
    expect(v.repo.staged.map((f) => [f.code, f.path]).sort()).toEqual([['A', 'pages/[id].vue'], ['D', 'app.txt'], ['M', 'src/화면 목록.ts']].sort())
    expect(v.repo.unstaged.map((f) => f.path)).toEqual(['pages/i.vue'])

    expect(await view.act(repo, { type: 'unstage', paths: ['pages/[id].vue', 'app.txt'] })).toMatchObject({ ok: true })
    v = await view.status(repo)
    if (!v.ok) throw new Error(v.message)
    expect(v.repo.staged.map((f) => f.path)).toEqual(['src/화면 목록.ts'])
    expect(v.repo.unstaged.map((f) => [f.code, f.path]).sort()).toEqual([['?', 'pages/[id].vue'], ['?', 'pages/i.vue'], ['D', 'app.txt']].sort())

    // 이름 변경은 두 경로를 함께 되돌린다
    renameSync(join(repo, '옛 이름.txt'), join(repo, '새 이름.txt'))
    expect(await view.act(repo, { type: 'stageAll' })).toMatchObject({ ok: true })
    v = await view.status(repo)
    expect(v.ok && v.repo.staged.find((f) => f.code === 'R')).toMatchObject({ path: '새 이름.txt', oldPath: '옛 이름.txt' })
    expect(await view.act(repo, { type: 'unstage', paths: ['새 이름.txt', '옛 이름.txt'] })).toMatchObject({ ok: true })
    v = await view.status(repo)
    expect(v.ok && v.repo.staged.some((f) => f.path.includes('이름'))).toBe(false)

    expect(await view.act(repo, { type: 'unstageAll' })).toMatchObject({ ok: true })
    v = await view.status(repo)
    expect(v.ok && v.repo.staged).toEqual([])
    // 작업 폴더의 변경은 그대로 남아 있다
    expect(v.ok && v.repo.unstaged.length).toBe(6)
  })

  it('첫 커밋 전에도 add 취소가 된다', async () => {
    const repo = tmp('kiri-gv-new-')
    initRepo(repo)
    writeFileSync(join(repo, 'a.txt'), 'a\n')
    writeFileSync(join(repo, 'b.txt'), 'b\n')
    await view.act(repo, { type: 'stageAll' })
    expect(await view.act(repo, { type: 'unstage', paths: ['a.txt'] })).toMatchObject({ ok: true })
    let v = await view.status(repo)
    expect(v.ok && v.repo.staged.map((f) => f.path)).toEqual(['b.txt'])
    expect(await view.act(repo, { type: 'unstageAll' })).toMatchObject({ ok: true })
    v = await view.status(repo)
    expect(v.ok && [v.repo.staged.length, v.repo.unstaged.length]).toEqual([0, 2])
  })

  it('커밋: 여러 줄 메시지, 빈 메시지와 add 된 것이 없을 때의 실패', async () => {
    const { repo } = makePair()
    expect(await view.act(repo, { type: 'commit', message: '   ' })).toEqual({ ok: false, error: '커밋 메시지를 입력해 주세요.' })
    const nothing = await view.act(repo, { type: 'commit', message: '빈 커밋' })
    expect(nothing.ok).toBe(false)

    writeFileSync(join(repo, 'app.txt'), '바뀜\n')
    await view.act(repo, { type: 'stage', paths: ['app.txt'] })
    expect(await view.act(repo, { type: 'commit', message: 'fix: "따옴표" 와 #123 처리\n\n본문 줄' })).toMatchObject({ ok: true })
    expect(sh(repo, 'log', '-1', '--format=%B').trim()).toBe('fix: "따옴표" 와 #123 처리\n\n본문 줄')
    const v = await view.status(repo)
    expect(v.ok && [v.repo.ahead, v.repo.staged.length]).toEqual([1, 0])
  })

  it('push / fetch / pull --ff-only 를 로컬 원격으로 주고받는다', async () => {
    const { repo, remote } = makePair()
    commitFile(repo, 'p.txt', 'p\n', '올릴 커밋')
    expect(await view.act(repo, { type: 'push' })).toMatchObject({ ok: true })
    expect(sh(remote, 'log', '-1', '--format=%s', 'main').trim()).toBe('올릴 커밋')
    let v = await view.status(repo)
    expect(v.ok && [v.repo.ahead, v.repo.behind, v.repo.unpushedCount]).toEqual([0, 0, 0])

    const other = tmp('kiri-gv-other-')
    execFileSync('git', ['clone', '-q', remote, other])
    initRepoConfig(other)
    commitFile(other, 'o.txt', 'o\n', '남이 올린 커밋')
    sh(other, 'push', '-q')

    expect(await view.act(repo, { type: 'fetch' })).toMatchObject({ ok: true })
    v = await view.status(repo)
    expect(v.ok && [v.repo.ahead, v.repo.behind]).toEqual([0, 1])
    expect(await view.act(repo, { type: 'pull' })).toMatchObject({ ok: true })
    v = await view.status(repo)
    expect(v.ok && [v.repo.ahead, v.repo.behind]).toEqual([0, 0])
    expect(sh(repo, 'log', '-1', '--format=%s').trim()).toBe('남이 올린 커밋')
  })

  it('갈라진 상태의 pull 과 밀린 상태의 push 는 실패 문구를 그대로 돌려준다(저장소는 그대로)', async () => {
    const { repo, remote } = makePair()
    const other = tmp('kiri-gv-other-')
    execFileSync('git', ['clone', '-q', remote, other])
    initRepoConfig(other)
    commitFile(other, 'o.txt', 'o\n', '남이 올린 커밋')
    sh(other, 'push', '-q')
    commitFile(repo, 'mine.txt', 'm\n', '내 커밋')
    const before = sh(repo, 'rev-parse', 'HEAD').trim()

    const push = await view.act(repo, { type: 'push' })
    expect(push.ok).toBe(false)
    expect(!push.ok && push.error).toMatch(/rejected|fetch first|거부/)
    await view.act(repo, { type: 'fetch' })
    const pull = await view.act(repo, { type: 'pull' })
    expect(pull.ok).toBe(false)
    expect(!pull.ok && pull.error.length).toBeGreaterThan(0)
    expect(sh(repo, 'rev-parse', 'HEAD').trim()).toBe(before)
  })

  it('추적 브랜치가 없으면 같은 이름으로 처음 올리고 추적을 건다', async () => {
    const { repo, remote } = makePair()
    sh(repo, 'checkout', '-q', '-b', '기능/새-화면')
    commitFile(repo, 'n.txt', 'n\n', '새 브랜치 커밋')
    expect(await view.act(repo, { type: 'push' })).toMatchObject({ ok: true })
    expect(sh(remote, 'log', '-1', '--format=%s', '기능/새-화면').trim()).toBe('새 브랜치 커밋')
    const v = await view.status(repo)
    expect(v.ok && [v.repo.upstream, v.repo.ahead]).toEqual(['origin/기능/새-화면', 0])
  })

  it('닿지 않는 원격은 묻지 않고 실패한다', async () => {
    const { repo } = makePair()
    sh(repo, 'remote', 'set-url', 'origin', join(tmpdir(), 'kiri-없는-원격-zz'))
    const r = await view.act(repo, { type: 'fetch' })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error.length).toBeGreaterThan(0)
  })

  it('알 수 없는 동작과 잘못된 경로는 실패로 돌려준다', async () => {
    const { repo } = makePair()
    expect(await view.act(repo, { type: 'stage', paths: ['../x'] })).toEqual({ ok: false, error: '잘못된 파일 경로입니다.' })
    expect(await view.act(repo, { type: 'stage', paths: [] })).toMatchObject({ ok: false })
    expect(await view.act(repo, { type: 'reset-hard' } as never)).toEqual({ ok: false, error: '알 수 없는 동작입니다.' })
  })
})

describe('runGit', () => {
  it('출력 상한을 넘으면 던지거나(기본) 끊어서 돌려준다', async () => {
    const { repo } = makePair()
    await expect(runGit('git', repo, ['log', '--format=%H%n%B'], { maxBytes: 10 })).rejects.toThrow('출력이 너무 큽니다')
    const r = await runGit('git', repo, ['log', '--format=%H%n%B'], { maxBytes: 10, allowTruncate: true })
    expect(r.truncated).toBe(true)
    expect(Buffer.byteLength(r.stdout)).toBeLessThanOrEqual(10)
  })

  it('표준 입력으로 글을 넘긴다', async () => {
    const { repo } = makePair()
    const r = await runGit('git', repo, ['hash-object', '--stdin'], { input: '가나다\n' })
    expect(r.code).toBe(0)
    expect(r.stdout.trim()).toMatch(/^[0-9a-f]{40}$/)
  })
})
