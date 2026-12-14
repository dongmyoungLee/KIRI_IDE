import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { errorText } from '@shared/errorText'
import { pendingCounts, type TodoItem, type TodoOutLine, type TodoOutputBatch, type TodoRun, type TodoSnapshot, type TodoStop } from '@shared/todo'
import { useSwitch } from '@/stores/switch'

/** 화면에 들고 있는 출력 줄 수 */
const OUTPUT_CAPACITY = 4000
/** 삭제 뒤 "되돌리기"를 보여 주는 시간 */
const UNDO_MS = 7000

export interface TodoUndo { item: TodoItem; index: number }

/** 실행형 할 일. 목록과 실행은 메인이 갖고 있고 화면은 따라간다. */
export const useTodos = defineStore('todos', () => {
  const sw = useSwitch()

  const items = ref<TodoItem[]>([])
  const run = ref<TodoRun | null>(null)
  /** 서랍 패널이 열려 있는지 */
  const open = ref(false)
  /** 업체별 필터. '' 이면 전체 */
  const filter = ref('')
  /** "선택 실행"에 고른 항목 */
  const checked = ref<string[]>([])
  /** 자세히 펼친 항목 */
  const expanded = ref('')
  /** 펼친 항목의 출력 */
  const output = ref<TodoOutLine[]>([])
  const outputLoading = ref(false)
  const error = ref('')
  /** 방금 지운 항목(되돌리기) */
  const undo = ref<TodoUndo | null>(null)
  /** 실행 시작 확인 창. ids 가 null 이면 대기 항목 전체 */
  const runDialog = ref<{ ids: string[] | null } | null>(null)

  const running = computed(() => run.value !== null && run.value.phase === 'running')
  /** 업체별 대기 수(사이드바 배지) */
  const counts = computed(() => pendingCounts(items.value))
  const pendingTotal = computed(() => items.value.filter((t) => t.status === 'pending').length)
  const doneTotal = computed(() => items.value.filter((t) => t.status === 'done').length)
  const visible = computed(() => (filter.value === '' ? items.value : items.value.filter((t) => t.client === filter.value)))
  /** 고른 것 가운데 아직 대기인 항목 */
  const checkedPending = computed(() => items.value.filter((t) => t.status === 'pending' && checked.value.includes(t.id)).map((t) => t.id))

  let started = false
  let undoTimer: ReturnType<typeof setTimeout> | null = null
  let outputSeq = 0

  function apply(snapshot: TodoSnapshot): void {
    const before = run.value
    items.value = snapshot.items
    run.value = snapshot.run
    sw.todoRunning = snapshot.run !== null && snapshot.run.phase === 'running'
    const ids = new Set(snapshot.items.map((t) => t.id))
    if (checked.value.some((id) => !ids.has(id))) checked.value = checked.value.filter((id) => ids.has(id))
    if (expanded.value !== '' && !ids.has(expanded.value)) collapse()
    if (filter.value !== '' && !snapshot.items.some((t) => t.client === filter.value)) filter.value = ''
    // 실행 중인 항목을 보고 있었으면(또는 아무것도 펼치지 않았으면) 다음 항목으로 따라간다
    const now = snapshot.run
    if (now && now.phase === 'running' && now.currentId !== '' && now.currentId !== before?.currentId) {
      if (expanded.value === '' || expanded.value === (before?.currentId ?? '')) void expand(now.currentId)
    }
  }

  function onOutput(batch: TodoOutputBatch): void {
    // 불러오는 중에 온 조각은 곧 도착할 응답에 이미 들어 있다
    if (batch.id !== expanded.value || outputLoading.value) return
    const next = batch.reset ? [...batch.lines] : [...output.value, ...batch.lines]
    output.value = next.length > OUTPUT_CAPACITY ? next.slice(next.length - OUTPUT_CAPACITY) : next
  }

  async function init(): Promise<void> {
    if (started) return
    started = true
    try {
      window.api.onTodoChanged(apply)
      window.api.onTodoOutput(onOutput)
      apply(await window.api.todoSnapshot())
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  /** 메인에 요청하고 돌아온 목록을 반영한다. 실패하면 문구를 남기고 false */
  async function call(fn: () => Promise<TodoSnapshot>): Promise<boolean> {
    try {
      apply(await fn())
      error.value = ''
      return true
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
      return false
    }
  }

  function add(client: string, prompt: string): Promise<boolean> {
    return call(() => window.api.todoAdd(client, prompt))
  }

  function update(id: string, client: string, prompt: string): Promise<boolean> {
    return call(() => window.api.todoUpdate(id, { client, prompt }))
  }

  function clearUndo(): void {
    if (undoTimer !== null) clearTimeout(undoTimer)
    undoTimer = null
    undo.value = null
  }

  /** 목록에서 뺀다. 확인을 묻지 않는 대신 잠시 되돌릴 수 있다. */
  async function remove(id: string): Promise<void> {
    const index = items.value.findIndex((t) => t.id === id)
    if (index < 0) return
    const item = { ...items.value[index] }
    if (!(await call(() => window.api.todoRemove(id)))) return
    clearUndo()
    undo.value = { item, index }
    undoTimer = setTimeout(clearUndo, UNDO_MS)
  }

  async function restore(): Promise<void> {
    const u = undo.value
    if (!u) return
    clearUndo()
    // ref 에 담겼던 값은 반응형 껍데기라 IPC 로 넘길 수 없다. 평범한 객체로 옮겨 보낸다.
    const item: TodoItem = { ...u.item }
    await call(() => window.api.todoRestore(item, u.index))
  }

  /** 보이는 목록에서 한 칸 위(-1)나 아래(1)로 옮긴다. 필터가 걸려 있으면 보이는 이웃과 자리를 바꾼다. */
  async function move(id: string, delta: -1 | 1): Promise<void> {
    const list = visible.value
    const at = list.findIndex((t) => t.id === id)
    const neighbor = list[at + delta]
    if (at < 0 || !neighbor) return
    const to = items.value.findIndex((t) => t.id === neighbor.id)
    await call(() => window.api.todoReorder(id, to))
  }

  function requeue(id: string): Promise<boolean> {
    return call(() => window.api.todoRequeue(id))
  }

  function clearDone(): Promise<boolean> {
    return call(() => window.api.todoClearDone())
  }

  function toggleChecked(id: string): void {
    checked.value = checked.value.includes(id) ? checked.value.filter((x) => x !== id) : [...checked.value, id]
  }

  /** 실행 시작 확인 창을 연다. ids 가 null 이면 대기 항목 전체 */
  function requestRun(ids: string[] | null): void {
    if (running.value || runDialog.value !== null) return
    error.value = ''
    runDialog.value = { ids: ids === null ? null : [...ids] }
  }

  function closeRunDialog(): void {
    runDialog.value = null
  }

  /** 확인 창에서 시작. 실패하면 던진다(창이 문구를 보여 준다). */
  async function start(ids: string[] | null): Promise<void> {
    apply(await window.api.todoStart(ids === null ? null : [...ids]))
    runDialog.value = null
    checked.value = []
    error.value = ''
  }

  function stop(mode: Exclude<TodoStop, 'none'>): Promise<boolean> {
    return call(() => window.api.todoStop(mode))
  }

  function collapse(): void {
    outputSeq++
    expanded.value = ''
    output.value = []
    outputLoading.value = false
  }

  /** 항목을 펼치고 출력을 불러온다(실행 중이면 지금까지의 출력, 끝났으면 로그 파일) */
  async function expand(id: string): Promise<void> {
    const mine = ++outputSeq
    expanded.value = id
    output.value = []
    outputLoading.value = true
    try {
      const lines = await window.api.todoOutput(id)
      if (mine !== outputSeq) return
      output.value = lines.length > OUTPUT_CAPACITY ? lines.slice(lines.length - OUTPUT_CAPACITY) : lines
    } catch (e: unknown) {
      if (mine !== outputSeq) return
      console.error(e)
      error.value = errorText(e)
    } finally {
      if (mine === outputSeq) outputLoading.value = false
    }
  }

  function toggleExpanded(id: string): void {
    if (expanded.value === id) collapse()
    else void expand(id)
  }

  async function revealLog(id: string): Promise<void> {
    try {
      await window.api.todoRevealLog(id)
      error.value = ''
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  function clearError(): void {
    error.value = ''
  }

  return {
    items, run, open, filter, checked, expanded, output, outputLoading, error, undo, runDialog,
    running, counts, pendingTotal, doneTotal, visible, checkedPending,
    init, add, update, remove, restore, clearUndo, move, requeue, clearDone, toggleChecked, requestRun, closeRunDialog, start, stop,
    expand, collapse, toggleExpanded, revealLog, clearError
  }
})
