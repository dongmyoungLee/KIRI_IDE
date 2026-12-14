<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { CircleStop, ListTodo, LoaderCircle, Play, X } from 'lucide-vue-next'
import { formatMs } from '@shared/switch'
import { finishText, runTitle } from '@shared/todo'
import TodoRow from './TodoRow.vue'
import Splitter from './Splitter.vue'
import { useSettings } from '@/stores/settings'
import { useClients } from '@/stores/clients'
import { useSwitch } from '@/stores/switch'
import { useTodos } from '@/stores/todos'

/** 할 일 서랍: 오른쪽에서 나오는 넓은 패널. 업체와 상관없는 전역 화면이다. */
const emit = defineEmits<{ close: [] }>()

const todos = useTodos()
const clients = useClients()
const sw = useSwitch()
const settings = useSettings()

// 너비 조절: 왼쪽 가장자리를 끌어 바꾼다. 끄는 동안에는 화면만 바꾸고 놓을 때 한 번 저장한다.
const WIDTH_RANGE = { min: 420, max: 1600 }
function clampWidth(v: number): number {
  return Number.isFinite(v) ? Math.min(WIDTH_RANGE.max, Math.max(WIDTH_RANGE.min, Math.round(v))) : 780
}
const width = ref(clampWidth(settings.data?.layout.todoWidth ?? 780))
let startWidth = 0
function widthStart(): void { startWidth = width.value }
function widthDrag(delta: number): void { width.value = clampWidth(startWidth - delta) }
function widthEnd(): void { void settings.update({ layout: { todoWidth: width.value } }) }

/** 고를 수 있는 업체: 등록된 업체 */
const clientNames = computed(() => clients.list.filter((c) => c.status === 'registered').map((c) => c.name))
/** 새 할 일의 기본 업체: 지금 보고 있는 업체, 없으면 현재 업체, 그것도 없으면 첫 업체 */
function defaultClient(): string {
  const names = clientNames.value
  if (names.includes(clients.selected)) return clients.selected
  if (names.includes(sw.active)) return sw.active
  return names[0] ?? ''
}

const newClient = ref(defaultClient())
const newPrompt = ref('')
const adding = ref(false)
const promptBox = ref<HTMLTextAreaElement | null>(null)

// 보고 있는 업체를 바꾸면 기본 업체도 따라간다(적고 있는 중이면 그대로 둔다)
watch(() => [clients.selected, clientNames.value.join('\n')], () => {
  if (newPrompt.value.trim() === '' || !clientNames.value.includes(newClient.value)) newClient.value = defaultClient()
})

async function add(): Promise<void> {
  if (adding.value || newPrompt.value.trim() === '' || newClient.value === '') return
  adding.value = true
  try {
    if (await todos.add(newClient.value, newPrompt.value)) {
      newPrompt.value = ''
      void nextTick(() => promptBox.value?.focus())
    }
  } finally {
    adding.value = false
  }
}

function onPromptKey(e: KeyboardEvent): void {
  if (e.isComposing) return
  if (e.key === 'Enter' && e.ctrlKey) {
    e.preventDefault()
    e.stopPropagation()
    void add()
  }
}

/** 필터 칩: 전체 + 할 일이 있는 업체 */
const chips = computed(() => {
  const order: string[] = []
  for (const t of todos.items) if (!order.includes(t.client)) order.push(t.client)
  return order.map((name) => ({ name, total: todos.items.filter((t) => t.client === name).length, pending: todos.counts[name] ?? 0 }))
})

const summary = computed(() => {
  const parts = [`대기 ${todos.pendingTotal}`]
  const failed = todos.items.filter((t) => t.status === 'failed').length
  if (todos.doneTotal > 0) parts.push(`완료 ${todos.doneTotal}`)
  if (failed > 0) parts.push(`실패 ${failed}`)
  return parts.join(' · ')
})

// 걸린 시간 표시용 시계: 실행 중일 때만 돈다
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
watch(() => todos.running, (running) => {
  if (running && timer === null) {
    now.value = Date.now()
    timer = setInterval(() => { now.value = Date.now() }, 1000)
  } else if (!running && timer !== null) {
    clearInterval(timer)
    timer = null
    now.value = Date.now()
  }
}, { immediate: true })

const run = computed(() => todos.run)
const runText = computed(() => {
  const r = run.value
  if (!r) return ''
  if (r.phase !== 'running') return finishText(r)
  const stage = r.stage === 'switching' ? '업체 전환 중' : r.stage === 'executing' ? '실행 중' : '준비 중'
  return `${runTitle(r)} · ${stage} · ${formatMs(Math.max(0, now.value - r.startedAt))}`
})
const runTone = computed(() => {
  const r = run.value
  if (!r || r.phase === 'running') return ''
  if (r.phase === 'failed') return 'bad'
  if (r.phase === 'stopped' || r.failed > 0 || r.skipped > 0) return 'warn'
  return 'ok'
})
const stopHint = computed(() => {
  const r = run.value
  if (!r || r.phase !== 'running') return ''
  return r.stop === 'afterItem' ? '이 항목이 끝나면 멈춥니다' : r.stop === 'now' ? '중단하는 중…' : ''
})

function runAll(): void {
  // 필터가 걸려 있으면 보이는 업체의 대기 항목만 실행한다
  todos.requestRun(todos.filter === '' ? null : todos.visible.filter((t) => t.status === 'pending').map((t) => t.id))
}
const runAllCount = computed(() => todos.visible.filter((t) => t.status === 'pending').length)

function onKey(e: KeyboardEvent): void {
  // 다른 창(확인 창 등)이 떠 있으면 그 창이 Esc 를 쓴다
  if (e.key !== 'Escape' || e.defaultPrevented || todos.runDialog !== null || document.querySelector('.dlg, [role=menu]')) return
  emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  void nextTick(() => promptBox.value?.focus())
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  if (timer !== null) clearInterval(timer)
})
</script>

<template>
  <aside class="todo" aria-label="할 일" :style="{ width: `min(${width}px, calc(100vw - 120px))` }">
    <Splitter class="grip" direction="vertical" label="할 일 너비 조절" @start="widthStart" @drag="widthDrag" @end="widthEnd" />
    <header class="hd">
      <ListTodo :size="16" aria-hidden="true" />
      <h2>할 일</h2>
      <span class="sum">{{ summary }}</span>
      <span class="spacer"></span>
      <button class="btn ghost" type="button" :disabled="todos.doneTotal === 0" title="완료한 항목을 목록에서 지웁니다" @click="todos.clearDone()">완료 지우기</button>
      <button class="icon-btn" type="button" aria-label="닫기" title="닫기 (Esc)" @click="emit('close')"><X :size="16" aria-hidden="true" /></button>
    </header>

    <div v-if="run" class="runbar" :class="runTone" role="status" aria-live="polite">
      <LoaderCircle v-if="run.phase === 'running'" :size="14" class="spin" aria-hidden="true" />
      <b class="rt" :title="runText">{{ runText }}</b>
      <span v-if="stopHint" class="hint">{{ stopHint }}</span>
      <span class="spacer"></span>
      <template v-if="run.phase === 'running'">
        <button
          class="btn"
          type="button"
          :disabled="run.stop !== 'none'"
          title="지금 항목은 끝까지 하고, 다음 항목부터 실행하지 않습니다"
          @click="todos.stop('afterItem')"
        >이 항목 뒤에 멈춤</button>
        <button
          class="btn danger"
          type="button"
          :disabled="run.stop === 'now'"
          title="실행 중인 Claude 프로세스를 종료합니다. 이 항목은 '중단됨'이 됩니다"
          @click="todos.stop('now')"
        ><CircleStop :size="13" aria-hidden="true" />지금 중단</button>
      </template>
    </div>

    <div v-if="todos.error" class="banner" role="alert">
      <span>{{ todos.error }}</span>
      <button class="btn" type="button" @click="todos.clearError()">닫기</button>
    </div>

    <form class="add" @submit.prevent="add">
      <div class="add-top">
        <label class="lab" for="todo-client">업체</label>
        <select id="todo-client" v-model="newClient" class="sel" :disabled="clientNames.length === 0">
          <option v-if="clientNames.length === 0" value="">등록된 업체 없음</option>
          <option v-for="c in clientNames" :key="c" :value="c">{{ c }}{{ c === sw.active ? ' (현재)' : '' }}</option>
        </select>
        <span class="spacer"></span>
        <span class="hint">Ctrl Enter 로 추가</span>
      </div>
      <textarea
        ref="promptBox"
        v-model="newPrompt"
        class="ta"
        rows="3"
        spellcheck="false"
        placeholder="Claude Code 에 시킬 일을 프롬프트처럼 적어 주세요. 예: 로그인 화면의 비밀번호 찾기 링크가 404 로 가는 문제를 고쳐줘"
        aria-label="할 일 내용"
        @keydown="onPromptKey"
      ></textarea>
      <div class="add-btns">
        <button class="btn pri" type="submit" :disabled="adding || newPrompt.trim() === '' || newClient === ''">추가</button>
      </div>
    </form>

    <div class="bar">
      <div class="chips" role="radiogroup" aria-label="업체별 필터">
        <button class="chip" :class="{ on: todos.filter === '' }" type="button" role="radio" :aria-checked="todos.filter === ''" @click="todos.filter = ''">전체 {{ todos.items.length }}</button>
        <button
          v-for="c in chips"
          :key="c.name"
          class="chip"
          :class="{ on: todos.filter === c.name }"
          type="button"
          role="radio"
          :aria-checked="todos.filter === c.name"
          :title="`${c.name}: 대기 ${c.pending}개 / 전체 ${c.total}개`"
          @click="todos.filter = c.name"
        >{{ c.name }} {{ c.total }}</button>
      </div>
      <span class="spacer"></span>
      <button
        class="btn"
        type="button"
        :disabled="todos.running || todos.checkedPending.length === 0"
        :title="todos.running ? '할 일 실행 중입니다' : '체크한 대기 항목만 목록 순서대로 실행합니다'"
        @click="todos.requestRun(todos.checkedPending)"
      >선택 실행{{ todos.checkedPending.length > 0 ? ` ${todos.checkedPending.length}` : '' }}</button>
      <button
        class="btn pri"
        type="button"
        :disabled="todos.running || runAllCount === 0"
        :title="todos.running ? '할 일 실행 중입니다' : '대기 항목을 목록 순서대로 실행합니다'"
        @click="runAll"
      ><Play :size="12" aria-hidden="true" />{{ todos.filter === '' ? '전체 실행' : `${todos.filter} 실행` }}{{ runAllCount > 0 ? ` ${runAllCount}` : '' }}</button>
    </div>

    <ul v-if="todos.visible.length > 0" class="list">
      <TodoRow
        v-for="(t, i) in todos.visible"
        :key="t.id"
        :item="t"
        :clients="clientNames"
        :can-up="i > 0"
        :can-down="i < todos.visible.length - 1"
        :now="now"
      />
    </ul>
    <div v-else class="empty">
      <ListTodo :size="28" aria-hidden="true" />
      <p>적어 둔 할 일이 없습니다.</p>
      <p class="dim">업체를 고르고 할 일을 적어 두면, 순서대로 그 업체로 전환해 Claude Code 가 수행합니다.</p>
    </div>

    <div v-if="todos.undo" class="toast" role="status">
      <span>할 일을 지웠습니다.</span>
      <button class="btn" type="button" @click="todos.restore()">되돌리기</button>
      <button class="icon-btn" type="button" aria-label="닫기" @click="todos.clearUndo()"><X :size="14" aria-hidden="true" /></button>
    </div>
  </aside>
</template>

<style scoped>
.todo {
  position: absolute; top: 0; right: 0; bottom: 0; width: min(780px, calc(100vw - 120px)); z-index: 90;
  display: flex; flex-direction: column; min-height: 0; background: var(--app);
  border-left: 1px solid var(--bd2); box-shadow: var(--pop);
}
.grip { position: absolute; top: 0; bottom: 0; left: -2px; width: 5px; z-index: 1; }
.hd { display: flex; align-items: center; gap: 8px; height: 48px; padding: 0 12px 0 16px; border-bottom: 1px solid var(--bd); flex: none; }
.hd h2 { font-size: 15px; font-weight: 600; }
.sum { color: var(--t3); font-size: var(--fss); margin-left: 4px; }
.icon-btn {
  width: 28px; height: 28px; display: grid; place-items: center; border-radius: var(--r); color: var(--t2); flex: none;
  transition: background-color 120ms ease-out;
}
.icon-btn:hover { background: var(--hover); color: var(--t1); }
.icon-btn:active { background: var(--press); }
.btn { height: 28px; padding: 0 10px; flex: none; display: inline-flex; align-items: center; gap: 6px; }

.runbar {
  display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 6px 12px 6px 16px; flex: none;
  background: var(--float); border-bottom: 1px solid var(--bd2); min-width: 0;
}
.rt { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.runbar.bad .rt { color: var(--err); }
.runbar.warn .rt { color: var(--warn); }
.runbar.ok .rt { color: var(--run); }
.hint { color: var(--t3); font-size: var(--fss); white-space: nowrap; }
.banner {
  display: flex; align-items: center; gap: 12px; padding: 8px 16px; background: var(--ti-err); color: var(--err);
  font-size: var(--fss); flex: none; user-select: text;
}
.banner span { flex: 1; min-width: 0; overflow-wrap: anywhere; }

.add { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--bd); flex: none; }
.add-top { display: flex; align-items: center; gap: 8px; }
.lab { color: var(--t2); }
.sel {
  height: 28px; padding: 0 8px; border: 1px solid var(--bd2); border-radius: var(--r); background: var(--panel);
  color: var(--t1); font: inherit; max-width: 280px;
}
.ta {
  width: 100%; min-height: 64px; max-height: 240px; padding: 8px 10px; border: 1px solid var(--bd2); border-radius: var(--r);
  background: var(--panel); color: var(--t1); font-size: var(--fs); line-height: 1.55; resize: vertical;
}
.ta::placeholder { color: var(--t3); }
.add-btns { display: flex; justify-content: flex-end; }

.bar { display: flex; align-items: center; gap: 8px; padding: 10px 16px; flex: none; min-width: 0; }
.chips { display: flex; gap: 4px; min-width: 0; overflow: hidden; flex-wrap: wrap; }
.chip {
  height: 24px; padding: 0 10px; border-radius: 999px; background: var(--ti-neu); color: var(--t2); font-size: 12px;
  white-space: nowrap; max-width: 180px; overflow: hidden; text-overflow: ellipsis; transition: background-color 120ms ease-out;
}
.chip:hover { background: var(--hover); }
.chip.on { background: var(--sel); color: var(--t1); font-weight: 600; }

.list { list-style: none; padding: 0 16px 16px; display: flex; flex-direction: column; gap: 6px; overflow: auto; flex: 1; min-height: 0; }
.empty {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px 40px;
  text-align: center; color: var(--t2); min-height: 0;
}
.empty svg { color: var(--t3); margin-bottom: 4px; }
.dim { color: var(--t3); font-size: var(--fss); line-height: 1.6; }

.toast {
  position: absolute; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px;
  padding: 6px 8px 6px 14px; border: 1px solid var(--bd2); border-radius: var(--r); background: var(--float); box-shadow: var(--pop);
  white-space: nowrap;
}
.spin { animation: todo-spin 0.9s linear infinite; flex: none; }
@keyframes todo-spin { to { transform: rotate(360deg); } }
</style>
