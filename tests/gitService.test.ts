import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { currentBranch, listBranches } from '../src/main/gitService'

describe('listBranches', () => {
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })

  it('git 실행 파일이 비어 있으면 오류', async () => {
    await expect(listBranches('', 'C:\\x')).rejects.toThrow('git 실행 파일 경로가 설정되지 않았습니다. 설정에서 지정해 주세요.')
  })
  it('폴더가 없거나 폴더가 아니면 git 을 실행하지 않고 오류', async () => {
    const base = mkdtempSync(join(tmpdir(), 'siide-git-'))
    const missing = join(base, '없는 폴더')
    await expect(listBranches('git', missing)).rejects.toThrow(`폴더를 찾지 못했습니다: ${missing}`)
    const file = join(base, 'file.txt')
    writeFileSync(file, 'x')
    await expect(listBranches('git', file)).rejects.toThrow(`폴더를 찾지 못했습니다: ${file}`)
    await expect(listBranches('git', '  ')).rejects.toThrow('폴더를 찾지 못했습니다')
  })
  it('git 저장소가 아닌 폴더는 저장소가 아니라는 오류', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'siide-git-'))
    await expect(listBranches('git', dir)).rejects.toThrow(`git 저장소가 아닙니다: ${dir}`)
  })
  it('현재 브랜치, 로컬, 원격에만 있는 브랜치 순으로 돌려주고 원격 이름은 합친다', async () => {
    const base = mkdtempSync(join(tmpdir(), 'siide-git-'))
    const origin = join(base, 'origin')
    const work = join(base, 'work')
    execFileSync('git', ['init', '-q', '-b', 'main', origin])
    git(origin, 'config', 'user.name', '김개발')
    git(origin, 'config', 'user.email', 'dev@example.com')
    writeFileSync(join(origin, 'a.txt'), 'a')
    git(origin, 'add', '-A')
    git(origin, 'commit', '-q', '-m', '처음')
    git(origin, 'branch', 'a-dev')
    git(origin, 'branch', 'feature/원격만')
    execFileSync('git', ['clone', '-q', origin, work])
    git(work, 'checkout', '-q', '-b', 'a-dev', 'origin/a-dev')
    git(work, 'branch', 'local-only')
    const list = await listBranches('git', work)
    expect(list.map((b) => b.name)).toEqual(['a-dev', 'local-only', 'main', 'feature/원격만'])
    expect(list[0]).toMatchObject({ current: true, local: true, remote: true })
    expect(list.find((b) => b.name === 'local-only')).toMatchObject({ current: false, local: true, remote: false })
    expect(list.find((b) => b.name === 'feature/원격만')).toMatchObject({ current: false, local: false, remote: true })
    expect(list.every((b) => b.committedAt > 0)).toBe(true)
    expect(list.some((b) => b.name === 'HEAD')).toBe(false)
  })
})

describe('currentBranch', () => {
  const git = (cwd: string, ...args: string[]): void => { execFileSync('git', args, { cwd, windowsHide: true, stdio: 'ignore' }) }
  it('저장소의 현재 브랜치 이름', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'siide-git-'))
    git(dir, 'init', '-q')
    git(dir, 'checkout', '-q', '-b', 'client-a-dev')
    expect(await currentBranch('git', dir)).toBe('client-a-dev')
  })
  it('분리된 HEAD 는 빈 문자열', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'siide-git-'))
    git(dir, 'init', '-q')
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'init')
    git(dir, 'checkout', '-q', '--detach')
    expect(await currentBranch('git', dir)).toBe('')
  })
  it('저장소가 아니거나 폴더가 없거나 git 경로가 비면 null', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'siide-git-'))
    expect(await currentBranch('git', join(dir, '없는 폴더'))).toBeNull()
    expect(await currentBranch('', dir)).toBeNull()
    expect(await currentBranch('git', '')).toBeNull()
  })
})
