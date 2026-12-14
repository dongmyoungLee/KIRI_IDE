import { beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { planTodoLaunch, type TodoLaunch, type TodoOutLine } from '../src/shared/todo'
import { findCommand, runTodoProcess } from '../src/main/todoExec'
import { isPidAlive, waitGone } from '../src/main/processTree'
import type { RateLimitEvent } from '../src/shared/claudeAccount'

const FAKE = resolve(__dirname, 'fixtures', 'fakeClaude.cjs')
const FAKE_CMD = resolve(__dirname, 'fixtures', 'fakeClaude.cmd')

let dir: string
let cwd: string
let other: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kiri-todo-'))
  cwd = join(dir, 'be')
  other = join(dir, 'my fe')
  mkdirSync(cwd)
  mkdirSync(other)
})

interface Call { cwd: string; argv: string[]; prompt: string; pid: number; childPid: number | null }
function calls(): Call[] {
  return readFileSync(join(dir, 'fake', 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Call)
}
function ctl(value: Record<string, unknown>): void {
  mkdirSync(join(dir, 'fake'), { recursive: true })
  writeFileSync(join(dir, 'fake', 'ctl.json'), JSON.stringify(value))
}
function launchOf(base: string, exe: string): TodoLaunch {
  const l = planTodoLaunch(base, other, exe)
  if ('error' in l) throw new Error(l.error)
  return l
}
const direct = (): TodoLaunch => launchOf(`node "${FAKE}" --fake-dir "${join(dir, 'fake')}" --dangerously-skip-permissions`, process.execPath)
const viaShell = (): TodoLaunch => launchOf(`"${FAKE_CMD}" --fake-dir "${join(dir, 'fake')}" --dangerously-skip-permissions`, FAKE_CMD)

function run(launch: TodoLaunch, prompt: string) {
  const lines: TodoOutLine[] = []
  const logPath = join(dir, 'logs', 't-1.log')
  const handle = runTodoProcess({ prompt, cwd, launch, logPath, notes: ['업체: A업체'] }, { onLines: (l) => lines.push(...l) })
  return { handle, lines, logPath }
}

const PROMPT = '로그인 버튼 색을 "파랑"으로 바꿔줘 & echo 100% | del\n둘째 줄 $(whoami) `x`'

describe('findCommand', () => {
  const opt = (files: string[]) => ({ pathDirs: ['C:\\a', 'C:\\b'], exts: ['.COM', '.EXE', '.BAT', '.CMD'], exists: (p: string) => files.includes(p) })
  it('폴더 순서대로, 폴더 안에서는 확장자 순서대로 찾는다', () => {
    expect(findCommand('claude', opt(['C:\\b\\claude.EXE', 'C:\\a\\claude.CMD']))).toBe('C:\\a\\claude.CMD')
    expect(findCommand('claude', opt(['C:\\b\\claude.CMD', 'C:\\b\\claude.EXE']))).toBe('C:\\b\\claude.EXE')
    expect(findCommand('claude', opt([]))).toBe('')
    expect(findCommand('', opt([]))).toBe('')
  })
  it('확장자를 적었으면 그 이름 그대로, 경로를 적었으면 그 자리에서만 찾는다', () => {
    expect(findCommand('claude.exe', opt(['C:\\b\\claude.exe']))).toBe('C:\\b\\claude.exe')
    expect(findCommand('C:\\x\\claude', opt(['C:\\x\\claude.EXE', 'C:\\a\\claude.EXE']))).toBe('C:\\x\\claude.EXE')
    expect(findCommand('C:\\x\\claude.cmd', opt(['C:\\a\\claude.cmd']))).toBe('')
  })
})

describe('runTodoProcess', () => {
  it('인자 배열로 띄운다: 프롬프트는 stdin 으로만 가고, cwd 와 인자가 그대로 전달된다', async () => {
    const launch = direct()
    expect(launch.shell).toBe(false)
    const r = run(launch, PROMPT)
    const outcome = await r.handle.done
    expect(outcome.code).toBe(0)
    expect(outcome.spawnError).toBe('')
    expect(outcome.result).toMatchObject({ isError: false, text: '끝냈습니다: 로그인 버튼 색을 "파랑"으로 바꿔줘 & echo 100% | del', turns: 3, costUsd: 0.0123 })
    const [call] = calls()
    expect(call.prompt).toBe(PROMPT)
    expect(call.cwd.toLowerCase()).toBe(cwd.toLowerCase())
    expect(call.argv).toEqual(['--fake-dir', join(dir, 'fake'), '--dangerously-skip-permissions', '-p', '--output-format', 'stream-json', '--verbose', '--add-dir', other])
    expect(call.argv.join(' ')).not.toContain('로그인')
  })
  it('.cmd 는 셸을 거쳐 띄운다: 그래도 프롬프트는 stdin 으로만 가고 공백 든 경로가 한 인자로 간다', async () => {
    const launch = viaShell()
    expect(launch.shell).toBe(true)
    expect(launch.commandLine).not.toContain('로그인')
    const r = run(launch, PROMPT)
    const outcome = await r.handle.done
    expect(outcome.code).toBe(0)
    const [call] = calls()
    expect(call.prompt).toBe(PROMPT)
    expect(call.cwd.toLowerCase()).toBe(cwd.toLowerCase())
    expect(call.argv).toEqual(['--fake-dir', join(dir, 'fake'), '--dangerously-skip-permissions', '-p', '--output-format', 'stream-json', '--verbose', '--add-dir', other])
  })
  it('사람이 읽을 수 있는 줄을 넘기고, 모르는 형태는 원문으로 보여 준다', async () => {
    const r = run(direct(), '첫 줄')
    await r.handle.done
    expect(r.lines.map((l) => l.kind)).toEqual(['info', 'text', 'tool', 'raw', 'result'])
    expect(r.lines[1].text).toBe('작업을 시작합니다: 첫 줄')
    expect(r.lines[2].text).toBe('Bash: git status --short')
    expect(r.lines[3].text).toContain('mystery_event')
  })
  it('출력에 지나가는 사용량 이벤트(rate_limit_event)를 넘긴다: 여러 번 와도 모두, 화면 줄에는 섞지 않고 로그에는 원문을 남긴다', async () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 3600
    ctl({ rateEvents: [
      { status: 'allowed', rateLimitType: 'five_hour', resetsAt, unifiedWindows: { five_hour: { utilization: 0.42, resetsAt, status: 'allowed' } } },
      { late: true, status: 'allowed', rateLimitType: 'seven_day', unifiedWindows: { seven_day: { utilization: 0.18, resetsAt }, seven_day_fable: { utilization: 0.3, resetsAt } } }
    ] })
    const lines: TodoOutLine[] = []
    const events: RateLimitEvent[] = []
    const logPath = join(dir, 'logs', 't-2.log')
    const handle = runTodoProcess(
      { prompt: '첫 줄', cwd, launch: direct(), logPath, notes: [] },
      { onLines: (l) => lines.push(...l), onRateLimit: (e) => events.push(e) }
    )
    expect((await handle.done).code).toBe(0)
    expect(events.map((e) => e.windows.map((w) => [w.key, Math.round(w.usedPercentage)]))).toEqual([[['five_hour', 42]], [['seven_day', 18], ['seven_day_fable', 30]]])
    expect(events[0].windows[0].resetsAt).toBe(resetsAt * 1000)
    expect(lines.map((l) => l.kind)).toEqual(['info', 'text', 'tool', 'raw', 'result'])
    expect(readFileSync(logPath, 'utf8').split('\n').filter((l) => l.startsWith('{"type":"rate_limit_event"'))).toHaveLength(2)

    // 기본(주간 창 하나, 실제 출력과 같은 모양)과 이벤트가 없는 실행
    ctl({})
    const one: RateLimitEvent[] = []
    await runTodoProcess({ prompt: 'x', cwd, launch: direct(), logPath, notes: [] }, { onLines: () => undefined, onRateLimit: (e) => one.push(e) }).done
    expect(one.map((e) => e.windows.map((w) => [w.key, w.usedPercentage, w.limited]))).toEqual([[['seven_day', 35, false]]])
    ctl({ rateEvents: null })
    const none: RateLimitEvent[] = []
    await runTodoProcess({ prompt: 'x', cwd, launch: direct(), logPath, notes: [] }, { onLines: () => undefined, onRateLimit: (e) => none.push(e) }).done
    expect(none).toEqual([])
  })
  it('로그 파일에 머리말과 원문을 기록한다', async () => {
    const r = run(direct(), '첫 줄\n둘째 줄')
    await r.handle.done
    const log = readFileSync(r.logPath, 'utf8').split('\n')
    expect(log[0]).toBe('# 업체: A업체')
    expect(log).toContain(`# 폴더: ${cwd}`)
    expect(log).toContain('# > 첫 줄')
    expect(log).toContain('# > 둘째 줄')
    expect(log.some((l) => l.startsWith('# 명령: node '))).toBe(true)
    expect(log.some((l) => l.startsWith('{"type":"result"'))).toBe(true)
    expect(log.some((l) => l.startsWith('{"type":"mystery_event"'))).toBe(true)
    expect(log).toContain('# 종료 코드 0')
  })
  it('종료 코드와 오류 출력을 돌려준다', async () => {
    ctl({ exitCode: 3, stderr: '권한이 없습니다', noResult: true })
    const r = run(direct(), 'x')
    const outcome = await r.handle.done
    expect(outcome).toMatchObject({ code: 3, result: null, stderrTail: '권한이 없습니다', lastText: '작업을 시작합니다: x' })
    expect(r.lines).toContainEqual({ kind: 'error', text: '권한이 없습니다' })
    expect(readFileSync(r.logPath, 'utf8')).toContain('[stderr] 권한이 없습니다')
  })
  it('긴 출력도 줄을 놓치지 않는다', async () => {
    ctl({ lines: 3000 })
    const r = run(direct(), 'x')
    const outcome = await r.handle.done
    expect(outcome.code).toBe(0)
    expect(r.lines.filter((l) => l.kind === 'text')).toHaveLength(3001)
    expect(outcome.lastText).toBe('줄 3000')
    expect(outcome.result?.isError).toBe(false)
  })
  it('실행 파일이 없으면 던지지 않고 사유를 돌려준다', async () => {
    const launch: TodoLaunch = { shell: false, file: join(dir, 'none.exe'), args: [], commandLine: '', display: 'none', warnings: [] }
    const outcome = await run(launch, 'x').handle.done
    expect(outcome.code).toBeNull()
    expect(outcome.spawnError).not.toBe('')
  })
  it('kill 은 손자 프로세스까지 종료한다(셸을 거친 경우 포함)', async () => {
    ctl({ hang: true, child: true })
    const r = run(viaShell(), 'x')
    // 가짜가 손자를 띄우고 기록을 남길 때까지 기다린다
    let call: Call | null = null
    for (let i = 0; i < 200 && call === null; i++) {
      await new Promise((done) => setTimeout(done, 50))
      try {
        call = calls()[0] ?? null
      } catch {
        call = null
      }
    }
    expect(call).not.toBeNull()
    const pids = [call?.pid ?? 0, call?.childPid ?? 0]
    expect(pids.every((p) => p > 0 && isPidAlive(p))).toBe(true)
    await r.handle.kill()
    const outcome = await r.handle.done
    expect(outcome.code).not.toBe(0)
    expect(await waitGone(pids, 5000)).toEqual([])
  }, 30000)
})
