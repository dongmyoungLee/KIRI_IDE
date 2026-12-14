import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGitOps } from '../src/main/gitSwitch'
import { findStash, stashLabel } from '../src/shared/switch'

const ops = createGitOps(() => 'git')
const made: string[] = []

function sh(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, '-c', 'user.name=테스트', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' })
}

/** 브랜치 main, client-a, client-b 가 있는 임시 저장소. client-b 는 package.json 이 다르다. */
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kiri-git-'))
  made.push(dir)
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  execFileSync('git', ['-C', dir, 'config', 'core.autocrlf', 'false'])
  writeFileSync(join(dir, 'app.txt'), 'main\n')
  writeFileSync(join(dir, 'package.json'), '{"name":"x","version":"1.0.0"}\n')
  sh(dir, 'add', '-A')
  sh(dir, 'commit', '-q', '-m', '처음')
  sh(dir, 'branch', 'client-a')
  sh(dir, 'checkout', '-q', '-b', 'client-b')
  writeFileSync(join(dir, 'app.txt'), 'b 업체\n')
  writeFileSync(join(dir, 'package.json'), '{"name":"x","version":"2.0.0"}\n')
  sh(dir, 'commit', '-q', '-am', 'b 업체 변경')
  sh(dir, 'checkout', '-q', 'client-a')
  return dir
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

describe('gitSwitch (실제 git, 임시 저장소)', () => {
  it('현재 브랜치와 커밋을 읽는다', async () => {
    const repo = makeRepo()
    expect(await ops.currentBranch(repo)).toBe('client-a')
    expect(await ops.headHash(repo)).toMatch(/^[0-9a-f]{40}$/)
  })

  it('저장소가 아니면 던진다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kiri-git-'))
    made.push(dir)
    await expect(ops.currentBranch(dir)).rejects.toThrow('git 저장소를 읽지 못했습니다')
  })

  it('git 경로가 비어 있으면 설정 안내를 던진다', async () => {
    await expect(createGitOps(() => '').currentBranch('C:\\x')).rejects.toThrow('git 실행 파일 경로가 설정되지 않았습니다')
  })

  it('수정한 파일과 새 파일을 센다', async () => {
    const repo = makeRepo()
    expect(await ops.dirtyCount(repo)).toBe(0)
    writeFileSync(join(repo, 'app.txt'), '고침\n')
    writeFileSync(join(repo, '새 파일.txt'), '새로 만듦\n')
    expect(await ops.dirtyCount(repo)).toBe(2)
  })

  it('이름표를 붙여 새 파일까지 보관하고, 해시로 다시 꺼낸다', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, 'app.txt'), '고침\n')
    writeFileSync(join(repo, '새 파일.txt'), '새로 만듦\n')
    const label = stashLabel('A업체', new Date(2026, 11, 3, 14, 0, 0))
    const hash = await ops.stashPush(repo, label)
    expect(hash).toMatch(/^[0-9a-f]{40}$/)
    expect(await ops.dirtyCount(repo)).toBe(0)
    expect(existsSync(join(repo, '새 파일.txt'))).toBe(false)
    const list = await ops.stashList(repo)
    expect(list).toHaveLength(1)
    expect(list[0].subject).toBe(`On client-a: ${label}`)
    expect(findStash(list, 'A업체')?.hash).toBe(hash)

    expect(await ops.stashPop(repo, hash ?? '')).toEqual({ ok: true })
    expect(readFileSync(join(repo, 'app.txt'), 'utf8')).toBe('고침\n')
    expect(readFileSync(join(repo, '새 파일.txt'), 'utf8')).toBe('새로 만듦\n')
    expect(await ops.stashList(repo)).toEqual([])
  })

  it('보관할 것이 없으면 null', async () => {
    const repo = makeRepo()
    expect(await ops.stashPush(repo, stashLabel('A업체', new Date()))).toBeNull()
    expect(await ops.stashList(repo)).toEqual([])
  })

  it('여러 업체의 보관분 중 그 업체 것만 꺼낸다(맨 위가 아니어도)', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, 'a.txt'), 'A 것\n')
    const a = await ops.stashPush(repo, stashLabel('A업체', new Date(2026, 11, 3, 14, 0, 0)))
    writeFileSync(join(repo, 'b.txt'), 'B 것\n')
    await ops.stashPush(repo, stashLabel('B업체', new Date(2026, 11, 3, 15, 0, 0)))
    const found = findStash(await ops.stashList(repo), 'A업체')
    expect(found?.hash).toBe(a)
    expect(found?.index).toBe(1)
    expect(await ops.stashPop(repo, found?.hash ?? '')).toEqual({ ok: true })
    expect(existsSync(join(repo, 'a.txt'))).toBe(true)
    expect(existsSync(join(repo, 'b.txt'))).toBe(false)
    const left = await ops.stashList(repo)
    expect(left).toHaveLength(1)
    expect(findStash(left, 'B업체')).not.toBeNull()
  })

  it('없는 해시를 꺼내려 하면 실패 결과', async () => {
    const repo = makeRepo()
    expect(await ops.stashPop(repo, 'deadbeef')).toEqual({ ok: false, conflicts: [], message: '보관분을 찾지 못했습니다.' })
  })

  it('충돌이 나면 충돌 파일을 알려 주고 보관분은 남긴다', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, 'app.txt'), '보관할 수정\n')
    const hash = await ops.stashPush(repo, stashLabel('A업체', new Date()))
    writeFileSync(join(repo, 'app.txt'), '그 사이 커밋된 다른 수정\n')
    sh(repo, 'commit', '-q', '-am', '같은 줄을 고침')
    const r = await ops.stashPop(repo, hash ?? '')
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.conflicts).toEqual(['app.txt'])
      expect(r.message).not.toBe('')
    }
    expect(await ops.stashList(repo)).toHaveLength(1)
  })

  it('로컬 브랜치로 전환한다', async () => {
    const repo = makeRepo()
    expect(await ops.checkout(repo, 'client-b')).toBe('switched')
    expect(await ops.currentBranch(repo)).toBe('client-b')
    expect(readFileSync(join(repo, 'package.json'), 'utf8')).toContain('2.0.0')
  })

  it('로컬에 없고 origin 에만 있으면 추적 브랜치를 만든다(fetch 없이)', async () => {
    const origin = makeRepo()
    const clone = mkdtempSync(join(tmpdir(), 'kiri-git-'))
    made.push(clone)
    execFileSync('git', ['clone', '-q', origin, clone])
    expect(await ops.currentBranch(clone)).toBe('client-a')
    expect(await ops.checkout(clone, 'client-b')).toBe('tracked')
    expect(await ops.currentBranch(clone)).toBe('client-b')
    expect(sh(clone, 'rev-parse', '--abbrev-ref', 'client-b@{upstream}').trim()).toBe('origin/client-b')
  })

  it('어디에도 없는 브랜치는 던진다', async () => {
    const repo = makeRepo()
    await expect(ops.checkout(repo, '없는-브랜치')).rejects.toThrow('없는-브랜치 브랜치를 찾지 못했습니다')
    expect(await ops.currentBranch(repo)).toBe('client-a')
  })

  it('- 로 시작하는 브랜치 이름은 git 에 넘기지 않는다', async () => {
    const repo = makeRepo()
    await expect(ops.checkout(repo, '--orphan')).rejects.toThrow('브랜치 이름이 올바르지 않습니다')
  })

  it('전환을 막는 변경이 있으면 오류 출력을 붙여 던지고 브랜치는 그대로다', async () => {
    const repo = makeRepo()
    writeFileSync(join(repo, 'app.txt'), '커밋 안 한 수정\n')
    await expect(ops.checkout(repo, 'client-b')).rejects.toThrow('client-b 브랜치로 전환하지 못했습니다')
    expect(await ops.currentBranch(repo)).toBe('client-a')
  })

  it('되돌리기: 브랜치 이름이나 커밋(분리된 HEAD)으로 돌아간다', async () => {
    const repo = makeRepo()
    const hash = await ops.headHash(repo)
    await ops.checkout(repo, 'client-b')
    await ops.checkoutRef(repo, 'client-a', false)
    expect(await ops.currentBranch(repo)).toBe('client-a')
    await ops.checkout(repo, 'client-b')
    await ops.checkoutRef(repo, hash, true)
    expect(await ops.currentBranch(repo)).toBe('')
    expect(await ops.headHash(repo)).toBe(hash)
  })
})
