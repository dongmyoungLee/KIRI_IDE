import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ClaudeState } from '../src/shared/claudeAccount'
import { SettingsStore } from '../src/main/settingsStore'
import { ClaudeService } from '../src/main/claudeService'
import { claudeBaseDir, pathKind, prepareAccountHome, readStatusLineCommand, sessionExists } from '../src/main/claudeHome'
import { isPidAlive as pidAlive } from '../src/main/processTree'

// 실제 claude 와 실제 ~/.claude 는 쓰지 않는다: 가짜 실행 파일과 임시 폴더의 가짜 "기본 폴더"로 확인한다.
const FAKE = resolve(__dirname, 'fixtures', 'fakeClaude.cjs')
const SCRIPT = resolve(__dirname, '..', 'resources', 'claude-statusline.cjs')
const SID = '11111111-2222-4333-8444-555555555555'

let root: string
let base: string
let userData: string
let fakeDir: string

/** 폴더 안의 모든 파일(링크는 따라가지 않는다)의 경로·내용 해시 */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (d: string, rel: string): void => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name)
      const r = rel === '' ? name : `${rel}/${name}`
      const st = lstatSync(p)
      if (st.isDirectory()) {
        out[`${r}/`] = 'dir'
        walk(p, r)
      } else {
        out[r] = createHash('sha256').update(readFileSync(p)).digest('hex')
      }
    }
  }
  walk(dir, '')
  return out
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kiri-claude-'))
  base = join(root, '기본 폴더 .claude')
  userData = join(root, 'userdata')
  fakeDir = join(root, 'fake')
  for (const d of ['projects/C--work-be', 'plugins', 'skills/내 스킬', 'sessions', 'cache']) mkdirSync(join(base, d), { recursive: true })
  writeFileSync(join(base, 'projects/C--work-be', `${SID}.jsonl`), '{"type":"user"}\n')
  writeFileSync(join(base, 'history.jsonl'), '{"display":"안녕"}\n')
  writeFileSync(join(base, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'node -e "console.log(\'ORIG\')"' }, theme: 'dark' }))
  writeFileSync(join(base, '.credentials.json'), '{"secret":"기본 계정의 자격 증명"}')
  writeFileSync(join(base, '.claude.json'), '{"oauthAccount":{"emailAddress":"dev@example.com"}}')
  mkdirSync(userData, { recursive: true })
})

describe('claudeBaseDir', () => {
  it('기본은 홈 폴더의 .claude, 검증용 재정의가 있으면 그 폴더', () => {
    expect(claudeBaseDir({}, 'C:\\Users\\dev')).toEqual({ dir: 'C:\\Users\\dev\\.claude', overridden: false })
    expect(claudeBaseDir({ KIRI_CLAUDE_HOME: ' C:\\fake\\home ' }, 'C:\\Users\\dev')).toEqual({ dir: 'C:\\fake\\home', overridden: true })
  })
})

describe('prepareAccountHome', () => {
  it('공유 폴더는 기본 폴더를 가리키는 정션, history.jsonl 은 하드 링크, 설정 파일은 복사로 만든다', () => {
    const before = snapshot(base)
    const home = join(userData, 'claude-accounts', 'acc-aaaaaa', 'home')
    const report = prepareAccountHome(base, home)

    expect(report.made).toEqual(['projects', 'plugins', 'skills', 'history.jsonl', 'settings.json'])
    expect(report.failed).toEqual([])
    expect(report.projectsShared).toBe(true)
    expect(report.missing).toContain('todos')
    // 정션: 링크이고, 가짜 기본 폴더의 같은 이름을 가리킨다
    for (const name of ['projects', 'plugins', 'skills']) {
      expect(lstatSync(join(home, name)).isSymbolicLink(), name).toBe(true)
      expect(realpathSync(join(home, name)).toLowerCase()).toBe(realpathSync(join(base, name)).toLowerCase())
    }
    expect(existsSync(join(home, 'projects', 'C--work-be', `${SID}.jsonl`))).toBe(true)
    // 하드 링크: 같은 파일(링크 수 2)
    expect(statSync(join(home, 'history.jsonl')).nlink).toBe(2)
    expect(statSync(join(home, 'history.jsonl')).ino).toBe(statSync(join(base, 'history.jsonl')).ino)
    // 복사: 내용은 같고 서로 다른 파일
    expect(readFileSync(join(home, 'settings.json'), 'utf8')).toBe(readFileSync(join(base, 'settings.json'), 'utf8'))
    expect(statSync(join(home, 'settings.json')).nlink).toBe(1)
    // 자격 증명과 계정별 항목은 옮기지 않는다
    expect(readdirSync(home).sort()).toEqual(['history.jsonl', 'plugins', 'projects', 'settings.json', 'skills'])
    // 기본 폴더는 그대로다(새 폴더도 생기지 않는다)
    expect(snapshot(base)).toEqual(before)
  })

  it('기본 폴더에 projects 가 없으면 만들지 않고 공유 없이 진행한다', () => {
    const empty = join(root, 'empty-base')
    mkdirSync(empty)
    const report = prepareAccountHome(empty, join(userData, 'h'))
    expect(report).toMatchObject({ made: [], failed: [], projectsShared: false })
    expect(readdirSync(empty)).toEqual([])
    expect(readdirSync(join(userData, 'h'))).toEqual([])
  })

  it('두 번 불러도 이미 있는 것은 그대로 두고, 기본 폴더 안에는 계정 폴더를 만들지 않는다', () => {
    const home = join(userData, 'h2')
    prepareAccountHome(base, home)
    writeFileSync(join(home, 'settings.json'), '{"mine":true}')
    const again = prepareAccountHome(base, home)
    expect(again.made).toEqual([])
    expect(readFileSync(join(home, 'settings.json'), 'utf8')).toBe('{"mine":true}')
    expect(() => prepareAccountHome(base, join(base, 'inside'))).toThrow('기본 폴더 안에')
    expect(existsSync(join(base, 'inside'))).toBe(false)
    expect(pathKind(join(home, 'projects'))).toBe('dir')
    expect(pathKind(join(home, 'nope'))).toBe('none')
  })

  it('상태 표시줄 명령은 settings.json 에서 읽기만 하고, 세션 파일은 이름만 본다', () => {
    expect(readStatusLineCommand(base)).toBe('node -e "console.log(\'ORIG\')"')
    expect(readStatusLineCommand(join(root, 'none'))).toBe('')
    writeFileSync(join(root, 'settings.json'), 'not json')
    expect(readStatusLineCommand(root)).toBe('')
    expect(sessionExists(base, SID)).toBe(true)
    expect(sessionExists(base, '99999999-2222-4333-8444-555555555555')).toBe(false)
    expect(sessionExists(base, '..\\..\\x')).toBe(false)
    expect(sessionExists(join(root, 'none'), SID)).toBe(false)
  })
})

describe('ClaudeService(가짜 claude)', () => {
  let states: ClaudeState[]
  let service: ClaudeService
  let store: SettingsStore
  const command = (): string => `node "${FAKE}" --fake-dir "${fakeDir}" --dangerously-skip-permissions`
  const env = (): Record<string, string | undefined> => ({
    ...process.env, KIRI_CLAUDE_HOME: base, FAKE_CLAUDE_DIR: fakeDir, CLAUDE_CONFIG_DIR: 'C:\\inherited-should-be-removed',
    ANTHROPIC_API_KEY: undefined, CLAUDE_CODE_OAUTH_TOKEN: undefined
  })
  const authCalls = (): { action: string; argv: string[]; configDir: string; account: string }[] =>
    readFileSync(join(fakeDir, 'auth-calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { action: string; argv: string[]; configDir: string; account: string })

  beforeEach(() => {
    states = []
    store = new SettingsStore(join(userData, 'settings.json'))
    store.update({ terminal: { claudeCommand: command() } })
    service = new ClaudeService({ store, userData, scriptSource: SCRIPT, onChange: (s) => states.push(s), env, statusTimeoutMs: 8000, autoProbe: false })
  })
  afterEach(() => service.dispose())

  it('기본 계정만 있는 처음 상태', () => {
    const s = service.state()
    expect(s.accounts.map((a) => [a.id, a.name, a.kind, a.configDir, a.folder])).toEqual([['default', '기본', 'default', base, base]])
    expect(s).toMatchObject({ active: 'default', envOverrides: [], collectUsage: true, usageNote: '' })
  })

  it('계정을 추가하면 계정 폴더가 준비되고 설정에 저장된다(기본 폴더는 바뀌지 않는다)', () => {
    const before = snapshot(base)
    const r = service.add(' 회사 ')
    expect(r.id).toMatch(/^acc-[a-z0-9]{10}$/)
    expect(r.notes).toEqual([])
    const home = join(userData, 'claude-accounts', r.id, 'home')
    expect(r.state.accounts[1]).toMatchObject({ id: r.id, name: '회사', kind: 'profile', configDir: home, folder: home, auth: null })
    expect(lstatSync(join(home, 'projects')).isSymbolicLink()).toBe(true)
    expect(store.load().claude).toEqual({ accounts: [{ id: r.id, name: '회사', configDir: home }], activeAccount: 'default', collectUsage: true })
    expect(snapshot(base)).toEqual(before)
    expect(() => service.add('회사')).toThrow('이미')
    expect(() => service.add('  ')).toThrow('입력')
  })

  it('대화 기록이 없는 기본 폴더면 공유하지 못한다고 알린다', () => {
    const bare = join(root, 'bare')
    mkdirSync(bare)
    const s2 = new ClaudeService({ store, userData, scriptSource: SCRIPT, onChange: () => undefined, env: () => ({ ...env(), KIRI_CLAUDE_HOME: bare }) })
    const r = s2.add('둘째')
    expect(r.notes).toHaveLength(1)
    expect(r.notes[0]).toContain('대화 기록(projects)이 없어')
    expect(readdirSync(bare)).toEqual([])
  })

  it('이름 변경, 현재 계정 지정, 제거(목록에서만 빼고 폴더는 남긴다)', () => {
    const { id } = service.add('회사')
    service.rename(id, '회사 계정')
    service.rename('default', '개인')
    expect(service.accounts().map((a) => a.name)).toEqual(['개인', '회사 계정'])
    expect(() => service.rename(id, '개인')).toThrow('이미')
    service.setActive(id)
    expect(service.active().id).toBe(id)
    expect(() => service.remove(id)).toThrow('현재 계정')
    expect(() => service.remove('default')).toThrow('기본 계정')
    service.setActive('default')
    service.remove(id)
    expect(service.accounts().map((a) => a.id)).toEqual(['default'])
    expect(existsSync(join(userData, 'claude-accounts', id, 'home', 'projects'))).toBe(true)
    expect(() => service.setActive(id)).toThrow('찾지 못했습니다')
    expect(store.load().claude.activeAccount).toBe('default')
  })

  it('실행 환경: 계정마다 CLAUDE_CONFIG_DIR 가 다르고, 원래 상태 표시줄 명령과 설정 파일이 함께 간다', () => {
    const { id } = service.add('회사')
    const home = join(userData, 'claude-accounts', id, 'home')
    const def = service.launchContext()
    expect(def.account).toBe('default')
    expect(def.env.CLAUDE_CONFIG_DIR).toBe(base)
    expect(def.env.KIRI_CLAUDE_ACCOUNT).toBe('default')
    expect(def.env.KIRI_ORIG_STATUSLINE).toBe('node -e "console.log(\'ORIG\')"')
    const usageDir = join(userData, 'claude-usage')
    expect(def.settingsFile).toBe(join(usageDir, 'claude-settings.json'))
    // 설정 파일에는 상태 표시줄 명령만 들어 있다. 스크립트는 앱 자원에서 복사된 것이다.
    const settings = JSON.parse(readFileSync(def.settingsFile, 'utf8')) as { statusLine: { type: string; command: string } }
    expect(settings).toEqual({ statusLine: { type: 'command', command: `node "${join(usageDir, 'statusline.cjs').replace(/\\/g, '/')}"` } })
    expect(readFileSync(join(usageDir, 'statusline.cjs'), 'utf8')).toBe(readFileSync(SCRIPT, 'utf8'))

    service.setActive(id)
    const work = service.launchContext()
    expect(work).toMatchObject({ account: id, settingsFile: def.settingsFile })
    expect(work.env.CLAUDE_CONFIG_DIR).toBe(home)
    // 계정 폴더의 settings.json 은 기본 폴더의 복사본이라 원래 명령도 같다
    expect(work.env.KIRI_ORIG_STATUSLINE).toBe(def.env.KIRI_ORIG_STATUSLINE)

    store.update({ claude: { collectUsage: false } })
    // 사용량 수집은 항상 켠다: 저장돼 있던 끔 값은 무시한다
    expect(service.launchContext().settingsFile).not.toBe('')
    expect(service.state().collectUsage).toBe(true)
  })

  it('재정의가 없으면 기본 계정은 CLAUDE_CONFIG_DIR 를 넣지 않고 상속된 값도 뺀다', () => {
    const plain = new ClaudeService({
      store, userData, scriptSource: SCRIPT, onChange: () => undefined,
      env: () => ({ PATH: process.env.PATH, CLAUDE_CONFIG_DIR: 'C:\\inherited', claudecode: '1' })
    })
    const ctx = plain.launchContext()
    expect('CLAUDE_CONFIG_DIR' in ctx.env).toBe(false)
    expect(ctx.env.KIRI_CLAUDE_ACCOUNT).toBe('default')
    expect(plain.state().accounts[0].configDir).toBe('')
  })

  it('node 가 PATH 에 없으면 앱 실행 파일을 ELECTRON_RUN_AS_NODE 로 부르는 묶음을 쓴다', () => {
    const noNode = new ClaudeService({ store, userData: join(root, 'ud2'), scriptSource: SCRIPT, onChange: () => undefined, env, detect: () => '' })
    const file = noNode.launchContext().settingsFile
    const settings = JSON.parse(readFileSync(file, 'utf8')) as { statusLine: { command: string } }
    const wrapper = join(root, 'ud2', 'claude-usage', 'statusline.cmd')
    expect(settings.statusLine.command).toBe(wrapper.replace(/\\/g, '/'))
    expect(readFileSync(wrapper, 'utf8')).toBe(`@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${process.execPath}" "%~dp0statusline.cjs"\r\n`)
  })

  it('로그인 상태 확인 → 로그인(가짜) → 로그아웃: 계정마다 자기 폴더로 실행된다', async () => {
    const { id } = service.add('회사')
    const home = join(userData, 'claude-accounts', id, 'home')
    await service.refresh(null)
    expect(service.state().accounts.map((a) => [a.id, a.auth?.state, a.checking])).toEqual([['default', 'out', false], [id, 'out', false]])
    expect(authCalls().map((c) => [c.action, c.configDir, c.account])).toEqual([['status', base, 'default'], ['status', home, id]])
    // 옵션(--dangerously-skip-permissions 등)은 빼고 프로그램에 auth status 만 붙인다
    expect(authCalls()[0].argv).toEqual(['auth', 'status'])
    // 확인하는 동안에는 "확인 중"으로 알린다
    expect(states.some((s) => s.accounts.some((a) => a.checking))).toBe(true)

    // 로그인 창이 입력할 명령과 환경(실제로는 터미널이 실행한다. 여기서는 같은 명령을 직접 실행해 가짜가 표식을 쓰게 한다)
    const login = service.loginStartup(id, 'dev@example.com', 'cmd')
    expect(login.startup).toBe(`node "${FAKE}" auth login --email dev@example.com & exit\r`)
    expect(login.env.CLAUDE_CONFIG_DIR).toBe(home)
    expect(() => service.loginStartup(id, 'x@y.com & calc', 'cmd')).toThrow('이메일')
    const r = spawnSync(process.execPath, [FAKE, 'auth', 'login', '--email', 'dev@example.com'], { env: login.env, encoding: 'utf8' })
    expect(r.status).toBe(0)
    await service.refresh(id)
    const after = service.state().accounts
    expect(after[1].auth).toMatchObject({ state: 'in', authMethod: 'claude.ai', email: 'dev@example.com', org: '예시 조직', plan: 'Max', error: '' })
    expect(after[1].auth?.expiresAt).toBeGreaterThan(Date.now())
    expect(after[0].auth?.state).toBe('out')
    // 로그인 표식은 그 계정 폴더에만 생긴다
    expect(existsSync(join(home, 'fake-login.json'))).toBe(true)
    expect(existsSync(join(base, 'fake-login.json'))).toBe(false)

    await service.logout(id)
    expect(service.state().accounts[1].auth?.state).toBe('out')
    expect(authCalls().slice(-2).map((c) => c.action)).toEqual(['logout', 'status'])
  }, 60000)

  it('상태를 읽지 못하면 "확인 실패"로 남는다(이상한 출력, 시간 초과, 실행 불가)', async () => {
    mkdirSync(fakeDir, { recursive: true })
    writeFileSync(join(fakeDir, 'ctl.json'), JSON.stringify({ statusGarbage: true }))
    await service.refresh('default')
    expect(service.state().accounts[0].auth).toMatchObject({ state: 'error', error: '상태를 읽지 못했습니다(종료 코드 3).' })

    writeFileSync(join(fakeDir, 'ctl.json'), JSON.stringify({ statusHang: true }))
    const slow = new ClaudeService({ store, userData, scriptSource: SCRIPT, onChange: () => undefined, env, statusTimeoutMs: 1500 })
    await slow.refresh('default')
    expect(slow.state().accounts[0].auth).toMatchObject({ state: 'error', error: '2초 안에 끝나지 않았습니다.' })

    store.update({ terminal: { claudeCommand: 'kiri-없는-명령-xyz --x' } })
    await service.refresh('default')
    expect(service.state().accounts[0].auth?.state).toBe('error')
    store.update({ terminal: { claudeCommand: '' } })
    await service.refresh('default')
    expect(service.state().accounts[0].auth).toMatchObject({ state: 'error', error: '설정의 "Claude 실행 명령어"가 비어 있습니다.' })
  }, 60000)

  it('임시 폴더 밖의 설정 폴더는 가짜가 건드리지 않는다(안전장치)', () => {
    const r = spawnSync(process.execPath, [FAKE, 'auth', 'login'], { env: { ...process.env, CLAUDE_CONFIG_DIR: 'C:\\Users\\Public\\kiri-가짜-밖', FAKE_CLAUDE_DIR: fakeDir }, encoding: 'utf8' })
    expect(r.status).toBe(2)
    expect(existsSync('C:\\Users\\Public\\kiri-가짜-밖')).toBe(false)
  })

  it('사용량: 상태 표시줄 스크립트가 쓴 파일을 감시해 화면에 알리고, 원래 상태 표시줄의 출력을 그대로 내보낸다', async () => {
    const ctx = service.launchContext()
    service.watch()
    expect(service.state().accounts[0].usage).toBeNull()
    const settings = JSON.parse(readFileSync(ctx.settingsFile, 'utf8')) as { statusLine: { command: string } }
    const resets = Math.floor(Date.now() / 1000) + 7200
    const input = JSON.stringify({ session_id: SID, model: { display_name: 'Fake' }, rate_limits: { five_hour: { used_percentage: 42, resets_at: resets }, seven_day: { used_percentage: 71.5, resets_at: resets + 86400 } } })
    // Claude Code 가 하듯 설정 파일의 명령을 셸로 실행하고 stdin 으로 JSON 을 넘긴다
    const r = spawnSync(settings.statusLine.command, [], { shell: true, input, encoding: 'utf8', env: ctx.env })
    expect(r.status).toBe(0)
    expect(r.stdout.trim()).toBe('ORIG')
    // 스크립트는 자기 파일({계정 id}.statusline.json)에만 쓴다
    const file = join(userData, 'claude-usage', 'default.statusline.json')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ account: 'default', rate_limits: { five_hour: { used_percentage: 42, resets_at: resets } } })
    const end = Date.now() + 8000
    while (Date.now() < end && !states.some((s) => s.accounts[0].usage !== null)) await new Promise((res) => setTimeout(res, 50))
    const usage = states[states.length - 1].accounts[0].usage
    expect(usage).toMatchObject({ windows: [{ key: 'five_hour', usedPercentage: 42, resetsAt: resets * 1000 }, { key: 'seven_day', label: '주간', usedPercentage: 71.5 }] })
    // 메인이 병합한 값은 메인만 쓰는 파일({계정 id}.json)에 같은 모양으로 남는다
    expect(JSON.parse(readFileSync(join(userData, 'claude-usage', 'default.json'), 'utf8'))).toMatchObject({
      account: 'default', rate_limits: { five_hour: { used_percentage: 42, resets_at: resets }, seven_day: { used_percentage: 71.5 } }
    })

    // 원래 명령이 없으면 짧은 기본 문구, 이상한 입력이어도 0 으로 끝나고 기록은 그대로다
    const plainEnv = { ...ctx.env }
    delete plainEnv.KIRI_ORIG_STATUSLINE
    expect(spawnSync(settings.statusLine.command, [], { shell: true, input, encoding: 'utf8', env: plainEnv }).stdout.trim()).toBe('Fake · 5h 42%')
    const bad = spawnSync(settings.statusLine.command, [], { shell: true, input: 'not json', encoding: 'utf8', env: plainEnv })
    expect([bad.status, bad.stdout.trim()]).toEqual([0, 'Claude'])
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ rate_limits: { five_hour: { used_percentage: 42 } } })
    // 원래 명령이 실패해도 죽지 않고 기본 문구를 낸다
    const failing = spawnSync(settings.statusLine.command, [], { shell: true, input, encoding: 'utf8', env: { ...plainEnv, KIRI_ORIG_STATUSLINE: 'kiri-없는-명령-xyz' } })
    expect([failing.status, failing.stdout.trim()]).toEqual([0, 'Fake · 5h 42%'])
    // 계정 id 가 이상하면 아무것도 쓰지 않는다
    spawnSync(settings.statusLine.command, [], { shell: true, input, encoding: 'utf8', env: { ...plainEnv, KIRI_CLAUDE_ACCOUNT: '..\\evil' } })
    expect(readdirSync(join(userData, 'claude-usage')).sort()).toEqual(['claude-settings.json', 'default.json', 'default.statusline.json', 'statusline.cjs'])
  }, 60000)

  it('할 일 실행기가 한도를 만나면 현재 계정에 표시를 남기고, 다시 시작해도 남아 있다', () => {
    service.markLimit()
    const at = service.state().accounts[0].limitAt
    expect(at).not.toBeNull()
    const again = new ClaudeService({ store, userData, scriptSource: SCRIPT, onChange: () => undefined, env })
    expect(again.state().accounts[0].limitAt).toBe(at)
  })

  it('명령어에 --settings 가 있으면 수집하지 않는다고 알린다', () => {
    store.update({ terminal: { claudeCommand: 'claude --settings my.json' } })
    expect(service.state().usageNote).toContain('--settings')
  })

  // ───────── 사용량 확인 실행(probe) ─────────

  interface ProbeCall { cwd: string; argv: string[]; prompt: string; pid: number; childPid: number | null; configDir: string; account: string }
  const probeCalls = (): ProbeCall[] => {
    const file = join(fakeDir, 'calls.jsonl')
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as ProbeCall) : []
  }
  const ctl = (value: Record<string, unknown>): void => {
    mkdirSync(fakeDir, { recursive: true })
    writeFileSync(join(fakeDir, 'ctl.json'), JSON.stringify(value))
  }
  const until = async (cond: () => boolean, ms = 15000): Promise<boolean> => {
    const end = Date.now() + ms
    while (Date.now() < end && !cond()) await new Promise((res) => setTimeout(res, 40))
    return cond()
  }
  const extra: ClaudeService[] = []
  const make = (opt: { autoProbe?: boolean; probeTimeoutMs?: number; probeMinIntervalMs?: number } = {}): ClaudeService => {
    const s = new ClaudeService({ store, userData, scriptSource: SCRIPT, onChange: (st) => states.push(st), env, statusTimeoutMs: 8000, autoProbe: false, probeMinIntervalMs: 0, ...opt })
    extra.push(s)
    return s
  }
  afterEach(() => {
    for (const s of extra.splice(0)) s.dispose()
  })
  const usageOfAccount = (s: ClaudeService, id = 'default'): [string, number, boolean][] =>
    (s.state().accounts.find((a) => a.id === id)?.usage?.windows ?? []).map((w) => [w.key, Math.round(w.usedPercentage), w.limited])
  const sec = (): number => Math.floor(Date.now() / 1000)
  /** 가짜 `/usage` 의 기본 출력(실제로 확인한 모양): 주간 38%, Fable 39% */
  const WEEK_FABLE: [string, number, boolean][] = [['seven_day', 38, false], ['seven_day_fable', 39, false]]
  const USAGE_ARGV = ['-p', '--model', 'haiku', '--max-turns', '1', '--no-session-persistence']
  const STREAM_ARGV = ['-p', '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--max-turns', '1']

  it('사용량 확인: 그 계정의 환경으로 화면 없이 /usage 를 한 번 실행해 주간·Fable 창을 받고, 파일에 남기고, 최소 간격 안에는 다시 돌지 않는다', async () => {
    expect(await service.probeUsage('default', 'manual')).toBe('')
    // 한 번만 실행했다(모델에 요청하는 대체 실행은 돌지 않았다)
    expect(probeCalls()).toHaveLength(1)
    const [call] = probeCalls()
    // 실행 파일만 가져오고 사용자의 옵션(--dangerously-skip-permissions 등)은 붙이지 않는다. 명령은 stdin 으로만 간다
    expect(call.argv).toEqual(USAGE_ARGV)
    expect(call.prompt).toBe('/usage')
    expect([call.configDir, call.account]).toEqual([base, 'default'])
    // 사용자의 프로젝트 폴더가 아니라 사용량 폴더 아래의 빈 폴더에서 돈다
    expect(realpathSync(call.cwd).toLowerCase()).toBe(realpathSync(join(userData, 'claude-usage', 'probe')).toLowerCase())
    expect(readdirSync(join(userData, 'claude-usage', 'probe'))).toEqual([])

    const view = service.state().accounts[0]
    expect(view).toMatchObject({ probing: false, usageError: '' })
    expect(view.probedAt).not.toBeNull()
    expect(view.usage?.windows.map((w) => [w.key, w.label, w.usedPercentage, w.limited])).toEqual([['seven_day', '주간', 38, false], ['seven_day_fable', 'Fable', 39, false]])
    // 초기화 시각 글("Dec 8, 4am (Asia/Seoul)" 모양)을 시각으로 바꿨다: 4일 뒤 새벽 4시(서울)
    for (const w of view.usage?.windows ?? []) {
      expect(w.resetsAt).toBeGreaterThan(Date.now() + 3 * 86400000)
      expect(w.resetsAt).toBeLessThan(Date.now() + 5 * 86400000)
      expect(new Date((w.resetsAt ?? 0) + 9 * 3600000).toISOString().slice(11, 16)).toBe('04:00')
    }
    // 확인하는 동안에는 "확인 중"으로 알렸다
    expect(states.some((s) => s.accounts[0].probing)).toBe(true)
    expect(states[states.length - 1].accounts[0]).toMatchObject({ probing: false })
    const record = JSON.parse(readFileSync(join(userData, 'claude-usage', 'default.json'), 'utf8')) as { rate_limits: Record<string, unknown>; raw: unknown }
    expect(record).toMatchObject({ account: 'default', rate_limits: { seven_day: { used_percentage: 38 }, seven_day_fable: { used_percentage: 39 } }, raw: { source: '/usage' } })
    expect((record.raw as { text: string }).text).toContain('Current week (Fable): 39% used')
    // 다시 시작해도 남아 있다
    expect(usageOfAccount(make())).toEqual(WEEK_FABLE)

    // 계정당 최소 간격(60초): 수동 새로 고침도 실행하지 않고 이유만 돌려준다
    expect(await service.probeUsage('default', 'manual')).toContain('방금 확인했습니다')
    expect(probeCalls()).toHaveLength(1)
    // 기본 폴더(가짜)의 자격 증명 파일은 읽히지도 바뀌지도 않았다
    expect(readFileSync(join(base, '.credentials.json'), 'utf8')).toBe('{"secret":"기본 계정의 자격 증명"}')
  }, 60000)

  it('사용량 확인: /usage 에 세션 줄이 있으면 5시간·주간·Fable 을 모두 받는다', async () => {
    ctl({ usage: 'session' })
    const s = make()
    await s.probeUsage('default', 'manual')
    expect(usageOfAccount(s)).toEqual([['five_hour', 12, false], ...WEEK_FABLE])
    const five = s.state().accounts[0].usage?.windows[0]
    // "5pm (Asia/Seoul)" 모양: 날짜가 없으면 오늘(지났으면 내일)
    expect(five?.resetsAt).toBeGreaterThan(Date.now())
    expect(five?.resetsAt).toBeLessThan(Date.now() + 86400000)
    expect(probeCalls()).toHaveLength(1)
  }, 60000)

  it('사용량 확인: /usage 는 전체 그림이므로 이번 출력에 없는 옛 창(5시간)은 지우고, 그 뒤에 받은 값은 둔다', async () => {
    const dir = join(userData, 'claude-usage')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'default.statusline.json')
    writeFileSync(file, JSON.stringify({ account: 'default', at: Date.now() - 600000, rate_limits: { five_hour: { used_percentage: 10 }, seven_day: { used_percentage: 71 } } }))
    const s = make()
    expect(usageOfAccount(s)).toEqual([['five_hour', 10, false], ['seven_day', 71, false]])
    await s.probeUsage('default', 'manual')
    expect(usageOfAccount(s)).toEqual(WEEK_FABLE)
    // 다시 시작해도 상태 표시줄 파일의 옛 5시간 값이 되살아나지 않는다
    expect(usageOfAccount(make())).toEqual(WEEK_FABLE)
    // 그 뒤에 상태 표시줄이 새로 준 값은 들어온다
    writeFileSync(file, JSON.stringify({ account: 'default', at: Date.now() + 1000, rate_limits: { five_hour: { used_percentage: 55, at: Date.now() + 1000 }, seven_day: { used_percentage: 71, at: Date.now() - 600000 } } }))
    expect(usageOfAccount(make())).toEqual([['five_hour', 55, false], ...WEEK_FABLE])
  }, 60000)

  it('사용량 확인: /usage 에서 창을 읽지 못하면(구버전) 짧은 프롬프트의 사용량 이벤트로 한 번 대체한다', async () => {
    ctl({ usage: 'legacy' })
    const s = make()
    await s.probeUsage('default', 'manual')
    expect(probeCalls().map((c) => [c.prompt, c.argv])).toEqual([['/usage', USAGE_ARGV], ['hi', STREAM_ARGV]])
    expect([s.state().accounts[0].usageError, usageOfAccount(s)]).toEqual(['', [['seven_day', 35, false]]])
    const record = JSON.parse(readFileSync(join(userData, 'claude-usage', 'default.json'), 'utf8')) as { raw: unknown }
    expect(record).toMatchObject({ raw: { rateLimitType: 'seven_day' } })
  }, 60000)

  it('사용량 확인: 대화 기록을 남기지 않는 옵션을 모르는 버전이면 그 옵션만 빼고 다시 시도한다', async () => {
    ctl({ rejectOption: '--no-session-persistence' })
    const s = make()
    await s.probeUsage('default', 'manual')
    expect(probeCalls().map((c) => [c.prompt, c.argv])).toEqual([['/usage', USAGE_ARGV], ['/usage', ['-p', '--model', 'haiku', '--max-turns', '1']]])
    expect([s.state().accounts[0].usageError, usageOfAccount(s)]).toEqual(['', WEEK_FABLE])
  }, 60000)

  it('사용량 확인(대체 실행): 한 실행에서 이벤트가 여러 번, 매번 일부 창만 와도 창 단위로 병합하고 이전 값(상태 표시줄)은 남긴다', async () => {
    const resets = sec() + 7200
    // 상태 표시줄이 예전에 남긴 값: 5시간 10%, 주간 71%
    mkdirSync(join(userData, 'claude-usage'), { recursive: true })
    writeFileSync(join(userData, 'claude-usage', 'default.statusline.json'), JSON.stringify({
      account: 'default', at: Date.now() - 600000, rate_limits: { five_hour: { used_percentage: 10, resets_at: resets }, seven_day: { used_percentage: 71 } }
    }))
    const s = make()
    expect(usageOfAccount(s)).toEqual([['five_hour', 10, false], ['seven_day', 71, false]])
    ctl({ usage: 'legacy', rateEvents: [
      { status: 'allowed', rateLimitType: 'seven_day', resetsAt: resets, unifiedWindows: { seven_day: { utilization: 0.18, resetsAt: resets, status: 'allowed' } } },
      { late: true, status: 'allowed', rateLimitType: 'seven_day_fable', resetsAt: resets, utilization: 0.3 },
      { late: true, status: 'allowed', rateLimitType: 'seven_day', unifiedWindows: { seven_day: { utilization: 0.19, resetsAt: resets } } }
    ] })
    await s.probeUsage('default', 'manual')
    expect(usageOfAccount(s)).toEqual([['five_hour', 10, false], ['seven_day', 19, false], ['seven_day_fable', 30, false]])

    // 그 뒤에 상태 표시줄이 5시간만 새로 주면 5시간만 바뀐다(스크립트 파일의 지난 주간 값이 새 값을 덮어쓰지 않는다)
    writeFileSync(join(userData, 'claude-usage', 'default.statusline.json'), JSON.stringify({
      account: 'default', at: Date.now() + 1000,
      rate_limits: { five_hour: { used_percentage: 55, resets_at: resets, at: Date.now() + 1000 }, seven_day: { used_percentage: 71, at: Date.now() - 600000 } }
    }))
    expect(usageOfAccount(make())).toEqual([['five_hour', 55, false], ['seven_day', 19, false], ['seven_day_fable', 30, false]])
  }, 60000)

  it('사용량 확인(대체 실행): 한도에 도달했으면(rejected) 그 창에 표시한다', async () => {
    const resets = sec() + 3600
    ctl({ usage: 'legacy', limit: true, rateEvents: [{ status: 'rejected', rateLimitType: 'five_hour', resetsAt: resets, unifiedWindows: { five_hour: { utilization: 1, resetsAt: resets, status: 'rejected' }, seven_day: { utilization: 0.6, resetsAt: resets + 86400, status: 'allowed' } } }] })
    const s = make()
    await s.probeUsage('default', 'manual')
    // 실행 자체는 실패로 끝났지만 사용량을 받았으므로 실패 문구는 없다
    expect(s.state().accounts[0].usageError).toBe('')
    expect(usageOfAccount(s)).toEqual([['five_hour', 100, true], ['seven_day', 60, false]])
  }, 60000)

  it('사용량 확인 실패는 조용히 사유만 남긴다: 창 없음, 로그인 안 됨, 시간 초과, 실행 불가', async () => {
    const s = make({ probeTimeoutMs: 1000 })
    const error = (): string => s.state().accounts[0].usageError
    // /usage 출력에 창 줄이 없고 대체 실행에도 사용량 이벤트가 없다: 출력의 첫 줄이 사유
    ctl({ usage: 'none', rateEvents: [] })
    await s.probeUsage('default', 'manual')
    expect(error()).toBe('사용량을 읽지 못했습니다: You are currently using your subscription to power your Claude Code usage')
    expect(s.state().accounts[0].usage).toBeNull()
    expect(probeCalls().map((c) => c.prompt)).toEqual(['/usage', 'hi'])

    ctl({ usage: 'login', needLogin: true })
    await s.probeUsage('default', 'manual')
    expect(error()).toBe('사용량을 읽지 못했습니다: Not logged in · Please run /login')

    // 끝나지 않으면 프로세스 트리를 종료한다(대체 실행으로 넘어가지 않는다)
    const before = probeCalls().length
    ctl({ hang: true, child: true, rateEvents: [] })
    await s.probeUsage('default', 'manual')
    expect(error()).toBe('1초 안에 끝나지 않았습니다.')
    expect(probeCalls()).toHaveLength(before + 1)
    const hung = probeCalls()[probeCalls().length - 1]
    expect(await until(() => !pidAlive(hung.pid) && (hung.childPid === null || !pidAlive(hung.childPid)))).toBe(true)

    store.update({ terminal: { claudeCommand: 'kiri-없는-명령-xyz --x' } })
    await s.probeUsage('default', 'manual')
    expect(error()).toContain('PATH 에서 찾지 못했습니다')
    expect(s.state().accounts[0].probing).toBe(false)

    // 다음에 값을 받으면 실패 문구는 사라진다
    store.update({ terminal: { claudeCommand: command() } })
    ctl({})
    await s.probeUsage('default', 'manual')
    expect([error(), usageOfAccount(s)]).toEqual(['', WEEK_FABLE])
  }, 60000)

  it('사용량 확인: 모델 별칭(haiku)이 거부되면 모델 옵션 없이 한 번 더 시도한다', async () => {
    ctl({ rejectModel: 'haiku' })
    const s = make()
    await s.probeUsage('default', 'manual')
    expect(probeCalls().map((c) => c.argv.includes('--model'))).toEqual([true, false])
    expect(probeCalls()[1].argv).toEqual(['-p', '--max-turns', '1', '--no-session-persistence'])
    expect([s.state().accounts[0].usageError, usageOfAccount(s)]).toEqual(['', WEEK_FABLE])
  }, 60000)

  it('사용량 확인: 같은 계정에 동시에 두 번 돌지 않고, 로그인 안 된 계정에는 돌지 않는다', async () => {
    ctl({ delayMs: 300 })
    const s = make()
    const both = await Promise.all([s.probeUsage('default', 'manual'), s.probeUsage('default', 'manual'), s.probeUsage('default', 'auto')])
    expect(both).toEqual(['', '', ''])
    expect(probeCalls()).toHaveLength(1)

    const { id } = s.add('회사')
    await s.refresh(id)
    expect(await s.probeUsage(id, 'manual')).toContain('로그인')
    expect(probeCalls()).toHaveLength(1)
    await expect(async () => s.probeUsage('acc-없는계정', 'manual')).rejects.toThrow('계정을 찾지 못했습니다')
  }, 60000)

  it('자동 확인: 로그인 직후에 한 번 돌고, 그 뒤의 상태 새로 고침에서는 돌지 않는다', async () => {
    const s = make({ autoProbe: true, probeMinIntervalMs: 60000 })
    const { id } = s.add('회사')
    await s.refresh(null)
    expect(probeCalls()).toHaveLength(0)
    // 로그인 창을 띄웠다고 알리고(메인이 하는 일), 가짜 로그인 뒤 상태를 다시 읽는다(로그인 창이 닫히며 하는 일)
    s.expectLogin(id)
    const login = s.loginStartup(id, '', 'cmd')
    expect(spawnSync(process.execPath, [FAKE, 'auth', 'login'], { env: login.env, encoding: 'utf8' }).status).toBe(0)
    await s.refresh(id)
    // 상태를 읽은 직후 카드는 "로그인됨"이고 사용량 확인이 이미 돌고 있다
    expect(s.state().accounts[1]).toMatchObject({ auth: { state: 'in', email: 'dev@example.com' }, probing: true })
    expect(await until(() => usageOfAccount(s, id).length > 0)).toBe(true)
    expect(usageOfAccount(s, id)).toEqual(WEEK_FABLE)
    expect(probeCalls().map((c) => c.account)).toEqual([id])
    expect(await until(() => !s.state().accounts[1].probing)).toBe(true)
    // 주기적으로 돌지 않는다: 상태를 다시 읽어도 그대로
    await s.refresh(null)
    await s.refresh(id)
    await new Promise((res) => setTimeout(res, 300))
    expect(probeCalls()).toHaveLength(1)
  }, 60000)

  it('자동 확인: 앱을 시작했을 때 현재 계정이 로그인돼 있고 저장된 사용량이 없거나 오래됐을 때만', async () => {
    writeFileSync(join(base, 'fake-login.json'), JSON.stringify({ email: 'dev@example.com', at: Date.now() }))
    const first = make({ autoProbe: true })
    await first.refresh(null)
    expect(await until(() => usageOfAccount(first).length > 0)).toBe(true)
    expect(probeCalls()).toHaveLength(1)
    await until(() => !first.state().accounts[0].probing)

    // 다시 시작: 방금 받은 값이 남아 있으므로 돌지 않는다
    const second = make({ autoProbe: true })
    await second.refresh(null)
    await new Promise((res) => setTimeout(res, 300))
    expect(probeCalls()).toHaveLength(1)

    // 저장된 값이 15분보다 오래됐으면 한 번 돈다
    const file = join(userData, 'claude-usage', 'default.json')
    const old = Date.now() - 16 * 60000
    writeFileSync(file, JSON.stringify({ account: 'default', at: old, rate_limits: { seven_day: { used_percentage: 5, at: old } } }))
    const third = make({ autoProbe: true })
    expect(usageOfAccount(third)).toEqual([['seven_day', 5, false]])
    await third.refresh(null)
    expect(await until(() => probeCalls().length === 2)).toBe(true)
    expect(await until(() => usageOfAccount(third)[0]?.[1] === 38)).toBe(true)
  }, 60000)

  it('자동 확인: 계정을 바꾼 직후 그 계정이 로그인돼 있고 사용량이 없으면 한 번', async () => {
    const s = make({ autoProbe: true })
    const { id } = s.add('회사')
    const login = s.loginStartup(id, '', 'cmd')
    expect(spawnSync(process.execPath, [FAKE, 'auth', 'login'], { env: login.env, encoding: 'utf8' }).status).toBe(0)
    await s.refresh(null)
    await new Promise((res) => setTimeout(res, 300))
    // 현재 계정(기본)은 로그인돼 있지 않고, 회사 계정은 현재 계정이 아니므로 아직 돌지 않았다
    expect(probeCalls()).toHaveLength(0)
    s.setActive(id)
    expect(await until(() => usageOfAccount(s, id).length > 0)).toBe(true)
    expect(probeCalls().map((c) => [c.account, c.configDir])).toEqual([[id, join(userData, 'claude-accounts', id, 'home')]])
    await until(() => !s.state().accounts[1].probing)
    // 값이 새것이면 다시 바꿔도 돌지 않는다
    s.setActive('default')
    s.setActive(id)
    await new Promise((res) => setTimeout(res, 300))
    expect(probeCalls()).toHaveLength(1)
  }, 60000)

  it('앱을 닫으면 돌고 있는 사용량 확인 실행의 프로세스 트리를 종료한다', async () => {
    ctl({ hang: true, child: true, rateEvents: [] })
    const s = make()
    const running = s.probeUsage('default', 'manual')
    expect(await until(() => probeCalls().length === 1)).toBe(true)
    const call = probeCalls()[0]
    expect(pidAlive(call.pid)).toBe(true)
    await s.stopProbes()
    await running
    expect(await until(() => !pidAlive(call.pid) && (call.childPid === null || !pidAlive(call.childPid)))).toBe(true)
    expect(s.state().accounts[0].probing).toBe(false)
  }, 60000)

  it('할 일 실행에서 지나간 사용량 이벤트도 같은 방식으로 그 계정에 병합한다', () => {
    const s = make()
    const before = states.length
    s.applyRateLimit('default', { windows: [{ key: 'seven_day', usedPercentage: 35, resetsAt: null, at: Date.now(), limited: false }], raw: { any: 1 } })
    s.applyRateLimit('default', { windows: [{ key: 'five_hour', usedPercentage: 12, resetsAt: null, at: Date.now(), limited: false }], raw: null })
    expect(usageOfAccount(s)).toEqual([['five_hour', 12, false], ['seven_day', 35, false]])
    expect(states.length).toBe(before + 2)
    // 창이 없는 이벤트와 모르는 계정은 아무것도 바꾸지 않는다
    s.applyRateLimit('default', { windows: [], raw: {} })
    s.applyRateLimit('acc-zzzzzz', { windows: [{ key: 'seven_day', usedPercentage: 1, resetsAt: null, at: Date.now(), limited: false }], raw: null })
    expect(states.length).toBe(before + 2)
    expect(existsSync(join(userData, 'claude-usage', 'acc-zzzzzz.json'))).toBe(false)
  })
})
