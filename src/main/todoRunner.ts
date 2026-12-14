import type { TodoFailurePolicy } from '@shared/settings'
import {
  LIMIT_REASON, MAX_PROMPT_LENGTH, isTodoId, judge, pickRunnable, readTodoItem, recoverItems, reorder,
  type ExecOutcome, type TodoItem, type TodoOutLine, type TodoOutputBatch, type TodoRun, type TodoSnapshot, type TodoStop
} from '@shared/todo'

/** 화면에 다시 보여 주려고 들고 있는 실행 중 항목의 출력 줄 수 */
export const LIVE_LINE_CAPACITY = 4000

/** 할 일 목록의 저장소(todos.json) */
export interface TodoStoreOps {
  /** 저장된 목록. 파일이 없으면 null */
  load(): TodoItem[] | null
  save(items: readonly TodoItem[]): void
  logPath(id: string): string
}

/** 업체 전환. 기존 스위치 지휘자를 그대로 쓴다. */
export interface TodoSwitchOps {
  /** 지금 코드가 맞춰져 있는 업체. 없으면 '' */
  active(): string
  /** 수동 전환이 진행 중인지 */
  busy(): boolean
  /** 그 업체로 실행할 수 없는 이유(미등록 등). 실행할 수 있으면 '' */
  check(client: string): string
  /** 그 업체로 전환하고 끝날 때까지 기다린다. 던지지 않는다. */
  switchTo(client: string): Promise<{ ok: boolean; message: string }>
  /** 진행 중인 전환에 취소를 요청한다("지금 중단") */
  cancel(): void
}

export interface TodoExecRequest { item: TodoItem; logPath: string }
export interface TodoExecHandle {
  done: Promise<ExecOutcome>
  kill(): Promise<void>
  killSync(): void
}
export interface TodoClock {
  now(): number
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(timer: unknown): void
}
export interface TodoPolicy { onFailure: TodoFailurePolicy; timeoutMin: number }

export interface TodoRunnerDeps {
  store: TodoStoreOps
  switcher: TodoSwitchOps
  /** 그 항목의 프로세스를 띄운다. 띄울 수 없으면(폴더 없음 등) 사유를 담아 던진다. 띄우기 전에 준비할 것(업체 정보 파일)이 있으면 Promise 로 돌려준다. */
  exec(req: TodoExecRequest, onLines: (lines: TodoOutLine[]) => void): TodoExecHandle | Promise<TodoExecHandle>
  /** 실패 시 동작과 제한 시간(설정). 항목마다 다시 읽는다. */
  policy(): TodoPolicy
  onChange(snapshot: TodoSnapshot): void
  onOutput?(batch: TodoOutputBatch): void
  /** 대기열이 끝났을 때(완료·실패·중단) 한 번 */
  onFinish?(run: TodoRun): void
  /** 항목이 사용량 한도에 걸려 실패했을 때(그 계정에 표시를 남긴다) */
  onLimit?(item: TodoItem): void
  clock?: TodoClock
  newId?(): string
}

const REAL_CLOCK: TodoClock = {
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (timer) => clearTimeout(timer as NodeJS.Timeout)
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function cleanPrompt(prompt: unknown): string {
  if (typeof prompt !== 'string' || prompt.trim() === '') throw new Error('할 일 내용을 입력해 주세요.')
  if (prompt.length > MAX_PROMPT_LENGTH) throw new Error(`할 일 내용이 너무 깁니다(최대 ${MAX_PROMPT_LENGTH}자).`)
  return prompt.replace(/\r\n/g, '\n').trim()
}

function cleanClient(client: unknown): string {
  if (typeof client !== 'string' || client.trim() === '') throw new Error('업체를 선택해 주세요.')
  return client
}

/**
 * 할 일 대기열. 목록을 들고(추가·수정·삭제·순서), 실행을 시작하면 항목을 순서대로 처리한다:
 * 다음 항목의 업체가 현재 업체와 다르면 전환한 뒤 그 업체 폴더에서 프로세스를 띄우고, 끝나면 결과를 항목에 적는다.
 * 전환·프로세스·시계·저장소는 모두 주입받는다.
 */
export class TodoRunner {
  private items: TodoItem[]
  private run: TodoRun | null = null
  private running: Promise<void> | null = null
  private handle: TodoExecHandle | null = null
  private live: { id: string; lines: TodoOutLine[] } = { id: '', lines: [] }
  private counter = 0
  private seq = 0
  private readonly clock: TodoClock

  constructor(private readonly deps: TodoRunnerDeps) {
    this.clock = deps.clock ?? REAL_CLOCK
    // 지난 실행에서 "실행 중"으로 남은 항목은 끝을 알 수 없으므로 "중단됨"으로 바꾼다
    const recovered = recoverItems(deps.store.load() ?? [], this.clock.now())
    this.items = recovered.items
    if (recovered.changed) this.persist()
  }

  get busy(): boolean {
    return this.running !== null
  }

  snapshot(): TodoSnapshot {
    return { items: this.items.map((t) => ({ ...t })), run: this.run ? { ...this.run, ids: [...this.run.ids] } : null }
  }

  /** 실행 중인(또는 마지막으로 실행한) 항목의 출력. 그 항목이 아니면 null */
  liveOutput(id: string): TodoOutLine[] | null {
    return this.live.id === id && id !== '' ? this.live.lines.map((l) => ({ ...l })) : null
  }

  /** 저장 폴더가 바뀌었을 때: 새 폴더에 목록이 있으면 그것을 읽고, 없으면 지금 목록을 그리로 저장한다 */
  relocate(): TodoSnapshot {
    if (this.busy) return this.snapshot()
    const loaded = this.deps.store.load()
    if (loaded === null) this.deps.store.save(this.items)
    else this.items = recoverItems(loaded, this.clock.now()).items
    this.emit()
    return this.snapshot()
  }

  // ───────── 목록 편집 ─────────

  add(client: string, prompt: string): TodoSnapshot {
    const item: TodoItem = {
      id: this.newId(), client: cleanClient(client), prompt: cleanPrompt(prompt), status: 'pending', createdAt: this.clock.now(),
      startedAt: null, endedAt: null, summary: '', error: '', logPath: '', costUsd: null, turns: null, apiMs: null
    }
    return this.commit([...this.items, item])
  }

  update(id: string, patch: { client?: string; prompt?: string }): TodoSnapshot {
    const item = this.editable(id)
    const next: TodoItem = {
      ...item,
      client: patch.client === undefined ? item.client : cleanClient(patch.client),
      prompt: patch.prompt === undefined ? item.prompt : cleanPrompt(patch.prompt)
    }
    return this.commit(this.items.map((t) => (t.id === id ? next : t)))
  }

  remove(id: string): TodoSnapshot {
    this.editable(id)
    return this.commit(this.items.filter((t) => t.id !== id))
  }

  /** 방금 뺀 항목을 원래 자리에 되돌린다 */
  restore(raw: unknown, index: number): TodoSnapshot {
    const item = readTodoItem(raw)
    if (!item || item.prompt.trim() === '') throw new Error('되돌릴 수 없는 항목입니다.')
    if (this.items.some((t) => t.id === item.id)) return this.snapshot()
    const at = Number.isFinite(index) ? Math.max(0, Math.min(this.items.length, Math.floor(index))) : this.items.length
    const next = [...this.items]
    next.splice(at, 0, item.status === 'running' ? { ...item, status: 'interrupted' } : item)
    return this.commit(next)
  }

  reorder(id: string, toIndex: number): TodoSnapshot {
    if (!this.items.some((t) => t.id === id)) throw new Error('할 일을 찾지 못했습니다.')
    return this.commit(reorder(this.items, id, Number.isFinite(toIndex) ? toIndex : this.items.length))
  }

  /** 끝난 항목을 다시 대기로 돌린다(지난 결과는 지운다) */
  requeue(id: string): TodoSnapshot {
    const item = this.editable(id)
    if (item.status === 'pending') return this.snapshot()
    const next: TodoItem = { ...item, status: 'pending', startedAt: null, endedAt: null, summary: '', error: '', costUsd: null, turns: null, apiMs: null }
    return this.commit(this.items.map((t) => (t.id === id ? next : t)))
  }

  clearDone(): TodoSnapshot {
    return this.commit(this.items.filter((t) => t.status !== 'done'))
  }

  // ───────── 실행 ─────────

  /** 대기 항목(ids 를 주면 그 가운데 대기인 것)을 순서대로 실행하기 시작한다. 끝나기를 기다리지 않는다. */
  start(ids: readonly string[] | null): TodoSnapshot {
    if (this.busy) throw new Error('할 일이 이미 실행 중입니다.')
    if (this.deps.switcher.busy()) throw new Error('업체 전환이 진행 중입니다. 끝난 뒤에 다시 시도해 주세요.')
    const targets = pickRunnable(this.items, ids === null ? null : ids.filter(isTodoId))
    if (targets.length === 0) throw new Error('실행할 대기 항목이 없습니다.')
    this.run = {
      runId: ++this.counter, phase: 'running', ids: targets.map((t) => t.id), position: 0, total: targets.length,
      currentId: '', currentClient: '', stage: '', startedAt: this.clock.now(), endedAt: null, stop: 'none',
      done: 0, failed: 0, skipped: 0, switches: 0, message: ''
    }
    const run = this.run
    this.running = this.loop(run)
      .catch((e: unknown) => {
        console.error('할 일 실행 중 예기치 않은 오류', e)
        run.phase = 'failed'
        run.message = message(e)
        // 항목이 "실행 중"으로 남지 않게 한다
        this.items = recoverItems(this.items, this.clock.now()).items
        this.persist()
      })
      .finally(() => {
        this.running = null
        this.handle = null
        run.stage = ''
        run.endedAt = this.clock.now()
        this.emit()
        try {
          this.deps.onFinish?.({ ...run, ids: [...run.ids] })
        } catch (e: unknown) {
          console.error('할 일 완료를 알리지 못했습니다', e)
        }
      })
    this.emit()
    return this.snapshot()
  }

  /** afterItem: 지금 항목이 끝나면 멈춘다. now: 프로세스 트리를 종료하고 지금 항목을 "중단됨"으로 둔다. */
  stop(mode: Exclude<TodoStop, 'none'>): TodoSnapshot {
    const run = this.run
    if (!run || !this.busy) return this.snapshot()
    if (mode === 'afterItem') {
      if (run.stop === 'none') run.stop = 'afterItem'
    } else if (run.stop !== 'now') {
      run.stop = 'now'
      if (this.handle) void this.handle.kill()
      else if (run.stage === 'switching') this.deps.switcher.cancel()
    }
    this.emit()
    return this.snapshot()
  }

  /** 진행 중인 실행이 끝날 때까지 기다린다 */
  async whenIdle(): Promise<void> {
    while (this.running) await this.running
  }

  /** 앱 종료: 실행 중이면 지금 중단하고 끝나기를 기다린다 */
  async dispose(): Promise<void> {
    if (!this.busy) return
    this.stop('now')
    await this.whenIdle()
  }

  /** 기다릴 수 없는 순간(프로세스 종료 직전)의 동기 정리 */
  killSync(): void {
    try {
      this.handle?.killSync()
    } catch (e: unknown) {
      console.error('할 일 프로세스를 정리하지 못했습니다', e)
    }
  }

  // ───────── 내부 ─────────

  private newId(): string {
    if (this.deps.newId) return this.deps.newId()
    return `t-${this.clock.now().toString(36)}-${(++this.seq).toString(36)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`
  }

  private editable(id: string): TodoItem {
    const item = this.items.find((t) => t.id === id)
    if (!item) throw new Error('할 일을 찾지 못했습니다.')
    if (item.status === 'running') throw new Error('실행 중인 할 일은 바꿀 수 없습니다.')
    return item
  }

  private commit(next: TodoItem[]): TodoSnapshot {
    this.deps.store.save(next)
    this.items = next
    this.emit()
    return this.snapshot()
  }

  private emit(): void {
    try {
      this.deps.onChange(this.snapshot())
    } catch (e: unknown) {
      console.error('할 일 목록을 전달하지 못했습니다', e)
    }
  }

  private persist(): void {
    try {
      this.deps.store.save(this.items)
    } catch (e: unknown) {
      console.error('할 일 상태를 기록하지 못했습니다', e)
    }
  }

  private patch(id: string, change: Partial<TodoItem>): void {
    this.items = this.items.map((t) => (t.id === id ? { ...t, ...change } : t))
    this.persist()
    this.emit()
  }

  private say(lines: TodoOutLine[], reset = false): void {
    if (reset) this.live.lines = []
    this.live.lines.push(...lines)
    if (this.live.lines.length > LIVE_LINE_CAPACITY) this.live.lines.splice(0, this.live.lines.length - LIVE_LINE_CAPACITY)
    if (lines.length === 0 && !reset) return
    try {
      this.deps.onOutput?.({ id: this.live.id, lines, reset })
    } catch (e: unknown) {
      console.error('할 일 출력을 전달하지 못했습니다', e)
    }
  }

  private async loop(run: TodoRun): Promise<void> {
    for (let i = 0; i < run.ids.length; i++) {
      if (run.stop !== 'none') {
        run.phase = 'stopped'
        run.message = '사용자가 중단했습니다.'
        return
      }
      const id = run.ids[i]
      const item = this.items.find((t) => t.id === id)
      // 실행을 기다리는 사이에 지워졌거나 다른 상태가 된 항목은 넘어간다
      if (!item || item.status !== 'pending') continue
      run.position = i + 1
      run.currentId = id
      run.currentClient = item.client
      const outcome = await this.runItem(run, item)
      if (outcome === 'halt') return
    }
    run.phase = 'done'
  }

  /** 항목 하나를 처리한다. 대기열을 멈춰야 하면 'halt' */
  private async runItem(run: TodoRun, item: TodoItem): Promise<'next' | 'halt'> {
    const { switcher } = this.deps
    const policy = this.deps.policy()
    const id = item.id
    this.live = { id, lines: [] }
    this.say([], true)

    const end = (status: TodoItem['status'], change: Partial<TodoItem>): void => {
      this.patch(id, { status, endedAt: this.clock.now(), ...change })
    }
    const fail = (reason: string, change: Partial<TodoItem> = {}): 'next' | 'halt' => {
      this.say([{ kind: 'error', text: reason }])
      end('failed', { error: reason, ...change })
      run.failed++
      return 'next'
    }
    const halt = (phase: TodoRun['phase'], text: string): 'halt' => {
      run.phase = phase
      run.message = text
      return 'halt'
    }

    // 실행할 수 없는 업체(미등록·삭제됨): 건너뛰기 설정이면 "건너뜀"으로 두고 다음으로 간다
    const blocked = switcher.check(item.client)
    if (blocked !== '') {
      if (policy.onFailure === 'skip') {
        this.say([{ kind: 'error', text: blocked }])
        this.patch(id, { status: 'skipped', startedAt: null, endedAt: this.clock.now(), error: blocked })
        run.skipped++
        return 'next'
      }
      this.patch(id, { startedAt: this.clock.now() })
      fail(blocked)
      return halt('failed', blocked)
    }

    this.patch(id, { status: 'running', startedAt: this.clock.now(), endedAt: null, summary: '', error: '', costUsd: null, turns: null, apiMs: null })

    // 같은 업체가 이어지면 전환하지 않는다
    const from = switcher.active()
    if (from !== item.client) {
      run.stage = 'switching'
      this.emit()
      this.say([{ kind: 'info', text: `${from === '' ? '현재 없음' : from} → ${item.client} 전환 중…` }])
      const switched = await switcher.switchTo(item.client)
      if (run.stop === 'now') {
        this.say([{ kind: 'info', text: '중단했습니다.' }])
        end('interrupted', { error: '사용자가 중단했습니다.' })
        return halt('stopped', '사용자가 중단했습니다.')
      }
      if (!switched.ok) {
        // 전환 실패는 건너뛰기 설정이어도 멈춘다: 브랜치가 어디에 있는지 사람이 확인해야 한다
        const reason = `업체 전환 실패: ${switched.message}`
        fail(reason)
        return halt('failed', reason)
      }
      run.switches++
      this.say([{ kind: 'info', text: `${item.client} 전환 완료` }])
    }

    run.stage = 'executing'
    this.emit()
    let logPath = ''
    let handle: TodoExecHandle
    try {
      logPath = this.deps.store.logPath(id)
      const current = this.items.find((t) => t.id === id) ?? item
      handle = await this.deps.exec({ item: { ...current }, logPath }, (lines) => this.say(lines))
    } catch (e: unknown) {
      console.error('할 일을 실행하지 못했습니다', e)
      const reason = message(e)
      fail(reason)
      return policy.onFailure === 'skip' ? 'next' : halt('failed', reason)
    }
    this.handle = handle
    this.patch(id, { logPath })

    let timedOut = false
    const timer = policy.timeoutMin > 0
      ? this.clock.setTimer(() => {
        timedOut = true
        void handle.kill()
      }, policy.timeoutMin * 60000)
      : null
    // 띄우는 사이에 "지금 중단"이 들어왔으면 바로 종료한다
    if (run.stop === 'now') void handle.kill()
    let outcome: ExecOutcome
    try {
      outcome = await handle.done
    } catch (e: unknown) {
      outcome = { code: null, spawnError: message(e), result: null, stderrTail: '', lastText: '' }
    }
    if (timer !== null) this.clock.clearTimer(timer)
    this.handle = null

    const verdict = judge(outcome)
    const facts: Partial<TodoItem> = {
      summary: verdict.summary, costUsd: outcome.result?.costUsd ?? null, turns: outcome.result?.turns ?? null, apiMs: outcome.result?.durationMs ?? null
    }
    if (timedOut) {
      const reason = `제한 시간(${policy.timeoutMin}분)을 넘겨 중단했습니다.`
      fail(reason, facts)
      return policy.onFailure === 'skip' ? 'next' : halt('failed', reason)
    }
    // 이미 정상으로 끝난 뒤에 들어온 중단은 결과를 그대로 인정한다
    if (run.stop === 'now' && !verdict.ok) {
      this.say([{ kind: 'info', text: '중단했습니다.' }])
      end('interrupted', { ...facts, error: '사용자가 중단했습니다.' })
      return halt('stopped', '사용자가 중단했습니다.')
    }
    if (verdict.ok) {
      end('done', { ...facts, error: '' })
      run.done++
      return 'next'
    }
    fail(verdict.error, facts)
    // 사용량 한도는 다음 항목도 같은 이유로 실패하므로 건너뛰기 설정이어도 멈춘다
    if (verdict.limit) {
      try {
        this.deps.onLimit?.({ ...item })
      } catch (e: unknown) {
        console.error('사용량 한도를 알리지 못했습니다', e)
      }
      return halt('failed', LIMIT_REASON)
    }
    return policy.onFailure === 'skip' ? 'next' : halt('failed', verdict.error)
  }
}
