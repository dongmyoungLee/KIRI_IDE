import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  CLAUDE_INSTALL_COMMAND, EMPTY_INSTALL, afterInstallStep, installCommand, installInput, parseVersion
} from '../src/shared/claudeInstall'
import { gitPresent, locateClaude, nativeBinDir, pathDirsOf, pathKey, prependPath } from '../src/main/claudeInstall'
import { findCommand } from '../src/main/todoExec'
import { SettingsStore } from '../src/main/settingsStore'
import { ClaudeService } from '../src/main/claudeService'

const EXTS = ['.com', '.exe', '.bat', '.cmd']
const SCRIPT = resolve(__dirname, '..', 'resources', 'claude-statusline.cjs')

describe('설치 명령', () => {
  it('공식 PowerShell 설치 명령을 쓰고, 테스트용 환경 변수로만 바꿀 수 있다', () => {
    expect(CLAUDE_INSTALL_COMMAND).toBe('irm https://claude.ai/install.ps1 | iex')
    expect(installCommand({})).toBe(CLAUDE_INSTALL_COMMAND)
    expect(installCommand({ KIRI_CLAUDE_INSTALL_CMD: '   ' })).toBe(CLAUDE_INSTALL_COMMAND)
    expect(installCommand({ KIRI_CLAUDE_INSTALL_CMD: ' node C:\\fake\\install.cjs ' })).toBe('node C:\\fake\\install.cjs')
  })

  it('설치 터미널 입력: 명령이 끝나거나 실패해도 셸을 닫는다', () => {
    expect(installInput(CLAUDE_INSTALL_COMMAND)).toBe('try { irm https://claude.ai/install.ps1 | iex } finally { exit }\r')
    expect(installInput('  ')).toBe('')
  })

  it('버전 출력의 첫 줄', () => {
    expect(parseVersion('\n2.1.211 (Claude Code)\r\nextra')).toBe('2.1.211 (Claude Code)')
    expect(parseVersion('')).toBe('')
  })
})

describe('locateClaude', () => {
  const files = new Set<string>()
  const exists = (p: string): boolean => files.has(p.toLowerCase())
  const native = 'C:\\Users\\A업체\\.local\\bin'
  beforeEach(() => files.clear())

  it('PATH 에 있으면 그것을 쓰고 PATH 를 고치지 않는다', () => {
    files.add('c:\\tools\\claude.cmd')
    files.add(`${native}\\claude.exe`.toLowerCase())
    expect(locateClaude('claude --dangerously-skip-permissions', { pathDirs: ['C:\\none', 'C:\\tools'], exts: EXTS, nativeDir: native, exists }))
      .toEqual({ path: 'C:\\tools\\claude.cmd', addDir: '' })
  })

  it('PATH 에 없고 네이티브 설치 폴더에 있으면 그 폴더를 PATH 에 덧붙이라고 알린다', () => {
    files.add(`${native}\\claude.exe`.toLowerCase())
    expect(locateClaude('claude', { pathDirs: ['C:\\none'], exts: EXTS, nativeDir: native, exists }))
      .toEqual({ path: `${native}\\claude.exe`, addDir: native })
  })

  it('어디에도 없으면 빈 값. 경로를 직접 적은 명령은 네이티브 폴더를 보지 않는다', () => {
    expect(locateClaude('claude', { pathDirs: ['C:\\none'], exts: EXTS, nativeDir: native, exists })).toEqual({ path: '', addDir: '' })
    files.add(`${native}\\claude.exe`.toLowerCase())
    expect(locateClaude('D:\\x\\claude', { pathDirs: [], exts: EXTS, nativeDir: native, exists })).toEqual({ path: '', addDir: '' })
    expect(locateClaude('', { pathDirs: [], exts: EXTS, nativeDir: native, exists })).toEqual({ path: '', addDir: '' })
  })

  it('네이티브 설치 폴더: 기본은 홈의 .local\\bin, 테스트용 재정의가 있으면 그 폴더', () => {
    expect(nativeBinDir({}, 'C:\\Users\\A업체')).toBe('C:\\Users\\A업체\\.local\\bin')
    expect(nativeBinDir({ KIRI_CLAUDE_NATIVE_DIR: 'C:\\KIRI-demo\\fake-bin' }, 'C:\\Users\\A업체')).toBe('C:\\KIRI-demo\\fake-bin')
  })
})

describe('prependPath', () => {
  it('실제 키 이름(Path)을 찾아 맨 앞에 한 번만 덧붙인다', () => {
    const env: Record<string, string | undefined> = { Path: 'C:\\Windows;C:\\tools' }
    expect(pathKey(env)).toBe('Path')
    expect(prependPath(env, 'C:\\Users\\A업체\\.local\\bin')).toBe(true)
    expect(env.Path).toBe('C:\\Users\\A업체\\.local\\bin;C:\\Windows;C:\\tools')
    expect(prependPath(env, 'c:\\users\\a업체\\.local\\bin\\')).toBe(false)
    expect(pathDirsOf(env)).toHaveLength(3)
    expect('PATH' in env).toBe(false)
  })

  it('PATH 가 없으면 새로 만든다', () => {
    const env: Record<string, string | undefined> = {}
    expect(prependPath(env, 'C:\\b')).toBe(true)
    expect(env.PATH).toBe('C:\\b')
  })
})

describe('gitPresent', () => {
  it('설정의 git, PATH, 기본 설치 위치 가운데 하나라도 있으면 있다', () => {
    const has = (set: string[]) => (p: string): boolean => set.includes(p)
    expect(gitPresent({ PATH: '' }, 'D:\\git\\git.exe', has(['D:\\git\\git.exe']))).toBe(true)
    expect(gitPresent({ PATH: 'C:\\g', PATHEXT: '.exe' }, '', has(['C:\\g\\git.exe']))).toBe(true)
    expect(gitPresent({ PATH: '', ProgramFiles: 'C:\\PF' }, '', has(['C:\\PF\\Git\\cmd\\git.exe']))).toBe(true)
    expect(gitPresent({ PATH: '', ProgramFiles: 'C:\\PF' }, '', has([]))).toBe(false)
  })
})

describe('afterInstallStep', () => {
  it('계정이 없으면 계정 추가, 현재 계정이 로그인 안 됐으면 그 계정 로그인, 로그인돼 있으면 없음', () => {
    expect(afterInstallStep({ visible: [], active: 'default' })).toEqual({ kind: 'add' })
    expect(afterInstallStep({ visible: [{ id: 'acc-aaaaaa', auth: { state: 'out' } }], active: 'acc-aaaaaa' })).toEqual({ kind: 'login', id: 'acc-aaaaaa' })
    expect(afterInstallStep({ visible: [{ id: 'acc-aaaaaa', auth: null }], active: 'acc-aaaaaa' })).toEqual({ kind: 'login', id: 'acc-aaaaaa' })
    expect(afterInstallStep({ visible: [{ id: 'acc-aaaaaa', auth: { state: 'error' } }], active: 'acc-aaaaaa' })).toEqual({ kind: 'login', id: 'acc-aaaaaa' })
    expect(afterInstallStep({ visible: [{ id: 'default', auth: { state: 'in' } }], active: 'default' })).toEqual({ kind: 'none' })
    // 현재 계정이 숨은 기본 계정이면 보이는 첫 계정으로
    expect(afterInstallStep({ visible: [{ id: 'acc-bbbbbb', auth: { state: 'out' } }], active: 'default' })).toEqual({ kind: 'login', id: 'acc-bbbbbb' })
  })
})

describe('ClaudeService 의 설치 여부', () => {
  let root: string
  let store: SettingsStore
  let services: ClaudeService[]
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'kiri-install-'))
    mkdirSync(join(root, 'base'), { recursive: true })
    store = new SettingsStore(join(root, 'settings.json'))
    services = []
  })
  afterEach(() => { for (const s of services) s.dispose() })

  function make(env: Record<string, string | undefined>, extra: Partial<ConstructorParameters<typeof ClaudeService>[0]> = {}): ClaudeService {
    const s = new ClaudeService({
      store, userData: join(root, 'ud'), scriptSource: SCRIPT, onChange: () => undefined, env: () => env, autoProbe: false,
      // 실제 PATH 의 claude 를 찾지 않게 이 환경의 PATH 에서만 찾는다
      detect: (name) => findCommand(name, { pathDirs: pathDirsOf(env), exts: EXTS, exists: existsSync }),
      hasGit: () => true, ...extra
    })
    services.push(s)
    return s
  }

  it('어디에도 없으면 installed=false 이고, 계정 명령은 설치 안내 문구로 실패한다', async () => {
    const env = { PATH: join(root, 'empty'), KIRI_CLAUDE_HOME: join(root, 'base'), KIRI_CLAUDE_NATIVE_DIR: join(root, 'native') }
    const s = make(env)
    store.update({ terminal: { claudeCommand: 'claude' } })
    s.relocate()
    expect(s.state().install).toMatchObject({ installed: false, path: '', addedToPath: false })
    expect(s.state().install.checkedAt).not.toBeNull()
    await s.refresh('default')
    expect(s.state().accounts[0].auth).toMatchObject({ state: 'error', error: expect.stringContaining('Claude Code 가 설치되어 있지 않습니다') })
  })

  it('네이티브 설치 폴더에서 찾으면 그 폴더를 PATH 에 덧붙이고, checkInstall 이 버전을 읽는다', async () => {
    const native = join(root, 'native')
    mkdirSync(native, { recursive: true })
    // 가짜 claude: --version 에 버전을 찍는다
    writeFileSync(join(native, 'claude.cmd'), '@echo off\r\necho 9.9.9 (Claude Code)\r\n')
    const env: Record<string, string | undefined> = {
      ...process.env, PATH: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'), PATHEXT: '.exe;.cmd', KIRI_CLAUDE_HOME: join(root, 'base'), KIRI_CLAUDE_NATIVE_DIR: native
    }
    for (const k of Object.keys(env)) if (k !== 'PATH' && k.toUpperCase() === 'PATH') delete env[k]
    store.update({ terminal: { claudeCommand: 'claude' } })
    const added: string[] = []
    const s = make(env, { addToPath: (dir) => { added.push(dir); return prependPath(env, dir) } })
    expect(added).toEqual([native])
    expect(s.state().install).toMatchObject({ installed: true, path: join(native, 'claude.cmd'), addedToPath: true })
    expect(String(env.PATH).split(';')[0]).toBe(native)
    const r = await s.checkInstall()
    expect(r).toMatchObject({ installed: true, version: '9.9.9 (Claude Code)', checking: false })
    expect(s.state().install.version).toBe('9.9.9 (Claude Code)')
  })

  it('설치 전에는 없다가 설치 뒤 재확인하면 있다(앱을 다시 켜지 않아도)', async () => {
    const native = join(root, 'native')
    const env: Record<string, string | undefined> = { PATH: join(root, 'empty'), PATHEXT: '.EXE;.CMD', KIRI_CLAUDE_HOME: join(root, 'base'), KIRI_CLAUDE_NATIVE_DIR: native }
    store.update({ terminal: { claudeCommand: 'claude' } })
    const s = make(env, { addToPath: (dir) => prependPath(env, dir) })
    expect(s.state().install.installed).toBe(false)
    mkdirSync(native, { recursive: true })
    writeFileSync(join(native, 'claude.cmd'), '@echo off\r\necho 1.0.0 (Claude Code)\r\n')
    const r = await s.checkInstall()
    expect(r.installed).toBe(true)
    expect(r.addedToPath).toBe(true)
    expect(String(env.PATH).split(';')[0]).toBe(native)
  })

  it('Git for Windows 가 없으면 알린다', () => {
    const s = make({ PATH: '', KIRI_CLAUDE_HOME: join(root, 'base'), KIRI_CLAUDE_NATIVE_DIR: join(root, 'native') }, { hasGit: () => false })
    expect(s.state().install.gitMissing).toBe(true)
    expect(EMPTY_INSTALL.checkedAt).toBeNull()
  })
})
