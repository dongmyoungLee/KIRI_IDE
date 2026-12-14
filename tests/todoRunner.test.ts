import { describe, expect, it } from 'vitest'
import type { ExecOutcome, TodoItem, TodoOutputBatch, TodoRun, TodoSnapshot } from '../src/shared/todo'
import { TodoRunner, type TodoPolicy, type TodoRunnerDeps } from '../src/main/todoRunner'

const OK: ExecOutcome = {
  code: 0, spawnError: '', stderrTail: '', lastText: '',
  result: { isError: false, text: '끝냈습니다', costUsd: 0.25, turns: 3, durationMs: 900 }
}
const FAIL: ExecOutcome = { code: 1, spawnError: '', stderrTail: '무언가 잘못됐습니다', lastText: '', result: null }
const LIMIT: ExecOutcome = { code: 1, spawnError: '', stderrTail: '', lastText: '', result: { isError: true, text: "You've hit your usage limit", costUsd: null, turns: null, durationMs: null } }
const KILLED: ExecOutcome = { code: null, spawnError: '', stderrTail: '', lastText: '', result: null }

interface Pending { id: string; prompt: string; client: string; resolve: (o: ExecOutcome) => void; killed: boolean }

/** 가짜 부품들. 전환·실행을 부른 순서를 calls 에 남긴다. */
function world(init: { items?: TodoItem[] | null; active?: string; policy?: Partial<TodoPolicy> } = {}) {
  const calls: string[] = []
  let saved: TodoItem[] | null = init.items === undefined ? null : init.items
  let saves = 0
  const savedStatuses: string[] = []
  let active = init.active ?? 'A업체'
  let switchBusy = false
  const policy: TodoPolicy = { onFailure: 'stop', timeoutMin: 30, ...init.policy }
  const blocked = new Map<string, string>()
  const switchFail = new Map<string, string>()
  const execThrow = new Map<string, string>()
  /** 프롬프트에 든 글 → 그 항목이 끝날 때의 결과. 없으면 OK. manual 이면 finish() 를 부를 때까지 끝나지 않는다. */
  const outcomes = new Map<string, ExecOutcome>()
  let manual = false
  let manualSwitch: ((r: { ok: boolean; message: string }) => void) | null = null
  let holdSwitch = false
  const pending: Pending[] = []
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = []
  const snapshots: TodoSnapshot[] = []
  const batches: TodoOutputBatch[] = []
  const finished: TodoRun[] = []
  let now = 1000
  let idSeq = 0

  const deps: TodoRunnerDeps = {
    store: {
      load: () => (saved === null ? null : saved.map((t) => ({ ...t }))),
      save: (items) => {
        saves++
        saved = items.map((t) => ({ ...t }))
        savedStatuses.push(items.map((t) => `${t.id}:${t.status}`).join(','))
      },
      logPath: (id) => `C:\\data\\todo-logs\\${id}.log`
    },
    switcher: {
      active: () => active,
      busy: () => switchBusy,
      check: (client) => blocked.get(client) ?? '',
      cancel: () => {
        calls.push('cancelSwitch')
        manualSwitch?.({ ok: false, message: '전환이 취소돼 원래대로 되돌렸습니다.' })
      },
      async switchTo(client) {
        calls.push(`switch:${client}`)
        if (holdSwitch) return new Promise((resolve) => { manualSwitch = resolve })
        if (switchFail.has(client)) return { ok: false, message: switchFail.get(client) ?? '' }
        active = client
        return { ok: true, message: '' }
      }
    },
    exec(req, onLines) {
      calls.push(`exec:${req.item.id}`)
      if (execThrow.has(req.item.id)) throw new Error(execThrow.get(req.item.id))
      onLines([{ kind: 'text', text: `${req.item.prompt} 시작` }])
      let resolve: (o: ExecOutcome) => void = () => undefined
      const done = new Promise<ExecOutcome>((r) => { resolve = r })
      const p: Pending = { id: req.item.id, prompt: req.item.prompt, client: req.item.client, resolve, killed: false }
      pending.push(p)
      if (!manual) {
        const found = [...outcomes.entries()].find(([key]) => req.item.prompt.includes(key))
        resolve(found ? found[1] : OK)
      }
      return {
        done,
        async kill() {
          calls.push(`kill:${req.item.id}`)
          p.killed = true
          resolve(KILLED)
        },
        killSync() { calls.push(`killSync:${req.item.id}`) }
      }
    },
    policy: () => policy,
    onChange: (s) => snapshots.push(s),
    onOutput: (b) => batches.push(b),
    onFinish: (run) => finished.push(run),
    clock: {
      now: () => (now += 10),
      setTimer: (fn, ms) => {
        const t = { fn, ms, cleared: false }
        timers.push(t)
        return t
      },
      clearTimer: (t) => { (t as { cleared: boolean }).cleared = true }
    },
    newId: () => `t-${++idSeq}`
  }
  const runner = new TodoRunner(deps)
  const status = (): string[] => runner.snapshot().items.map((t) => `${t.id}:${t.status}`)
  /** 실행 함수가 불릴 때까지 기다린다(전환 등 앞 단계가 끝나기를) */
  const untilExec = async (n: number): Promise<Pending> => {
    for (let i = 0; i < 200 && pending.length < n; i++) await Promise.resolve()
    if (pending.length < n) throw new Error(`exec 가 ${n}번 불리지 않았습니다`)
    return pending[n - 1]
  }
  const tick = async (): Promise<void> => { for (let i = 0; i < 50; i++) await Promise.resolve() }
  return {
    runner, calls, policy, blocked, switchFail, execThrow, outcomes, pending, timers, snapshots, batches, finished, status, untilExec, tick,
    saved: () => saved, saves: () => saves, savedStatuses,
    setManual: (v: boolean) => { manual = v },
    setHoldSwitch: (v: boolean) => { holdSwitch = v },
    setSwitchBusy: (v: boolean) => { switchBusy = v },
    active: () => active
  }
}

/** A업체 2개 + B업체 1개 */
function seed(w: ReturnType<typeof world>): string[] {
  w.runner.add('A업체', '첫째')
  w.runner.add('A업체', '둘째')
  w.runner.add('B업체', '셋째')
  return w.runner.snapshot().items.map((t) => t.id)
}

describe('TodoRunner 목록 편집', () => {
  it('추가하면 대기 상태로 끝에 붙고 저장된다', () => {
    const w = world()
    const snap = w.runner.add('A업체', '  로그인 화면 고치기\r\n두 번째 줄  ')
    expect(snap.items).toHaveLength(1)
    expect(snap.items[0]).toMatchObject({ id: 't-1', client: 'A업체', prompt: '로그인 화면 고치기\n두 번째 줄', status: 'pending', startedAt: null, logPath: '' })
    expect(w.saved()).toHaveLength(1)
    expect(w.snapshots).toHaveLength(1)
  })
  it('빈 프롬프트와 빈 업체는 받지 않는다', () => {
    const w = world()
    expect(() => w.runner.add('A업체', '   ')).toThrow('할 일 내용을 입력해 주세요.')
    expect(() => w.runner.add('', '할 일')).toThrow('업체를 선택해 주세요.')
    expect(w.saves()).toBe(0)
  })
  it('수정·삭제·되돌리기·순서 바꾸기', () => {
    const w = world()
    const [a, b, c] = seed(w)
    w.runner.update(b, { client: 'B업체', prompt: '둘째 고침' })
    expect(w.runner.snapshot().items[1]).toMatchObject({ client: 'B업체', prompt: '둘째 고침' })
    const removed = w.runner.snapshot().items[1]
    w.runner.remove(b)
    expect(w.status()).toEqual([`${a}:pending`, `${c}:pending`])
    w.runner.restore(removed, 1)
    expect(w.runner.snapshot().items.map((t) => t.id)).toEqual([a, b, c])
    // 이미 있는 항목을 다시 되돌려도 겹치지 않는다
    w.runner.restore(removed, 0)
    expect(w.runner.snapshot().items).toHaveLength(3)
    w.runner.reorder(c, 0)
    expect(w.runner.snapshot().items.map((t) => t.id)).toEqual([c, a, b])
    expect(w.saved()?.map((t) => t.id)).toEqual([c, a, b])
    expect(() => w.runner.remove('없음')).toThrow('할 일을 찾지 못했습니다.')
    expect(() => w.runner.restore({ id: '../x' }, 0)).toThrow('되돌릴 수 없는 항목입니다.')
  })
  it('끝난 항목을 다시 대기로 돌리고, 완료 항목만 모아 지운다', async () => {
    const w = world()
    const [a, b, c] = seed(w)
    w.outcomes.set('둘째', FAIL)
    w.runner.start(null)
    await w.runner.whenIdle()
    expect(w.status()).toEqual([`${a}:done`, `${b}:failed`, `${c}:pending`])
    w.runner.requeue(b)
    expect(w.runner.snapshot().items[1]).toMatchObject({ status: 'pending', startedAt: null, endedAt: null, summary: '', error: '', costUsd: null })
    w.runner.clearDone()
    expect(w.status()).toEqual([`${b}:pending`, `${c}:pending`])
  })
})

describe('TodoRunner 실행', () => {
  it('순서대로 실행하고, 같은 업체가 이어지면 전환하지 않는다', async () => {
    const w = world({ active: 'A업체' })
    const [a, b, c] = seed(w)
    const first = w.runner.start(null)
    expect(first.run).toMatchObject({ phase: 'running', total: 3, ids: [a, b, c] })
    await w.runner.whenIdle()
    expect(w.calls).toEqual([`exec:${a}`, `exec:${b}`, 'switch:B업체', `exec:${c}`])
    expect(w.status()).toEqual([`${a}:done`, `${b}:done`, `${c}:done`])
    const run = w.runner.snapshot().run
    expect(run).toMatchObject({ phase: 'done', done: 3, failed: 0, switches: 1, position: 3, stage: '', message: '' })
    expect(run?.endedAt).not.toBeNull()
    expect(w.finished).toHaveLength(1)
    expect(w.runner.busy).toBe(false)
  })
  it('결과 요약·비용·턴 수·시각·로그 경로를 항목에 적는다', async () => {
    const w = world()
    const [a] = seed(w)
    w.runner.start([a])
    await w.runner.whenIdle()
    const item = w.runner.snapshot().items[0]
    expect(item).toMatchObject({ status: 'done', summary: '끝냈습니다', error: '', costUsd: 0.25, turns: 3, apiMs: 900, logPath: `C:\\data\\todo-logs\\${a}.log` })
    expect(item.startedAt).not.toBeNull()
    expect((item.endedAt ?? 0) > (item.startedAt ?? 0)).toBe(true)
    expect(w.saved()?.[0].status).toBe('done')
  })
  it('현재 업체가 없으면 첫 항목부터 전환한다', async () => {
    const w = world({ active: '' })
    const [a, b, c] = seed(w)
    w.runner.start(null)
    await w.runner.whenIdle()
    expect(w.calls).toEqual(['switch:A업체', `exec:${a}`, `exec:${b}`, 'switch:B업체', `exec:${c}`])
    expect(w.runner.snapshot().run?.switches).toBe(2)
  })
  it('골라서 실행하면 고른 것만, 목록 순서대로 실행한다', async () => {
    const w = world()
    const [a, b, c] = seed(w)
    w.runner.start([c, a])
    await w.runner.whenIdle()
    expect(w.calls).toEqual([`exec:${a}`, 'switch:B업체', `exec:${c}`])
    expect(w.status()).toEqual([`${a}:done`, `${b}:pending`, `${c}:done`])
  })
  it('실행하는 동안 "실행 중"이 저장된다(앱이 꺼져도 다음에 알 수 있게)', async () => {
    const w = world()
    const [a] = seed(w)
    w.setManual(true)
    w.runner.start([a])
    await w.untilExec(1)
    expect(w.saved()?.[0].status).toBe('running')
    expect(w.runner.snapshot().run).toMatchObject({ stage: 'executing', currentId: a, currentClient: 'A업체', position: 1 })
    w.pending[0].resolve(OK)
    await w.runner.whenIdle()
  })
  it('실패하면 멈춘다(기본)', async () => {
    const w = world()
    const [a, b, c] = seed(w)
    w.outcomes.set('둘째', FAIL)
    w.runner.start(null)
    await w.runner.whenIdle()
    expect(w.status()).toEqual([`${a}:done`, `${b}:failed`, `${c}:pending`])
    expect(w.runner.snapshot().items[1].error).toBe('무언가 잘못됐습니다')
    expect(w.runner.snapshot().run).toMatchObject({ phase: 'failed', done: 1, failed: 1, message: '무언가 잘못됐습니다', currentClient: 'A업체' })
    expect(w.calls).not.toContain('switch:B업체')
    expect(w.finished).toHaveLength(1)
  })
  it('건너뛰기 설정이면 실패해도 다음 항목으로 간다', async () => {
    const w = world({ policy: { onFailure: 'skip' } })
    const [a, b, c] = seed(w)
    w.outcomes.set('둘째', FAIL)
    w.runner.start(null)
    await w.runner.whenIdle()
    expect(w.status()).toEqual([`${a}:done`, `${b}:failed`, `${c}:done`])
    expect(w.runner.snapshot().run).toMatchObject({ phase: 'done', done: 2, failed: 1 })
  })
  it('사용량 한도는 건너뛰기 설정이어도 대기열을 멈춘다', async () => {
    const w = world({ policy: { onFailure: 'skip' } })
    const [a, b, c] = seed(w)
    w.outcomes.set('첫째', LIMIT)
    w.runner.start(null)
    await w.runner.whenIdle()
    expect(w.status()).toEqual([`${a}:failed`, `${b}:pending`, `${c}:pending`])
    expect(w.runner.snapshot().items[0].error).toBe('사용량 한도')
    expect(w.runner.snapshot().run).toMatchObject({ phase: 'failed', message: '사용량 한도' })
    expect(w.calls).toEqual([`exec:${a}`])
  })
  it('전환이 실패하면 그 항목은 실패하고 대기열을 멈춘다(건너뛰기 설정이어도)', async () => {
    const w = world({ policy: { onFailure: 'skip' } })
    const [a, b, c] = seed(w)
    w.runner.add('A업체', '넷째')
    w.switchFail.set('B업체', '브랜치를 바꾸지 못했습니다')
    w.runner.start(null)
    await w.runner.whenIdle()
    expect(w.calls).toEqual([`exec:${a}`, `exec:${b}`, 'switch:B업체'])
    expect(w.status().slice(0, 3)).toEqual([`${a}:done`, `${b}:done`, `${c}:failed`])
    expect(w.runner.snapshot().items[2].error).toBe('업체 전환 실패: 브랜치를 바꾸지 못했습니다')
    expect(w.runner.snapshot().items[3].status).toBe('pending')
    expect(w.runner.snapshot().run).toMatchObject({ phase: 'failed', switches: 0 })
    expect(w.active()).toBe('A업체')
  })
  it('"이 항목 뒤에 멈춤": 지금 항목은 끝까지 하고 다음은 대기로 남긴다', async () => {
    const w = world()
    const [a, b, c] = seed(w)
    w.setManual(true)
    w.runner.start(null)
    const p = await w.untilExec(1)
    expect(w.runner.stop('afterItem').run?.stop).toBe('afterItem')
    expect(p.killed).toBe(false)
    p.resolve(OK)
    await w.runner.whenIdle()
    expect(w.status()).toEqual([`${a}:done`, `${b}:pending`, `${c}:pending`])
    expect(w.runner.snapshot().run).toMatchObject({ phase: 'stopped', done: 1 })
    expect(w.calls).toEqual([`exec:${a}`])
  })
  it('"지금 중단": 프로세스를 종료하고 그 항목은 중단됨, 나머지는 대기', async () => {
    const w = world()
    const [a, b, c] = seed(w)
    w.setManual(true)
    w.runner.start(null)
    await w.untilExec(1)
    w.runner.stop('now')
    await w.runner.whenIdle()
    expect(w.calls).toEqual([`exec:${a}`, `kill:${a}`])
    expect(w.status()).toEqual([`${a}:interrupted`, `${b}:pending`, `${c}:pending`])
    expect(w.runner.snapshot().items[0].error).toBe('사용자가 중단했습니다.')
    expect(w.runner.snapshot().run).toMatchObject({ phase: 'stopped', stop: 'now', done: 0, failed: 0 })
  })
  it('"이 항목 뒤에 멈춤"을 건 뒤에도 "지금 중단"으로 바꿀 수 있다', async () => {
    const w = world()
    const [a] = seed(w)
    w.setManual(true)
    w.runner.start(null)
    await w.untilExec(1)
    w.runner.stop('afterItem')
    w.runner.stop('now')
    w.runner.stop('afterItem')
    await w.runner.whenIdle()
    expect(w.runner.snapshot().items[0].status).toBe('interrupted')
    expect(w.calls).toEqual([`exec:${a}`, `kill:${a}`])
  })
  it('전환하는 중에 "지금 중단"하면 전환을 취소하고 실행하지 않는다', async () => {
    const w = world({ active: 'B업체' })
    const [a, b] = seed(w)
    w.setHoldSwitch(true)
    w.runner.start(null)
    await w.tick()
    expect(w.runner.snapshot().run?.stage).toBe('switching')
    w.runner.stop('now')
    await w.runner.whenIdle()
    expect(w.calls).toEqual(['switch:A업체', 'cancelSwitch'])
    expect(w.status().slice(0, 2)).toEqual([`${a}:interrupted`, `${b}:pending`])
    expect(w.runner.snapshot().run?.phase).toBe('stopped')
  })
  it('제한 시간을 넘기면 프로세스를 종료하고 실패로 둔다', async () => {
    const w = world({ policy: { timeoutMin: 5 } })
    const [a, b] = seed(w)
    w.setManual(true)
    w.runner.start(null)
    await w.untilExec(1)
    expect(w.timers).toHaveLength(1)
    expect(w.timers[0].ms).toBe(5 * 60000)
    w.timers[0].fn()
    await w.runner.whenIdle()
    expect(w.calls).toEqual([`exec:${a}`, `kill:${a}`])
    expect(w.runner.snapshot().items[0]).toMatchObject({ status: 'failed', error: '제한 시간(5분)을 넘겨 중단했습니다.' })
    expect(w.runner.snapshot().items[1].status).toBe('pending')
    expect(w.runner.snapshot().run).toMatchObject({ phase: 'failed', message: '제한 시간(5분)을 넘겨 중단했습니다.' })
    expect(b).toBeTruthy()
  })
  it('항목이 제때 끝나면 타이머를 지우고, 제한 시간이 0 이면 타이머를 걸지 않는다', async () => {
    const w = world({ policy: { timeoutMin: 5 } })
    seed(w)
    w.runner.start(null)
    await w.runner.whenIdle()
    expect(w.timers).toHaveLength(3)
    expect(w.timers.every((t) => t.cleared)).toBe(true)
    const none = world({ policy: { timeoutMin: 0 } })
    seed(none)
    none.runner.start(null)
    await none.runner.whenIdle()
    expect(none.timers).toHaveLength(0)
  })
  it('실행할 수 없는 업체: 기본은 실패로 멈추고, 건너뛰기 설정이면 "건너뜀"으로 두고 계속한다', async () => {
    const stop = world()
    const [a, b, c] = seed(stop)
    stop.blocked.set('A업체', '등록되지 않은 업체입니다: A업체')
    stop.runner.start(null)
    await stop.runner.whenIdle()
    expect(stop.status()).toEqual([`${a}:failed`, `${b}:pending`, `${c}:pending`])
    expect(stop.calls).toEqual([])
    expect(stop.runner.snapshot().run?.phase).toBe('failed')

    const skip = world({ policy: { onFailure: 'skip' } })
    const [x, y, z] = seed(skip)
    skip.blocked.set('A업체', '등록되지 않은 업체입니다: A업체')
    skip.runner.start(null)
    await skip.runner.whenIdle()
    expect(skip.status()).toEqual([`${x}:skipped`, `${y}:skipped`, `${z}:done`])
    expect(skip.runner.snapshot().items[0].error).toBe('등록되지 않은 업체입니다: A업체')
    expect(skip.runner.snapshot().run).toMatchObject({ phase: 'done', done: 1, skipped: 2 })
  })
  it('프로세스를 띄우지 못하면(폴더 없음 등) 그 사유로 실패한다', async () => {
    const w = world()
    const [a, b] = seed(w)
    w.execThrow.set(a, '실행할 폴더가 없습니다. 백엔드 폴더를 찾지 못했습니다: C:\\none')
    w.runner.start(null)
    await w.runner.whenIdle()
    expect(w.runner.snapshot().items[0]).toMatchObject({ status: 'failed', error: '실행할 폴더가 없습니다. 백엔드 폴더를 찾지 못했습니다: C:\\none' })
    expect(w.runner.snapshot().items[1].status).toBe('pending')
    expect(b).toBeTruthy()
  })
  it('실행을 기다리는 사이에 지운 항목은 넘어가고, 고친 프롬프트로 실행한다', async () => {
    const w = world()
    const [a, b, c] = seed(w)
    w.setManual(true)
    w.runner.start(null)
    const first = await w.untilExec(1)
    w.runner.remove(b)
    w.runner.update(c, { prompt: '셋째 고침' })
    expect(() => w.runner.update(a, { prompt: 'x' })).toThrow('실행 중인 할 일은 바꿀 수 없습니다.')
    expect(() => w.runner.remove(a)).toThrow('실행 중인 할 일은 바꿀 수 없습니다.')
    first.resolve(OK)
    const second = await w.untilExec(2)
    expect(second).toMatchObject({ id: c, prompt: '셋째 고침' })
    second.resolve(OK)
    await w.runner.whenIdle()
    expect(w.status()).toEqual([`${a}:done`, `${c}:done`])
    expect(w.runner.snapshot().run).toMatchObject({ phase: 'done', done: 2 })
  })
  it('실행 중에는 다시 시작할 수 없고, 대기 항목이 없거나 전환 중이면 시작하지 않는다', async () => {
    const w = world()
    expect(() => w.runner.start(null)).toThrow('실행할 대기 항목이 없습니다.')
    seed(w)
    w.setSwitchBusy(true)
    expect(() => w.runner.start(null)).toThrow('업체 전환이 진행 중입니다.')
    w.setSwitchBusy(false)
    w.setManual(true)
    w.runner.start(null)
    expect(() => w.runner.start(null)).toThrow('할 일이 이미 실행 중입니다.')
    await w.untilExec(1)
    await w.runner.dispose()
    expect(w.runner.busy).toBe(false)
    expect(w.runner.snapshot().items[0].status).toBe('interrupted')
  })
  it('실행 중인 항목의 출력을 들고 있다가 화면에 다시 준다', async () => {
    const w = world({ active: '' })
    const [a] = seed(w)
    w.runner.start([a])
    await w.runner.whenIdle()
    expect(w.runner.liveOutput(a)?.map((l) => l.text)).toEqual(['현재 없음 → A업체 전환 중…', 'A업체 전환 완료', '첫째 시작'])
    expect(w.runner.liveOutput('다른것')).toBeNull()
    expect(w.batches[0]).toEqual({ id: a, lines: [], reset: true })
    expect(w.batches.every((b) => b.id === a)).toBe(true)
  })
})

describe('TodoRunner 재시작 복구', () => {
  const stale = (status: TodoItem['status']): TodoItem => ({
    id: `t-${status}`, client: 'A업체', prompt: 'p', status, createdAt: 1, startedAt: 5, endedAt: null,
    summary: '', error: '', logPath: '', costUsd: null, turns: null, apiMs: null
  })
  it('"실행 중"으로 남아 있던 항목은 "중단됨"으로 바뀌어 저장된다', () => {
    const w = world({ items: [stale('running'), stale('pending'), stale('done')] })
    expect(w.status()).toEqual(['t-running:interrupted', 't-pending:pending', 't-done:done'])
    expect(w.saved()?.[0]).toMatchObject({ status: 'interrupted', error: '앱이 실행 도중 종료됐습니다.' })
    expect(w.saved()?.[0].endedAt).not.toBeNull()
    expect(w.runner.snapshot().run).toBeNull()
  })
  it('바뀐 것이 없으면 저장하지 않는다', () => {
    const w = world({ items: [stale('pending')] })
    expect(w.saves()).toBe(0)
    expect(world().saves()).toBe(0)
  })
})
