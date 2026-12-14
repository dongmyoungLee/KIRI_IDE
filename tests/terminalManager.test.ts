import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TerminalChunk, TerminalInfo } from '../src/shared/terminal'
import { stripAnsi } from '../src/shared/serverLog'
import { isPidAlive } from '../src/main/processTree'
import { TerminalManager, type OpenRequest } from '../src/main/terminalManager'
import { CLAUDE_FIRST_PROMPT } from '../src/shared/claudeAccount'
import { savedTabsOf } from '../src/shared/claudeTabs'
import { runningCounts } from '../src/shared/terminal'

// 실제 셸(cmd, PowerShell)을 띄워 확인하는 통합 테스트. 실제 claude 는 실행하지 않고 가짜 명령으로 대신한다.
const FAKE = join(__dirname, 'fixtures', 'fakeServer.cjs')
const SLOW = 30000
const DA1_QUERY = '\x1b[c'
const DA1_REPLY = '\x1b[?1;2c'
/** Claude 탭에 붙는 세션 ID(테스트에서는 차례로 정해진 값) */
const SESSIONS = ['11111111-2222-4333-8444-555555555555', '22222222-2222-4333-8444-555555555555', '33333333-2222-4333-8444-555555555555']
const SESSION = SESSIONS[0]

async function until(cond: () => boolean, ms = 20000): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (cond()) return
    await new Promise((r) => setTimeout(r, 40))
  }
  throw new Error('조건이 시간 안에 충족되지 않았습니다')
}

interface Harness {
  manager: TerminalManager
  chunks: TerminalChunk[]
  changes: TerminalInfo[][]
  /** 그 터미널이 지금까지 낸 출력(색 코드 제거) */
  out(id: string): string
}

function harness(): Harness {
  const chunks: TerminalChunk[] = []
  const changes: TerminalInfo[][] = []
  // 화면(xterm)이 하듯 장치 속성 질의에 답한다. 답하지 않으면 conpty.dll 이 3초를 기다린 뒤에야 셸을 시작한다.
  const manager: TerminalManager = new TerminalManager({
    onData: (c) => {
      chunks.push(c)
      if (c.data.includes(DA1_QUERY)) manager.write(c.id, DA1_REPLY)
    },
    onChange: (list) => changes.push(list),
    newSessionId: () => SESSIONS[Math.min(sessionSeq++, SESSIONS.length - 1)]
  })
  let sessionSeq = 0
  const out = (id: string): string => stripAnsi(chunks.filter((c) => c.id === id).map((c) => c.data).join(''))
  return { manager, chunks, changes, out }
}

function request(client: string, over: Partial<OpenRequest> = {}): OpenRequest {
  return {
    client, kind: 'cmd', cwd: mkdtempSync(join(tmpdir(), 'kiri-term-')), cols: 120, rows: 30,
    defaultShell: 'cmd', claudeCommand: '', ...over
  }
}

/** 이 테스트 프로세스가 띄운 콘솔 호스트(OpenConsole.exe, conhost.exe)의 PID */
function consoleHosts(): number[] {
  const script = `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid}" | Where-Object { $_.Name -eq 'OpenConsole.exe' -or $_.Name -eq 'conhost.exe' } | ForEach-Object { $_.ProcessId }) -join ','`
  const out = execFileSync('powershell', ['-NoProfile', '-Command', script], { windowsHide: true }).toString().trim()
  return out === '' ? [] : out.split(',').map(Number)
}

function pidsIn(text: string): number[] {
  return [...text.matchAll(/pid (\d+)/g)].map((m) => Number(m[1]))
}

let h: Harness | null = null
afterEach(async () => {
  if (h) await h.manager.dispose()
  h = null
})

describe('TerminalManager', () => {
  it('cmd 를 띄워 명령을 보내고 한글 출력을 받는다', async () => {
    h = harness()
    const t = await h.manager.create(request('A업체'))
    expect(t).toMatchObject({ client: 'A업체', kind: 'cmd', title: 'cmd', state: 'running', exitCode: null })
    expect(t.pid).not.toBeNull()
    h.manager.write(t.id, `node -e "console.log('OUT_'+(6*7)+'_한글')"\r`)
    await until(() => h!.out(t.id).includes('OUT_42_한글'))
    // 코드 페이지가 UTF-8 로 맞춰져 있다
    h.manager.write(t.id, 'chcp\r')
    await until(() => h!.out(t.id).includes('65001'))
  }, SLOW)

  it('PowerShell 을 띄워 명령을 보내고 한글 출력을 받는다', async () => {
    h = harness()
    const t = await h.manager.create(request('A업체', { kind: 'powershell' }))
    expect(t.title).toBe('PowerShell')
    h.manager.write(t.id, "Write-Output ('PS_' + (6*7) + '_한글')\r")
    await until(() => h!.out(t.id).includes('PS_42_한글'))
    h.manager.write(t.id, "Write-Output ('CP_' + [Console]::OutputEncoding.CodePage)\r")
    await until(() => h!.out(t.id).includes('CP_65001'))
  }, SLOW)

  it('작업 폴더에서 열린다', async () => {
    h = harness()
    const req = request('A업체')
    const t = await h.manager.create(req)
    expect(t.cwd).toBe(req.cwd)
    h.manager.write(t.id, `node -e "console.log('CWD_'+process.cwd().toLowerCase())"\r`)
    await until(() => h!.out(t.id).replace(/\r?\n/g, '').includes(`CWD_${req.cwd.toLowerCase()}`))
  }, SLOW)

  it('크기를 바꾸면 프로세스가 새 크기를 본다', async () => {
    h = harness()
    const t = await h.manager.create(request('A업체'))
    h.manager.write(t.id, `node -e "console.log('COLS_'+process.stdout.columns+'_ROWS_'+process.stdout.rows)"\r`)
    await until(() => h!.out(t.id).includes('COLS_120_ROWS_30'))
    h.manager.resize(t.id, 97, 33)
    h.manager.write(t.id, `node -e "console.log('COLS_'+process.stdout.columns+'_ROWS_'+process.stdout.rows)"\r`)
    await until(() => h!.out(t.id).includes('COLS_97_ROWS_33'))
  }, SLOW)

  it('출력 조각의 위치가 이어지고, 보관 출력으로 같은 내용을 되살릴 수 있다', async () => {
    h = harness()
    const t = await h.manager.create(request('A업체'))
    h.manager.write(t.id, 'echo REPLAY_CHECK\r')
    await until(() => h!.out(t.id).includes('REPLAY_CHECK'))
    const mine = h.chunks.filter((c) => c.id === t.id)
    let pos = 0
    for (const c of mine) {
      expect(c.offset).toBe(pos)
      pos += c.data.length
    }
    const replay = h.manager.replay(t.id)
    expect(replay.offset).toBe(0)
    expect(replay.data.startsWith(mine.map((c) => c.data).join(''))).toBe(true)
    expect(h.manager.replay('없는-터미널')).toEqual({ data: '', offset: 0 })
  }, SLOW)

  it('닫으면 셸과 그 자손 프로세스가 모두 사라지고 목록에서 빠진다', async () => {
    h = harness()
    const t = await h.manager.create(request('A업체'))
    h.manager.write(t.id, `node "${FAKE}" --child --name term\r`)
    await until(() => pidsIn(h!.out(t.id)).length >= 3)
    const pids = [...new Set([t.pid as number, ...pidsIn(h.out(t.id))])]
    expect(pids.every(isPidAlive)).toBe(true)

    const r = await h.manager.close(t.id)
    expect(r).toEqual({ ok: true, closed: 1, left: [] })
    await until(() => pids.every((p) => !isPidAlive(p)), 5000)
    expect(h.manager.list()).toEqual([])
    expect(h.changes[h.changes.length - 1]).toEqual([])
  }, SLOW)

  it('셸이 스스로 끝나면 종료됨으로 남고, 다시 시작할 수 있다', async () => {
    h = harness()
    const t = await h.manager.create(request('A업체'))
    h.manager.write(t.id, 'echo BEFORE_EXIT\r')
    await until(() => h!.out(t.id).includes('BEFORE_EXIT'))
    h.manager.write(t.id, 'exit 3\r')
    await until(() => h!.manager.list()[0]?.state === 'exited')
    const ended = h.manager.list()[0]
    expect(ended).toMatchObject({ id: t.id, title: 'cmd', state: 'exited', exitCode: 3, pid: null })
    expect(h.changes[h.changes.length - 1][0].state).toBe('exited')
    expect(h.manager.countByClient('A업체')).toBe(0)
    // 내용은 남아 있다
    expect(stripAnsi(h.manager.replay(t.id).data)).toContain('BEFORE_EXIT')
    // 끝난 터미널에 쓰거나 크기를 바꿔도 던지지 않는다
    h.manager.write(t.id, 'x')
    h.manager.resize(t.id, 80, 24)

    const again = await h.manager.restart(t.id, { cols: 100, rows: 30, defaultShell: 'cmd', claudeCommand: '' })
    expect(again).toMatchObject({ id: t.id, title: 'cmd', state: 'running', exitCode: null })
    expect(again.pid).not.toBeNull()
    expect(again.pid).not.toBe(t.pid)
    h.manager.write(t.id, `node -e "console.log('AGAIN_'+(6*7))"\r`)
    await until(() => h!.out(t.id).includes('AGAIN_42'))
    expect(h.manager.countByClient('A업체')).toBe(1)
  }, SLOW)

  it('killByClient 는 그 업체의 터미널만 종료하고 사라진 것을 확인한다', async () => {
    h = harness()
    const a1 = await h.manager.create(request('A업체'))
    const a2 = await h.manager.create(request('A업체', { kind: 'powershell' }))
    const b1 = await h.manager.create(request('B업체'))
    h.manager.write(a1.id, `node "${FAKE}" --child --name a1\r`)
    await until(() => pidsIn(h!.out(a1.id)).length >= 3)
    const aPids = [...new Set([a1.pid as number, a2.pid as number, ...pidsIn(h.out(a1.id))])]
    expect(h.manager.countByClient('A업체')).toBe(2)
    expect(h.manager.countByClient('B업체')).toBe(1)

    const r = await h.manager.killByClient('A업체')
    expect(r).toEqual({ ok: true, closed: 2, left: [] })
    expect(aPids.some(isPidAlive)).toBe(false)
    expect(h.manager.countByClient('A업체')).toBe(0)
    expect(h.manager.list().map((t) => t.id)).toEqual([b1.id])

    // B업체의 터미널은 그대로 살아서 명령을 받는다
    expect(isPidAlive(b1.pid as number)).toBe(true)
    h.manager.write(b1.id, `node -e "console.log('B_ALIVE_'+(6*7))"\r`)
    await until(() => h!.out(b1.id).includes('B_ALIVE_42'))

    // 터미널이 없는 업체는 할 일 없이 성공
    expect(await h.manager.killByClient('C업체')).toEqual({ ok: true, closed: 0, left: [] })
  }, SLOW)

  it('killAll 은 모든 업체의 터미널을 종료한다', async () => {
    h = harness()
    const a = await h.manager.create(request('A업체'))
    const b = await h.manager.create(request('B업체'))
    const r = await h.manager.killAll()
    expect(r).toEqual({ ok: true, closed: 2, left: [] })
    expect(isPidAlive(a.pid as number) || isPidAlive(b.pid as number)).toBe(false)
    expect(h.manager.list()).toEqual([])
  }, SLOW)

  it('killAllSync 는 기다리지 않고 프로세스 트리를 정리한다', async () => {
    h = harness()
    const a = await h.manager.create(request('A업체'))
    h.manager.write(a.id, `node "${FAKE}" --child --name sync\r`)
    await until(() => pidsIn(h!.out(a.id)).length >= 3)
    const pids = [...new Set([a.pid as number, ...pidsIn(h.out(a.id))])]
    h.manager.killAllSync()
    await until(() => pids.every((p) => !isPidAlive(p)), 5000)
  }, SLOW)

  it('Claude 탭은 기본 셸(cmd) 안에서 설정의 명령어를 실행하고, 명령이 끝나도 셸이 남는다', async () => {
    h = harness()
    const t = await h.manager.create(request('A업체', {
      kind: 'claude', defaultShell: 'cmd', claudeCommand: `node -e "console.log('FAKE_CLAUDE_'+(6*7))" --`
    }))
    expect(t).toMatchObject({ kind: 'claude', title: 'Claude Code', state: 'running' })
    await until(() => h!.out(t.id).includes('FAKE_CLAUDE_42'))
    expect(h.manager.list()[0].state).toBe('running')
    h.manager.write(t.id, 'echo SHELL_%OS%_STILL_HERE\r')
    await until(() => h!.out(t.id).includes('SHELL_Windows_NT_STILL_HERE'))
  }, SLOW)

  it('Claude 탭은 기본 셸이 PowerShell 이어도 명령어를 실행한다', async () => {
    h = harness()
    const t = await h.manager.create(request('A업체', {
      kind: 'claude', defaultShell: 'powershell', claudeCommand: `node -e "console.log('FAKE_CLAUDE_'+(6*7))" --`
    }))
    await until(() => h!.out(t.id).includes('FAKE_CLAUDE_42'))
    h.manager.write(t.id, "Write-Output ('PS_STILL_' + (6*7))\r")
    await until(() => h!.out(t.id).includes('PS_STILL_42'))
  }, SLOW)

  // 가짜 claude: 받은 인자와 작업 폴더를 파일에 적는다(실제 claude 는 실행하지 않는다)
  function fakeClaude(): { command: string; read: () => { args: string[]; cwd: string } | null } {
    const dir = mkdtempSync(join(tmpdir(), 'kiri-fakeclaude-'))
    const script = join(dir, 'fakeClaude.cjs')
    const outFile = join(dir, 'out.json')
    writeFileSync(script, `require('node:fs').writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }))\n`)
    const read = (): { args: string[]; cwd: string } | null => {
      try {
        return JSON.parse(readFileSync(outFile, 'utf8')) as { args: string[]; cwd: string }
      } catch {
        return null
      }
    }
    return { command: `node "${script}" --dangerously-skip-permissions`, read }
  }

  it.each([
    ['powershell', "프론트 it's $env 폴더"],
    ['cmd', "프론트 it's & 폴더"]
  ] as const)('Claude 탭은 저장소 폴더에서 열고 다른 쪽 폴더를 --add-dir 로 넘긴다(%s, 공백·한글·작은따옴표)', async (shell, name) => {
    h = harness()
    const base = mkdtempSync(join(tmpdir(), 'kiri-두 폴더-'))
    const be = join(base, '백엔드 be')
    const fe = join(base, name)
    mkdirSync(be)
    mkdirSync(fe)
    const fake = fakeClaude()
    const t = await h.manager.create(request('A업체', {
      kind: 'claude', defaultShell: shell, claudeCommand: fake.command, cwd: be, where: 'backend', addDir: fe
    }))
    expect(t).toMatchObject({ cwd: be, where: 'backend', addDir: fe })
    await until(() => fake.read() !== null)
    const got = fake.read()
    expect(got?.args).toEqual(['--dangerously-skip-permissions', '--add-dir', fe, '--session-id', SESSION])
    expect(got?.cwd.toLowerCase()).toBe(be.toLowerCase())
  }, SLOW)

  it('함께 열 폴더가 없거나 명령어에 --add-dir 가 이미 있으면 붙이지 않는다', async () => {
    h = harness()
    const plain = fakeClaude()
    await h.manager.create(request('A업체', { kind: 'claude', claudeCommand: plain.command }))
    await until(() => plain.read() !== null)
    expect(plain.read()?.args).toEqual(['--dangerously-skip-permissions', '--session-id', SESSION])

    const own = fakeClaude()
    const other = mkdtempSync(join(tmpdir(), 'kiri-other-'))
    await h.manager.create(request('A업체', { kind: 'claude', claudeCommand: `${own.command} --add-dir C:\\mine`, addDir: other }))
    await until(() => own.read() !== null)
    expect(own.read()?.args).toEqual(['--dangerously-skip-permissions', '--add-dir', 'C:\\mine', '--session-id', SESSIONS[1]])
  }, SLOW)

  // 가짜 claude(대화형 흉내): 받은 인자와 환경을 sessions.jsonl 에 적고 떠 있는다
  interface FakeSession { mode: string; session: string; argv: string[]; cwd: string; configDir: string; account: string; origStatusLine: string; notFound?: boolean }
  function fakeAccounts(): { command: string; base: string; sessions: () => FakeSession[] } {
    const base = mkdtempSync(join(tmpdir(), 'kiri-계정-'))
    const fakeDir = join(base, 'fake')
    const sessions = (): FakeSession[] => {
      try {
        return readFileSync(join(fakeDir, 'sessions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as FakeSession)
      } catch {
        return []
      }
    }
    return { command: `node "${join(__dirname, 'fixtures', 'fakeClaude.cjs')}" --fake-dir "${fakeDir}"`, base, sessions }
  }
  const accountEnv = (dir: string, id: string): Record<string, string> => ({ ...(process.env as Record<string, string>), CLAUDE_CONFIG_DIR: dir, KIRI_CLAUDE_ACCOUNT: id })

  it.each(['powershell', 'cmd'] as const)('계정 전환: 같은 탭에서 같은 세션을 새 계정 환경으로 이어 연다(%s)', async (shell) => {
    h = harness()
    const fake = fakeAccounts()
    const homeA = join(fake.base, 'home a')
    const homeB = join(fake.base, 'home b')
    mkdirSync(homeA)
    mkdirSync(homeB)
    // 대화 기록(projects)은 두 계정이 함께 쓴다
    mkdirSync(join(homeA, 'projects'))
    symlinkSync(join(homeA, 'projects'), join(homeB, 'projects'), 'junction')
    const be = join(fake.base, 'be')
    const fe = join(fake.base, 'fe')
    mkdirSync(be)
    mkdirSync(fe)
    const settingsFile = join(fake.base, '설정 폴더', 'claude-settings.json')
    mkdirSync(join(fake.base, '설정 폴더'))
    writeFileSync(settingsFile, '{}')
    // 업체 정보 글 파일도 새로 열 때·이어 열 때·다시 열 때 모두 붙는다
    const contextFile = join(fake.base, '설정 폴더', 'A업체.md')
    writeFileSync(contextFile, '# A업체')
    const opt = { cols: 120, rows: 30, defaultShell: shell, claudeCommand: fake.command, settingsFile, contextFile }
    const t = await h.manager.create({ client: 'A업체', kind: 'claude', cwd: be, where: 'backend', addDir: fe, ...opt, env: accountEnv(homeA, 'default'), account: 'default' })
    expect(t).toMatchObject({ account: 'default', sessionId: SESSION, usage: true, context: true, title: 'Claude Code' })
    await until(() => fake.sessions().length === 1)
    expect(fake.sessions()[0]).toMatchObject({ mode: 'new', session: SESSION, configDir: homeA, account: 'default' })
    // 새로 열 때만 첫 프롬프트(지금 작업 환경을 말하게 한다)가 위치 인자 하나로 맨 끝에 붙는다
    expect(fake.sessions()[0].argv.slice(2)).toEqual(['--add-dir', fe, '--session-id', SESSION, '--settings', settingsFile, '--append-system-prompt-file', contextFile, CLAUDE_FIRST_PROMPT])
    const firstPid = t.pid as number

    const again = await h.manager.restart(t.id, { ...opt, cols: 0, rows: 0, env: accountEnv(homeB, 'acc-bbbbbb'), account: 'acc-bbbbbb' }, { session: 'resume', note: '계정 전환: 둘째', keepSize: true })
    // 탭 id, 제목, 폴더, 세션 ID 는 그대로고 계정만 바뀐다
    expect(again).toMatchObject({ id: t.id, title: 'Claude Code', cwd: be, addDir: fe, account: 'acc-bbbbbb', sessionId: SESSION, state: 'running' })
    expect(isPidAlive(firstPid)).toBe(false)
    await until(() => fake.sessions().length === 2)
    const second = fake.sessions()[1]
    expect(second).toMatchObject({ mode: 'resume', session: SESSION, configDir: homeB, account: 'acc-bbbbbb' })
    expect(second.argv.slice(2)).toEqual(['--add-dir', fe, '--resume', SESSION, '--settings', settingsFile, '--append-system-prompt-file', contextFile])
    expect(second.cwd.toLowerCase()).toBe(be.toLowerCase())
    expect(second.notFound).toBeUndefined()
    await until(() => h!.out(t.id).includes('계정 전환: 둘째') && h!.out(t.id).includes('이어 열기'))
    expect(h.manager.list().map((x) => x.id)).toEqual([t.id])

    // 대화 파일이 아직 없는 탭은 같은 ID 로 새로 연다(reuse): --resume 이 아니라 --session-id
    const reused = await h.manager.restart(t.id, { ...opt, env: accountEnv(homeA, 'default'), account: 'default' }, { session: 'reuse' })
    expect(reused.sessionId).toBe(SESSION)
    await until(() => fake.sessions().length === 3)
    expect(fake.sessions()[2].argv.slice(2)).toEqual(['--add-dir', fe, '--session-id', SESSION, '--settings', settingsFile, '--append-system-prompt-file', contextFile])

    // 사용자가 누르는 "다시 시작"은 새 세션 ID 로 새 대화를 연다
    const fresh = await h.manager.restart(t.id, { ...opt, env: accountEnv(homeA, 'default'), account: 'default' })
    expect(fresh.sessionId).toBe(SESSIONS[1])
  }, SLOW * 2)

  // 앱을 껐다 켠 뒤: 저장돼 있던 Claude 탭을 대기 탭으로 되살리고, 화면에 보일 때 --resume 으로 이어 연다
  function restoreWorld(shell: 'powershell' | 'cmd'): {
    fake: ReturnType<typeof fakeAccounts>; home: string; be: string; fe: string; settingsFile: string; contextFile: string
    opt: { cols: number; rows: number; defaultShell: 'powershell' | 'cmd'; claudeCommand: string; settingsFile: string; contextFile: string; env: Record<string, string>; account: string }
  } {
    const fake = fakeAccounts()
    const home = join(fake.base, 'home a')
    const be = join(fake.base, 'be')
    const fe = join(fake.base, 'fe')
    for (const d of [home, be, fe, join(fake.base, '설정 폴더')]) mkdirSync(d)
    const settingsFile = join(fake.base, '설정 폴더', 'claude-settings.json')
    writeFileSync(settingsFile, '{}')
    const contextFile = join(fake.base, '설정 폴더', 'A업체.md')
    writeFileSync(contextFile, '# A업체')
    const opt = { cols: 120, rows: 30, defaultShell: shell, claudeCommand: fake.command, settingsFile, contextFile, env: accountEnv(home, 'default'), account: 'default' }
    return { fake, home, be, fe, settingsFile, contextFile, opt }
  }

  it.each(['powershell', 'cmd'] as const)('되살린 탭은 프로세스 없이 대기하다가, 띄우면 저장된 세션을 --resume 으로 이어 연다(%s)', async (shell) => {
    const w = restoreWorld(shell)
    // 지난 실행: 탭을 열어 대화 기록이 생겼고, 앱을 껐다
    const before = harness()
    h = before
    const old = await before.manager.create({ client: 'A업체', kind: 'claude', cwd: w.be, where: 'backend', addDir: w.fe, ...w.opt })
    await until(() => w.fake.sessions().length === 1)
    expect(old.sessionId).toBe(SESSION)
    await before.manager.dispose()

    // 이번 실행: 저장된 탭을 되살린다. 아직 아무 프로세스도 띄우지 않는다
    h = harness()
    const tab = h.manager.restore({ client: 'A업체', sessionId: SESSION, title: 'Claude Code 2', cwd: w.be, where: 'backend', addDir: w.fe })
    expect(tab).toMatchObject({ client: 'A업체', kind: 'claude', title: 'Claude Code 2', cwd: w.be, where: 'backend', addDir: w.fe, state: 'waiting', pid: null, sessionId: SESSION, resumeFailed: false })
    expect(h.manager.list()).toEqual([tab])
    expect(h.changes.at(-1)).toEqual([tab])
    expect(h.manager.countByClient('A업체')).toBe(0)
    // 같은 세션을 두 번 되살리지 않는다
    expect(h.manager.restore({ client: 'A업체', sessionId: SESSION, title: 'Claude Code', cwd: w.be, where: 'backend', addDir: '' }).id).toBe(tab.id)
    await new Promise((r) => setTimeout(r, 300))
    expect(w.fake.sessions()).toHaveLength(1)
    // 대기 중에는 입력과 크기 변경을 조용히 넘긴다
    h.manager.write(tab.id, 'x')
    h.manager.resize(tab.id, 100, 20)
    // 새 탭의 이름은 대기 탭의 이름을 피한다
    const other = await h.manager.create(request('A업체', { kind: 'claude', claudeCommand: '' }))
    expect(other.title).toBe('Claude Code')
    await h.manager.close(other.id)

    // 화면에 보일 때: 그때의 계정 환경과 크기로 이어 연다
    const woke = await h.manager.wake(tab.id, { ...w.opt, cols: 100, rows: 25 })
    expect(woke).toMatchObject({ id: tab.id, title: 'Claude Code 2', state: 'running', sessionId: SESSION, account: 'default', usage: true, context: true, resumeFailed: false })
    expect(woke.pid).not.toBeNull()
    await until(() => w.fake.sessions().length === 2)
    const resumed = w.fake.sessions()[1]
    expect(resumed).toMatchObject({ mode: 'resume', session: SESSION, configDir: w.home, account: 'default' })
    // 같은 폴더·같은 --add-dir, 업체 정보 글은 붙고 첫 프롬프트는 붙지 않는다
    expect(resumed.argv.slice(2)).toEqual(['--add-dir', w.fe, '--resume', SESSION, '--settings', w.settingsFile, '--append-system-prompt-file', w.contextFile])
    expect(resumed.argv).not.toContain(CLAUDE_FIRST_PROMPT)
    expect(resumed.cwd.toLowerCase()).toBe(w.be.toLowerCase())
    expect(resumed.notFound).toBeUndefined()
    await until(() => h!.out(tab.id).includes('이어 열기'))
    // 이미 띄운 탭을 다시 깨워도 한 번만 뜬다
    expect((await h.manager.wake(tab.id, w.opt)).pid).toBe(woke.pid)
    await new Promise((r) => setTimeout(r, 500))
    expect(w.fake.sessions()).toHaveLength(2)
    expect(h.manager.list().find((t) => t.id === tab.id)).toMatchObject({ state: 'running', sessionId: SESSION, resumeFailed: false })
  }, SLOW * 2)

  it.each(['powershell', 'cmd'] as const)('대화 기록이 없어 이어 열지 못하면 같은 탭에서 새 대화로 한 번 다시 띄운다(%s)', async (shell) => {
    const w = restoreWorld(shell)
    h = harness()
    const lost = '99999999-2222-4333-8444-555555555555'
    const tab = h.manager.restore({ client: 'A업체', sessionId: lost, title: 'Claude Code', cwd: w.be, where: 'backend', addDir: w.fe })
    await h.manager.wake(tab.id, w.opt)
    // 처음에는 --resume 으로 시도하고(기록이 없어 Claude 가 바로 끝난다), 이어서 새 세션 ID 로 새 대화를 연다
    await until(() => w.fake.sessions().length === 2)
    const [first, second] = w.fake.sessions()
    expect(first).toMatchObject({ mode: 'resume', session: lost, notFound: true })
    expect(second).toMatchObject({ mode: 'new', session: SESSION, configDir: w.home, account: 'default' })
    expect(second.argv.slice(2)).toEqual(['--add-dir', w.fe, '--session-id', SESSION, '--settings', w.settingsFile, '--append-system-prompt-file', w.contextFile, CLAUDE_FIRST_PROMPT])
    expect(second.cwd.toLowerCase()).toBe(w.be.toLowerCase())
    await until(() => h!.manager.list()[0]?.sessionId === SESSION && h!.manager.list()[0]?.resumeFailed === false)
    // 탭은 그대로고(같은 id·이름) 떠 있다. 세션 ID 만 새것으로 바뀐다(저장 목록도 이 변경을 따라간다)
    expect(h.manager.list()).toHaveLength(1)
    expect(h.manager.list()[0]).toMatchObject({ id: tab.id, title: 'Claude Code', state: 'running', sessionId: SESSION })
    expect(h.changes.some((list) => list.some((t) => t.id === tab.id && t.resumeFailed))).toBe(true)
    expect(h.changes.at(-1)?.[0]).toMatchObject({ sessionId: SESSION, resumeFailed: false })
    await until(() => h!.out(tab.id).includes('새 대화로 엽니다') && h!.out(tab.id).includes('새 대화 · session'))
    // 한 번만 다시 띄운다
    await new Promise((r) => setTimeout(r, 800))
    expect(w.fake.sessions()).toHaveLength(2)
  }, SLOW * 2)

  it('업체 전환으로 멈추면(parkByClient) Claude 탭은 대기 탭으로 남고 셸 탭은 닫힌다. 다시 띄우면 같은 대화를 --resume 으로 잇는다', async () => {
    const w = restoreWorld('cmd')
    h = harness()
    const claude = await h.manager.create({ client: 'A업체', kind: 'claude', cwd: w.be, where: 'backend', addDir: w.fe, ...w.opt })
    const shell = await h.manager.create(request('A업체'))
    // 세션 ID 를 모르는 Claude 탭(명령어가 비어 있다)은 이어 열 수 없으므로 닫힌다
    const blind = await h.manager.create(request('A업체', { kind: 'claude', claudeCommand: '' }))
    const other = await h.manager.create(request('B업체'))
    await until(() => w.fake.sessions().length === 1)
    await until(() => h!.out(claude.id).includes('새 대화 · session'))
    expect(blind.sessionId).toBe('')
    expect(h.manager.countByClient('A업체')).toBe(3)
    const pids = [claude.pid as number, shell.pid as number, blind.pid as number]

    const r = await h.manager.parkByClient('A업체')
    expect(r).toEqual({ ok: true, closed: 3, left: [] })
    expect(pids.some(isPidAlive)).toBe(false)
    // 같은 탭(id·이름·폴더·세션 ID)이 대기 상태로 남고, 실행 중인 터미널 수에는 세지 않는다
    expect(h.manager.list().map((t) => t.id)).toEqual([claude.id, other.id])
    const parked = h.manager.list()[0]
    expect(parked).toMatchObject({ id: claude.id, title: 'Claude Code', cwd: w.be, addDir: w.fe, state: 'waiting', pid: null, sessionId: SESSION, exitCode: null })
    expect(h.manager.countByClient('A업체')).toBe(0)
    expect(runningCounts(h.manager.list())).toEqual({ 'B업체': 1 })
    expect(h.changes.at(-1)).toEqual(h.manager.list())
    // 저장 목록에서 빠지지 않는다(앱을 껐다 켜도 남는다)
    expect(savedTabsOf(h.manager.list())).toEqual([{ client: 'A업체', sessionId: SESSION, title: 'Claude Code', cwd: w.be, where: 'backend', addDir: w.fe }])
    // 다른 업체의 터미널은 그대로다
    expect(isPidAlive(other.pid as number)).toBe(true)
    // 이미 대기 중인 탭을 한 번 더 멈춰도 그대로 남는다
    expect(await h.manager.parkByClient('A업체')).toEqual({ ok: true, closed: 1, left: [] })
    expect(h.manager.list()[0]).toMatchObject({ id: claude.id, state: 'waiting', sessionId: SESSION })
    expect(await h.manager.parkByClient('C업체')).toEqual({ ok: true, closed: 0, left: [] })

    // 그 업체로 돌아와 탭을 보면: 같은 세션을 이어 연다(첫 프롬프트 없음). 이전 화면 내용은 남는다
    const woke = await h.manager.wake(claude.id, w.opt)
    expect(woke).toMatchObject({ id: claude.id, state: 'running', sessionId: SESSION, context: true })
    await until(() => w.fake.sessions().length === 2)
    const resumed = w.fake.sessions()[1]
    expect(resumed).toMatchObject({ mode: 'resume', session: SESSION })
    expect(resumed.notFound).toBeUndefined()
    expect(resumed.argv.slice(2)).toEqual(['--add-dir', w.fe, '--resume', SESSION, '--settings', w.settingsFile, '--append-system-prompt-file', w.contextFile])
    await until(() => h!.out(claude.id).includes('이어 열기 · session'))
    h.manager.write(claude.id, 'PING\r')
    await until(() => h!.out(claude.id).includes('입력: PING'))
    // 사용자가 직접 닫으면 목록에서 빠진다
    await h.manager.close(claude.id)
    expect(savedTabsOf(h.manager.list())).toEqual([])
  }, SLOW * 2)

  it('대기 탭은 닫으면 목록에서 빠지고, "새 대화로 열기"(다시 시작)는 새 세션 ID 로 연다', async () => {
    const w = restoreWorld('cmd')
    h = harness()
    const a = h.manager.restore({ client: 'A업체', sessionId: '88888888-2222-4333-8444-555555555555', title: 'Claude Code', cwd: w.be, where: 'backend', addDir: '' })
    const b = h.manager.restore({ client: 'A업체', sessionId: '99999999-2222-4333-8444-555555555555', title: 'Claude Code 2', cwd: w.be, where: 'backend', addDir: '' })
    expect(await h.manager.close(a.id)).toEqual({ ok: true, closed: 1, left: [] })
    expect(h.manager.list().map((t) => t.id)).toEqual([b.id])
    const fresh = await h.manager.restart(b.id, w.opt)
    expect(fresh).toMatchObject({ id: b.id, title: 'Claude Code 2', state: 'running', sessionId: SESSION })
    await until(() => w.fake.sessions().length === 1)
    expect(w.fake.sessions()[0]).toMatchObject({ mode: 'new', session: SESSION })
    // 없는 폴더의 대기 탭은 띄우지 않고 알린다
    const gone = h.manager.restore({ client: 'B업체', sessionId: '77777777-2222-4333-8444-555555555555', title: 'Claude Code', cwd: join(w.fake.base, '없는 폴더'), where: 'backend', addDir: '' })
    await expect(h.manager.wake(gone.id, w.opt)).rejects.toThrow('폴더를 찾지 못했습니다')
    expect(h.manager.list().find((t) => t.id === gone.id)?.state).toBe('waiting')
    await expect(h.manager.wake('term-999', w.opt)).rejects.toThrow('터미널을 찾지 못했습니다')
  }, SLOW)

  it('명령어에 세션 옵션이나 --settings 가 이미 있으면 붙이지 않고 그 사실을 탭 정보에 남긴다', async () => {
    h = harness()
    const fake = fakeAccounts()
    const home = join(fake.base, 'home')
    mkdirSync(home)
    const t = await h.manager.create(request('A업체', {
      kind: 'claude', claudeCommand: `${fake.command} --continue --settings "{}"`, settingsFile: join(fake.base, 's.json'),
      env: accountEnv(home, 'default'), account: 'default'
    }))
    expect(t).toMatchObject({ sessionId: '', usage: false, context: false, account: 'default' })
    await until(() => fake.sessions().length === 1)
    expect(fake.sessions()[0].argv.slice(2)).toEqual(['--continue', '--settings', '{}'])
  }, SLOW)

  it('시작 입력을 직접 정한 터미널(로그인 창)은 그 명령을 실행하고, 명령이 끝나면 셸도 끝난다', async () => {
    h = harness()
    const t = await h.manager.create(request(':claude-auth', { kind: 'cmd', startup: `node -e "console.log('LOGIN_'+(6*7))" & exit\r` }))
    await until(() => h!.out(t.id).includes('LOGIN_42'))
    await until(() => h!.manager.list()[0].state === 'exited')
    expect(h.manager.list()[0].exitCode).toBe(0)
  }, SLOW)

  it('셸 탭은 함께 열 폴더를 갖지 않는다', async () => {
    h = harness()
    const t = await h.manager.create(request('A업체', { kind: 'cmd', where: 'frontend', addDir: 'C:\\x' }))
    expect(t).toMatchObject({ where: 'frontend', addDir: '' })
  }, SLOW)

  it('탭 이름은 업체별로 번호를 매긴다', async () => {
    h = harness()
    const a1 = await h.manager.create(request('A업체'))
    const a2 = await h.manager.create(request('A업체'))
    const b1 = await h.manager.create(request('B업체'))
    expect([a1.title, a2.title, b1.title]).toEqual(['cmd', 'cmd 2', 'cmd'])
    expect(new Set([a1.id, a2.id, b1.id]).size).toBe(3)
    await h.manager.close(a1.id)
    const a3 = await h.manager.create(request('A업체'))
    expect(a3.title).toBe('cmd')
  }, SLOW)

  it('닫는 중인 탭의 이름은 바로 다시 쓸 수 있다', async () => {
    h = harness()
    const a1 = await h.manager.create(request('A업체'))
    await h.manager.create(request('A업체'))
    const started = Date.now()
    const closing = h.manager.close(a1.id)
    const a3 = await h.manager.create(request('A업체'))
    expect(a3.title).toBe('cmd')
    expect(h.manager.countByClient('A업체')).toBe(2)
    await closing
    // 닫기는 사용자가 기다릴 만한 시간 안에 끝난다
    expect(Date.now() - started).toBeLessThan(1000)
    expect(h.manager.list().map((t) => t.title)).toEqual(['cmd 2', 'cmd'])
  }, SLOW)

  it('닫거나 스스로 끝난 뒤 콘솔 호스트 프로세스가 남지 않는다', async () => {
    h = harness()
    // 앞 테스트가 닫은 터미널의 콘솔 호스트가 아직 사라지는 중일 수 있으므로(부하가 클 때), 모두 사라진 뒤에 기준을 잡는다
    await until(() => consoleHosts().length === 0, 20000)
    const before = consoleHosts()
    const a = await h.manager.create(request('A업체'))
    const b = await h.manager.create(request('A업체'))
    await until(() => h!.out(b.id).includes('>'))
    expect(consoleHosts().length).toBe(before.length + 2)
    await h.manager.close(a.id)
    h.manager.write(b.id, 'exit\r')
    await until(() => h!.manager.list()[0]?.state === 'exited')
    await until(() => consoleHosts().length === before.length, 8000)
  }, SLOW * 2)

  it('없는 폴더에서는 열지 않는다', async () => {
    h = harness()
    await expect(h.manager.create(request('A업체', { cwd: join(tmpdir(), 'kiri-없는-폴더-xyz') }))).rejects.toThrow('폴더를 찾지 못했습니다')
    expect(h.manager.list()).toEqual([])
  })

  it('없는 터미널을 닫거나 다시 시작하려 하면 조용히 넘어가거나 오류를 알린다', async () => {
    h = harness()
    expect(await h.manager.close('없는-터미널')).toEqual({ ok: true, closed: 0, left: [] })
    await expect(h.manager.restart('없는-터미널', { cols: 80, rows: 24, defaultShell: 'cmd', claudeCommand: '' })).rejects.toThrow('터미널을 찾지 못했습니다')
  })
})
