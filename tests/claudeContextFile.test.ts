import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ClientProfile, ServiceConfig } from '../src/shared/client'
import { contextFilePath, createClaudeContextWriter } from '../src/main/claudeContextFile'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kiri-context-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function service(path: string, branch: string): ServiceConfig {
  return { path, branch, command: 'npm run dev', cwd: '.', url: '' }
}
const profile: ClientProfile = { backend: service('C:\\work\\shared-be', 'client-a'), frontend: service('C:\\work\\a-fe', 'client-a-fe'), favorite: false }

function writer(userData: string, branches: Record<string, string | null | Error>, profiles: Record<string, ClientProfile> = { 'A업체': profile }) {
  return createClaudeContextWriter({
    userData,
    profileOf: (client) => profiles[client] ?? null,
    currentBranch: async (repo) => {
      const b = branches[repo]
      if (b instanceof Error) throw b
      return b ?? null
    },
    dumpDir: (client) => `D:\\data\\${client}\\db`
  })
}

describe('createClaudeContextWriter', () => {
  it('앱 설정 폴더의 claude-context 아래에 업체 이름으로 글 파일을 쓴다(실제 브랜치 포함)', async () => {
    const userData = tempDir()
    const file = await writer(userData, { 'C:\\work\\shared-be': 'client-b', 'C:\\work\\a-fe': 'client-a-fe' })('A업체')
    expect(file).toBe(join(userData, 'claude-context', 'A업체.md'))
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('- 백엔드: C:\\work\\shared-be (프로필 브랜치 client-a, 지금 실제 브랜치 client-b — 서로 다르다.')
    expect(text).toContain('- 프론트엔드: C:\\work\\a-fe (브랜치 client-a-fe)')
    expect(text).toContain('- DB 덤프 폴더: D:\\data\\A업체\\db')
    expect(text).toContain('세션을 시작하면 먼저 이 환경')
  })
  it('할 일용 글은 다른 파일에 쓰고 "먼저 알리고 기다린다"는 지시가 없다', async () => {
    const userData = tempDir()
    const file = await writer(userData, {})('A업체', 'todo')
    expect(file).toBe(join(userData, 'claude-context', 'A업체.todo.md'))
    expect(readFileSync(file, 'utf8')).not.toContain('세션을 시작하면 먼저 이 환경')
  })
  it('브랜치 조회가 실패하면 그 줄만 생략하고 글은 쓴다', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const userData = tempDir()
    const file = await writer(userData, { 'C:\\work\\shared-be': new Error('git 없음'), 'C:\\work\\a-fe': null })('A업체')
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('- 백엔드: C:\\work\\shared-be (브랜치 client-a)')
    expect(text).toContain('- 프론트엔드: C:\\work\\a-fe (브랜치 client-a-fe)')
    expect(errors).toHaveBeenCalled()
  })
  it('다시 부르면 지금 상태로 새로 쓴다', async () => {
    const userData = tempDir()
    const branches: Record<string, string | null> = { 'C:\\work\\shared-be': 'client-a' }
    const write = writer(userData, branches)
    const file = await write('A업체')
    expect(readFileSync(file, 'utf8')).toContain('(브랜치 client-a)')
    branches['C:\\work\\shared-be'] = 'client-c'
    await write('A업체')
    expect(readFileSync(file, 'utf8')).toContain('지금 실제 브랜치 client-c')
  })
  it('업체 이름의 금지 문자는 _ 로 바꾼 파일 이름을 쓴다', () => {
    expect(contextFilePath('C:\\ud', 'a/b:c')).toBe(join('C:\\ud', 'claude-context', 'a_b_c.md'))
    expect(contextFilePath('C:\\ud', 'A업체', 'todo')).toBe(join('C:\\ud', 'claude-context', 'A업체.todo.md'))
  })
  it('데이터 폴더가 있으면 업체 폴더 안 claude 폴더에 쓴다', async () => {
    const userData = tempDir()
    const dataDir = tempDir()
    const write = createClaudeContextWriter({
      userData, dataDir: () => dataDir, profileOf: () => profile, currentBranch: async () => null, dumpDir: () => ''
    })
    expect(await write('A업체')).toBe(join(dataDir, 'A업체', 'claude', 'context.md'))
    expect(await write('A업체', 'todo')).toBe(join(dataDir, 'A업체', 'claude', 'todo-context.md'))
    expect(existsSync(join(userData, 'claude-context'))).toBe(false)
    expect(contextFilePath('C:\\ud', 'a/b', 'tab', 'D:\\data')).toBe(join('D:\\data', 'a_b', 'claude', 'context.md'))
  })
  it('프로필이 없는 업체는 쓰지 않고 빈 문자열을 돌려준다', async () => {
    const userData = tempDir()
    expect(await writer(userData, {})('없는업체')).toBe('')
    expect(existsSync(join(userData, 'claude-context'))).toBe(false)
  })
  it('쓰지 못하면 빈 문자열을 돌려주고 오류를 남긴다(옵션 없이 띄운다)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const userData = tempDir()
    // claude-context 자리에 파일이 있어 폴더를 만들 수 없다
    writeFileSync(join(userData, 'claude-context'), 'x')
    expect(await writer(userData, {})('A업체')).toBe('')
    expect(errors).toHaveBeenCalled()
  })
})
