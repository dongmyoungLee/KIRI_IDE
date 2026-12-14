import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:net'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ClientProfile, ServiceConfig } from '../src/shared/client'
import type { LogBatch, LogLine, ServerSnapshot } from '../src/shared/server'
import { canConnect, isPidAlive, parseTaskkillPids } from '../src/main/processTree'
import { ServerRunner, mergeEnv, type ExtraEnv } from '../src/main/serverRunner'

const FAKE = join(__dirname, 'fixtures', 'fakeServer.cjs')
const HOST = '127.0.0.1'

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.on('error', reject)
    s.listen(0, HOST, () => {
      const addr = s.address()
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0
      s.close(() => resolve(port))
    })
  })
}

function listen(port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const s = createServer((socket) => socket.end())
    s.on('error', reject)
    s.listen(port, HOST, () => resolve(s))
  })
}

function config(args: string, port: number | null, over: Partial<ServiceConfig> = {}): ServiceConfig {
  return {
    path: mkdtempSync(join(tmpdir(), 'siide-run-')),
    branch: 'main',
    command: `node "${FAKE}" ${args}`,
    cwd: '.',
    url: port === null ? '' : `http://${HOST}:${port}`,
    ...over
  }
}

async function until(cond: () => boolean | Promise<boolean>, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await cond()) return
    await new Promise((r) => setTimeout(r, 40))
  }
  throw new Error('조건이 시간 안에 충족되지 않았습니다')
}

const texts = (lines: LogLine[]): string[] => lines.map((l) => l.text)
const pidsIn = (lines: LogLine[]): number[] =>
  lines.flatMap((l) => { const m = /pid (\d+)/.exec(l.text); return m ? [Number(m[1])] : [] })

let runner: ServerRunner | null = null
afterEach(async () => {
  if (runner) await runner.dispose()
  runner = null
})

describe('parseTaskkillPids', () => {
  it('영문 출력에서 종료된 PID 를 뽑는다', () => {
    const out = 'SUCCESS: The process with PID 4321 (child process of PID 1200) has been terminated.\r\n' +
      'SUCCESS: The process with PID 1200 (child process of PID 800) has been terminated.\r\n'
    expect(parseTaskkillPids(out)).toEqual([4321, 1200])
  })
  it('한글 출력에서도 뽑는다', () => {
    const out = '성공: PID 4321인 프로세스(PID 1200인 자식 프로세스)가 종료되었습니다.\r\n성공: PID 1200인 프로세스(PID 800인 자식 프로세스)가 종료되었습니다.'
    expect(parseTaskkillPids(out)).toEqual([4321, 1200])
  })
  it('PID 가 없는 출력은 빈 목록, 중복은 한 번만', () => {
    expect(parseTaskkillPids('ERROR: The process "99" not found.')).toEqual([])
    expect(parseTaskkillPids('PID 5 x\nPID 5 y')).toEqual([5])
  })
})

describe('ServerRunner', () => {
  it('시작하면 starting 을 거쳐 포트가 열릴 때 running 이 되고 로그가 모인다', async () => {
    const port = await freePort()
    const states: string[] = []
    const batches: LogBatch[] = []
    runner = new ServerRunner({
      onStatus: (s: ServerSnapshot) => states.push(s.services.frontend.state),
      onLogs: (b) => batches.push(b)
    })
    const r = await runner.start('A업체', 'frontend', config(`--port ${port} --delay 400 --name fe`, port))
    expect(r).toEqual({ ok: true })
    expect(runner.snapshot().active).toBe('A업체')
    expect(runner.snapshot().services.frontend.state).toBe('starting')
    const settled = await runner.waitUntilSettled('frontend', 8000)
    expect(settled.state).toBe('running')
    expect(states).toContain('starting')
    expect(states[states.length - 1]).toBe('running')
    expect(await canConnect(HOST, port, 500)).toBe(true)

    await until(() => texts(runner!.getLogs('frontend')).some((t) => t.startsWith('App running at')))
    const lines = runner.getLogs('frontend')
    expect(lines[0].mark).toBe(true)
    expect(lines[0].text).toMatch(/^── 시작 \d\d:\d\d:\d\d · node .* ──$/)
    const byText = (t: string): LogLine => lines.find((l) => l.text.includes(t)) as LogLine
    expect(byText('색 코드가 든 줄').text).toBe('DONE  색 코드가 든 줄')
    expect(byText('WARN  사용되지').level).toBe('warn')
    expect(byText('ERROR GET').level).toBe('error')
    expect(byText('stderr 로 나온 평범한 줄').level).toBe('info')
    expect(lines.every((l, i) => i === 0 || l.seq === lines[i - 1].seq + 1)).toBe(true)

    // 화면으로는 묶어서 보낸다: 보낸 줄을 이으면 보관된 줄과 같다
    await until(() => batches.flatMap((b) => b.lines).length === runner!.getLogs('frontend').length)
    expect(batches.every((b) => b.service === 'frontend')).toBe(true)
    expect(batches.flatMap((b) => b.lines)).toEqual(runner.getLogs('frontend'))
  })

  it('url 이 없으면 프로세스가 떠도 starting 이고, 프로세스(트리)가 포트를 듣기 시작하면 running 과 그 포트', async () => {
    const port = await freePort()
    runner = new ServerRunner({ treePollMs: 200 })
    const r = await runner.start('A업체', 'backend', config(`--port ${port} --delay 1500 --name be`, null))
    expect(r.ok).toBe(true)
    expect(runner.snapshot().services.backend.state).toBe('starting')
    expect(runner.snapshot().services.frontend.state).toBe('stopped')
    await new Promise((res) => setTimeout(res, 700))
    expect(runner.snapshot().services.backend.state).toBe('starting')
    const settled = await runner.waitUntilSettled('backend', 15000)
    expect(settled).toMatchObject({ state: 'running', ports: [port], noPort: false })
    expect(await canConnect(HOST, port, 500)).toBe(true)
  }, 30000)

  it('url 이 없고 손자 프로세스가 포트를 열어도(npm run → node) 트리에서 찾아 running', async () => {
    const port = await freePort()
    runner = new ServerRunner({ treePollMs: 300 })
    await runner.start('A업체', 'backend', config(`--child --port ${port} --delay 800`, null))
    const settled = await runner.waitUntilSettled('backend', 25000)
    expect(settled).toMatchObject({ state: 'running', ports: [port] })
  }, 40000)

  it('url 이 없고 끝내 포트를 듣지 않으면 제한 시간 뒤 running(포트 확인 못 함)', async () => {
    runner = new ServerRunner({ readyTimeoutMs: 600, treePollMs: 100, treePorts: async () => [] })
    await runner.start('A업체', 'backend', config('--name worker', null))
    expect(runner.snapshot().services.backend.state).toBe('starting')
    const settled = await runner.waitUntilSettled('backend', 5000)
    expect(settled).toMatchObject({ state: 'running', ports: [], noPort: true })
    expect(texts(runner.getLogs('backend')).some((t) => t.startsWith('── 포트 확인 못 함'))).toBe(true)
  })

  it('url 이 없고 포트를 기다리는 동안 죽으면 exited', async () => {
    runner = new ServerRunner({ treePollMs: 100, treePorts: async () => [] })
    await runner.start('A업체', 'backend', config('--exit-after 300 --code 1', null))
    const settled = await runner.waitUntilSettled('backend', 5000)
    expect(settled).toMatchObject({ state: 'exited', exitCode: 1 })
  })

  it('포트를 확인할 수 없는 환경이면(null) 예전처럼 프로세스가 뜨면 running(포트 확인 못 함)', async () => {
    runner = new ServerRunner({ treePorts: async () => null })
    await runner.start('A업체', 'backend', config('--name be', null))
    const settled = await runner.waitUntilSettled('backend', 5000)
    expect(settled).toMatchObject({ state: 'running', noPort: true })
  })

  it('nodemon 처럼 자식이 바뀌어도 매번 다시 확인한다', async () => {
    let calls = 0
    runner = new ServerRunner({ treePollMs: 50, treePorts: async () => (++calls >= 3 ? [8082, 81] : []) })
    await runner.start('A업체', 'backend', config('--name be', null))
    const settled = await runner.waitUntilSettled('backend', 5000)
    expect(settled.ports).toEqual([8082, 81])
    expect(calls).toBe(3)
  })

  it('종료하면 손자 프로세스까지 사라지고 포트가 닫힌다', async () => {
    const port = await freePort()
    runner = new ServerRunner()
    await runner.start('A업체', 'frontend', config(`--child --port ${port} --name tree`, port))
    expect((await runner.waitUntilSettled('frontend', 8000)).state).toBe('running')
    await until(() => pidsIn(runner!.getLogs('frontend')).length >= 3)
    const pids = pidsIn(runner.getLogs('frontend'))
    expect(pids.every((p) => isPidAlive(p))).toBe(true)

    const r = await runner.stop('frontend')
    expect(r).toEqual({ ok: true })
    expect(runner.snapshot().services.frontend.state).toBe('stopped')
    expect(runner.snapshot().active).toBe('')
    expect(await canConnect(HOST, port, 300)).toBe(false)
    expect(pids.filter((p) => isPidAlive(p))).toEqual([])
    const lines = runner.getLogs('frontend')
    expect(lines[lines.length - 1].text).toMatch(/^── 종료 \d\d:\d\d:\d\d ──$/)
  })

  it('스스로 끝나면 exited 와 종료 코드', async () => {
    runner = new ServerRunner()
    await runner.start('A업체', 'backend', config('--exit-after 300 --code 3', null))
    await until(() => runner!.snapshot().services.backend.state === 'exited')
    const st = runner.snapshot().services.backend
    expect(st.exitCode).toBe(3)
    expect(st.pid).toBeNull()
    expect(runner.snapshot().active).toBe('A업체')
    await until(() => texts(runner!.getLogs('backend')).some((t) => /^── 종료됨 .* · 코드 3 ──$/.test(t)))
  })

  it('포트가 열리기 전에 죽으면 starting 에서 exited 로', async () => {
    const port = await freePort()
    runner = new ServerRunner()
    await runner.start('A업체', 'frontend', config('--exit-after 200 --code 1', port))
    const st = await runner.waitUntilSettled('frontend', 8000)
    expect(st.state).toBe('exited')
    expect(st.exitCode).toBe(1)
  })

  it('포트를 쓰는 프로그램을 종료하지 못하면(이 앱 자신) 시작하지 않고 오류', async () => {
    const port = await freePort()
    const blocker = await listen(port)
    try {
      runner = new ServerRunner()
      const r = await runner.start('A업체', 'frontend', config(`--port ${port}`, port))
      const message = `포트 ${port} 을 쓰고 있는 프로그램을 종료하지 못했습니다. 직접 종료한 뒤 다시 시도해 주세요.`
      expect(r).toEqual({ ok: false, error: message })
      const st = runner.snapshot().services.frontend
      expect(st.state).toBe('error')
      expect(st.error).toBe(message)
      expect(st.pid).toBeNull()
      const last = runner.getLogs('frontend').at(-1) as LogLine
      expect(last.level).toBe('error')
      expect(last.text).toContain(message)
    } finally {
      await new Promise((r) => blocker.close(r))
    }
  })

  it('폴더가 없으면 오류', async () => {
    runner = new ServerRunner()
    const missing = join(mkdtempSync(join(tmpdir(), 'siide-run-')), '없는 폴더')
    const r = await runner.start('A업체', 'backend', config('', null, { path: missing }))
    expect(r).toEqual({ ok: false, error: `폴더를 찾지 못했습니다: ${missing}` })
    expect(runner.snapshot().services.backend.state).toBe('error')

    const base = mkdtempSync(join(tmpdir(), 'siide-run-'))
    const r2 = await runner.start('A업체', 'backend', config('', null, { path: base, cwd: 'src' }))
    expect(r2).toEqual({ ok: false, error: `폴더를 찾지 못했습니다: ${join(base, 'src')}` })
  })

  it('명령이 잘못되면 exited(0 이 아닌 코드)로 끝나고 셸의 오류가 로그에 남는다', async () => {
    runner = new ServerRunner()
    await runner.start('A업체', 'backend', config('', null, { command: 'siide-no-such-command-xyz' }))
    await until(() => runner!.snapshot().services.backend.state === 'exited')
    expect(runner.snapshot().services.backend.exitCode).not.toBe(0)
  })

  it('다른 업체의 서버를 시작하면 기존 업체의 서버를 모두 종료한다', async () => {
    const [p1, p2, p3] = [await freePort(), await freePort(), await freePort()]
    runner = new ServerRunner()
    const a: ClientProfile = { frontend: config(`--port ${p1}`, p1), backend: config(`--port ${p2}`, p2), favorite: false }
    const all = await runner.startAll('A업체', a)
    expect(all).toEqual({ ok: true, frontend: { ok: true }, backend: { ok: true } })
    await runner.waitUntilSettled('frontend', 8000)
    await runner.waitUntilSettled('backend', 8000)
    expect(runner.snapshot().services.backend.state).toBe('running')

    const r = await runner.start('B업체', 'frontend', config(`--port ${p3}`, p3))
    expect(r.ok).toBe(true)
    await runner.waitUntilSettled('frontend', 8000)
    const snap = runner.snapshot()
    expect(snap.active).toBe('B업체')
    expect(snap.services.frontend.state).toBe('running')
    expect(snap.services.backend.state).toBe('stopped')
    expect(await canConnect(HOST, p1, 300)).toBe(false)
    expect(await canConnect(HOST, p2, 300)).toBe(false)
    expect(await canConnect(HOST, p3, 300)).toBe(true)
  })

  it('startAll 은 없는 서비스를 null 로 돌려주고, 실패 사유를 서비스별로 알려 준다', async () => {
    const port = await freePort()
    const blocker = await listen(port)
    try {
      runner = new ServerRunner()
      const r = await runner.startAll('A업체', { frontend: config(`--port ${port}`, port), backend: null, favorite: false })
      expect(r.ok).toBe(false)
      expect(r.backend).toBeNull()
      expect(r.frontend).toEqual({ ok: false, error: expect.stringContaining(`포트 ${port} 을 쓰고 있는 프로그램을 종료하지 못했습니다.`) })
    } finally {
      await new Promise((r) => blocker.close(r))
    }
  })

  it('startAll 은 이미 떠 있는 서비스를 건드리지 않고, restart 옵션이면 다시 띄운다', async () => {
    const port = await freePort()
    runner = new ServerRunner()
    const profile: ClientProfile = { frontend: config(`--port ${port}`, port), backend: null, favorite: false }
    await runner.startAll('A업체', profile)
    await runner.waitUntilSettled('frontend', 8000)
    const pid = runner.snapshot().services.frontend.pid
    await runner.startAll('A업체', profile)
    expect(runner.snapshot().services.frontend.pid).toBe(pid)
    const r = await runner.startAll('A업체', profile, { restart: true })
    expect(r.ok).toBe(true)
    expect(runner.snapshot().services.frontend.pid).not.toBe(pid)
    expect((await runner.waitUntilSettled('frontend', 8000)).state).toBe('running')
  })

  it('stopAll 은 모두 끝난 뒤 결과를 돌려주고 활성 업체를 비운다', async () => {
    const [p1, p2] = [await freePort(), await freePort()]
    runner = new ServerRunner()
    await runner.startAll('A업체', { frontend: config(`--child --port ${p1}`, p1), backend: config(`--port ${p2}`, p2), favorite: false })
    await runner.waitUntilSettled('frontend', 8000)
    await runner.waitUntilSettled('backend', 8000)
    const r = await runner.stopAll()
    expect(r).toEqual({ ok: true, frontend: { ok: true }, backend: { ok: true } })
    expect(runner.snapshot()).toMatchObject({ active: '', services: { frontend: { state: 'stopped' }, backend: { state: 'stopped' } } })
    expect(await canConnect(HOST, p1, 300)).toBe(false)
    expect(await canConnect(HOST, p2, 300)).toBe(false)
  })

  it('대량 출력에서도 최근 5,000줄만 보관하고 묶어서 보낸다', async () => {
    const batches: LogBatch[] = []
    runner = new ServerRunner({ onLogs: (b) => batches.push(b) })
    await runner.start('A업체', 'backend', config('--flood 12000 --exit-after 1500', null))
    await until(() => runner!.snapshot().services.backend.state === 'exited', 15000)
    const lines = runner.getLogs('backend')
    expect(lines.length).toBe(5000)
    expect(texts(lines)).toContain('flood 12000')
    expect(texts(lines)).not.toContain('flood 1')
    expect(batches.length).toBeLessThan(400)
    expect(Math.max(...batches.map((b) => b.lines.length))).toBeLessThanOrEqual(5000)
  }, 20000)

  it('로그를 지우면 비고, 번호는 이어진다', async () => {
    runner = new ServerRunner()
    await runner.start('A업체', 'backend', config('--tick 50', null))
    await until(() => runner!.getLogs('backend').length > 6)
    const lastSeq = (runner.getLogs('backend').at(-1) as LogLine).seq
    runner.clearLogs('backend')
    await until(() => runner!.getLogs('backend').length > 0)
    expect(runner.getLogs('backend')[0].seq).toBeGreaterThan(lastSeq)
  })

  it('killAllSync 는 기다리지 않고 프로세스 트리를 정리한다(앱 종료용)', async () => {
    const port = await freePort()
    runner = new ServerRunner()
    await runner.start('A업체', 'frontend', config(`--child --port ${port}`, port))
    await runner.waitUntilSettled('frontend', 8000)
    runner.killAllSync()
    await until(async () => !(await canConnect(HOST, port, 200)))
  })
})

describe('ServerRunner 백엔드 추가 환경 변수(DB 비밀번호)', () => {
  // 가짜 값만 쓴다
  const SECRET = 'test-pw-123'
  const pwEnv = (value: string, name = 'DB_PASSWORD') => (): ExtraEnv => ({ env: { [name]: value }, notice: '' })

  function envFile(): string {
    return join(mkdtempSync(join(tmpdir(), 'siide-env-')), 'env.jsonl')
  }
  function envLines(file: string): { pid: number; value: string | null }[] {
    if (!existsSync(file)) return []
    return readFileSync(file, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { pid: number; value: string | null })
  }
  /** 로그·상태·화면으로 보낸 묶음 어디에도 값이 없는지 */
  function expectNoSecret(r: ServerRunner, batches: LogBatch[], statuses: ServerSnapshot[]): void {
    const all = JSON.stringify([r.getLogs('frontend'), r.getLogs('backend'), r.snapshot(), batches, statuses])
    expect(all).not.toContain(SECRET)
  }

  it('값이 있으면 백엔드 자식 환경에만 DB_PASSWORD 로 들어가고, 프론트엔드에는 없다. 로그·상태에는 값이 없다', async () => {
    const [feOut, beOut] = [envFile(), envFile()]
    const batches: LogBatch[] = []
    const statuses: ServerSnapshot[] = []
    let asked = 0
    runner = new ServerRunner({
      onLogs: (b) => batches.push(b), onStatus: (s) => statuses.push(s),
      backendEnv: () => { asked++; return pwEnv(SECRET)() }
    })
    const r = await runner.startAll('A업체', {
      frontend: config(`--env-out "${feOut}"`, null), backend: config(`--env-out "${beOut}"`, null), favorite: false
    })
    expect(r.ok).toBe(true)
    await until(() => envLines(feOut).length === 1 && envLines(beOut).length === 1)
    expect(envLines(beOut)[0].value).toBe(SECRET)
    expect(envLines(feOut)[0].value).not.toBe(SECRET)
    expect(envLines(feOut)[0].value ?? null).toBe(process.env.DB_PASSWORD ?? null)
    expect(asked).toBe(1)
    // 실행 명령 구분 줄에는 명령만 있다
    expect(runner.getLogs('backend')[0].text).toMatch(/^── 시작 \d\d:\d\d:\d\d · node .* ──$/)
    expect(runner.snapshot().services.backend.notice).toBe('')
    await until(() => batches.length > 0)
    expectNoSecret(runner, batches, statuses)
  })

  it('값이 비면(넘길 것이 없으면) 변수를 건드리지 않는다', async () => {
    const out = envFile()
    runner = new ServerRunner({ backendEnv: () => ({ env: {}, notice: '' }) })
    await runner.start('A업체', 'backend', config(`--env-out "${out}"`, null))
    await until(() => envLines(out).length === 1)
    expect(envLines(out)[0].value ?? null).toBe(process.env.DB_PASSWORD ?? null)
  })

  it('이름을 바꾸면 그 이름으로 넘긴다', async () => {
    const out = envFile()
    runner = new ServerRunner({ backendEnv: pwEnv(SECRET, 'APP_DB_PASS') })
    await runner.start('A업체', 'backend', config(`--env-out "${out}" --env-name APP_DB_PASS`, null))
    await until(() => envLines(out).length === 1)
    expect(envLines(out)[0].value).toBe(SECRET)
  })

  it('알릴 문구가 있으면 로그와 상태에 남기고(값 없이) 그대로 시작한다', async () => {
    const out = envFile()
    const batches: LogBatch[] = []
    const statuses: ServerSnapshot[] = []
    runner = new ServerRunner({
      onLogs: (b) => batches.push(b), onStatus: (s) => statuses.push(s), treePorts: async () => null,
      backendEnv: () => ({ env: {}, notice: 'DB 비밀번호를 읽지 못했습니다' })
    })
    const r = await runner.start('A업체', 'backend', config(`--env-out "${out}"`, null))
    expect(r.ok).toBe(true)
    await runner.waitUntilSettled('backend', 5000)
    expect(runner.snapshot().services.backend).toMatchObject({ state: 'running', notice: 'DB 비밀번호를 읽지 못했습니다' })
    const noticeLine = runner.getLogs('backend').find((l) => l.text.includes('DB 비밀번호를 읽지 못했습니다'))
    expect(noticeLine).toMatchObject({ level: 'error', mark: true })
    await runner.stop('backend')
    expect(runner.snapshot().services.backend.notice).toBe('')
  })

  it('주입한 함수가 던지면(오류에 값이 섞여 있어도) 변수 없이 시작하고 값은 어디에도 남지 않는다', async () => {
    const out = envFile()
    const batches: LogBatch[] = []
    const statuses: ServerSnapshot[] = []
    runner = new ServerRunner({ onLogs: (b) => batches.push(b), onStatus: (s) => statuses.push(s), backendEnv: () => { throw new Error(SECRET) } })
    const r = await runner.start('A업체', 'backend', config(`--env-out "${out}"`, null))
    expect(r.ok).toBe(true)
    await until(() => envLines(out).length === 1)
    expect(envLines(out)[0].value).not.toBe(SECRET)
    expect(runner.snapshot().services.backend.notice).not.toBe('')
    await until(() => batches.length > 0)
    expectNoSecret(runner, batches, statuses)
  })

  it('포트 충돌로 꺼져 다시 시작할 때도 값을 넘긴다', async () => {
    const port = await freePort()
    const out = envFile()
    const batches: LogBatch[] = []
    const statuses: ServerSnapshot[] = []
    runner = new ServerRunner({ onLogs: (b) => batches.push(b), onStatus: (s) => statuses.push(s), backendEnv: pwEnv(SECRET) })
    // 서버가 포트를 열기 전에 다른 프로세스가 그 포트를 차지한다 → 충돌로 꺼짐 → 그 프로세스를 종료하고 한 번 다시 띄운다
    const r = await runner.start('A업체', 'backend', config(`--port ${port} --delay 2000 --env-out "${out}"`, port))
    expect(r.ok).toBe(true)
    const holder = spawn(process.execPath, ['-e', `require('net').createServer().listen(${port}, '${HOST}'); setInterval(() => {}, 1000)`], { stdio: 'ignore', windowsHide: true })
    try {
      await until(() => canConnect(HOST, port, 200))
      await until(() => envLines(out).length >= 2, 20000)
      expect((await runner.waitUntilSettled('backend', 10000)).state).toBe('running')
      expect(envLines(out).map((l) => l.value)).toEqual([SECRET, SECRET])
      expect(texts(runner.getLogs('backend')).some((t) => t.includes('다시 시작합니다'))).toBe(true)
      expectNoSecret(runner, batches, statuses)
    } finally {
      if (holder.exitCode === null) holder.kill()
    }
  }, 30000)
})

describe('mergeEnv', () => {
  it('넘길 것이 없으면 undefined(부모 환경 그대로)', () => {
    expect(mergeEnv({ PATH: 'x' }, {})).toBeUndefined()
  })
  it('Windows 에서는 대소문자만 다른 기존 변수를 지우고 넣는다', () => {
    const env = mergeEnv({ PATH: 'x', Db_Password: 'old' }, { DB_PASSWORD: 'test-pw-123' }, true)
    expect(env).toEqual({ PATH: 'x', DB_PASSWORD: 'test-pw-123' })
  })
  it('Windows 밖에서는 대소문자를 구분한다', () => {
    const env = mergeEnv({ Db_Password: 'old' }, { DB_PASSWORD: 'test-pw-123' }, false)
    expect(env).toEqual({ Db_Password: 'old', DB_PASSWORD: 'test-pw-123' })
  })
})
