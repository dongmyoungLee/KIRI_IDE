<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronDown, ChevronRight, ChevronUp, FolderOpen, LoaderCircle, Pencil, RotateCcw, Trash2 } from 'lucide-vue-next'
import { formatMs } from '@shared/switch'
import { TODO_STATUS_LABELS, elapsedOf, type TodoItem, type TodoStatus } from '@shared/todo'
import { useTodos } from '@/stores/todos'
import iconClaude from '../assets/brand/tab-claude.svg'

/** 할 일 한 줄: 상태·업체·프롬프트, 펼치면 결과 요약과 출력 */
const props = defineProps<{
  item: TodoItem
  /** 고를 수 있는 업체 이름 */
  clients: string[]
  canUp: boolean
  canDown: boolean
  /** 걸린 시간을 다시 그리게 하는 시계(ms) */
  now: number
}>()

const todos = useTodos()

const isOpen = computed(() => todos.expanded === props.item.id)
const isRunning = computed(() => props.item.status === 'running')
const isChecked = computed(() => todos.checked.includes(props.item.id))
/** 지금 무엇을 하는 중인지(전환 중 / 실행 중) */
const stageText = computed(() => {
  const run = todos.run
  if (!isRunning.value || !run || run.currentId !== props.item.id) return ''
  return run.stage === 'switching' ? '업체 전환 중' : run.stage === 'executing' ? 'Claude 실행 중' : ''
})
/** Claude 가 돌고 있는 단계인지(그때만 Claude 아이콘을 붙인다) */
const isExecuting = computed(() => stageText.value !== '' && todos.run?.stage === 'executing')

const TAG_CLASS: Record<TodoStatus, string> = { pending: '', running: 'info', done: 'run', failed: 'err', skipped: 'warn', interrupted: 'warn' }

const elapsed = computed(() => {
  const ms = elapsedOf(props.item, props.now)
  return ms === null ? '' : formatMs(ms)
})

function fmtTime(ms: number | null): string {
  if (ms === null || ms <= 0) return '-'
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

const facts = computed(() => {
  const t = props.item
  const out: { k: string; v: string }[] = [{ k: '만든 시각', v: fmtTime(t.createdAt) }]
  if (t.startedAt !== null) out.push({ k: '시작', v: fmtTime(t.startedAt) })
  if (t.endedAt !== null) out.push({ k: '끝', v: fmtTime(t.endedAt) })
  if (elapsed.value !== '') out.push({ k: '걸린 시간', v: elapsed.value })
  if (t.turns !== null) out.push({ k: '턴 수', v: String(t.turns) })
  if (t.costUsd !== null) out.push({ k: '비용', v: `$${t.costUsd.toFixed(4)}` })
  if (t.apiMs !== null) out.push({ k: 'Claude 소요', v: formatMs(t.apiMs) })
  return out
})

// ── 편집 ──
const editing = ref(false)
const draftClient = ref('')
const draftPrompt = ref('')
const saving = ref(false)
const editBox = ref<HTMLTextAreaElement | null>(null)
const clientChoices = computed(() => (props.clients.includes(draftClient.value) ? props.clients : [draftClient.value, ...props.clients]))

function startEdit(): void {
  draftClient.value = props.item.client
  draftPrompt.value = props.item.prompt
  editing.value = true
  void nextTick(() => editBox.value?.focus())
}

async function saveEdit(): Promise<void> {
  if (saving.value || draftPrompt.value.trim() === '') return
  saving.value = true
  try {
    if (await todos.update(props.item.id, draftClient.value, draftPrompt.value)) editing.value = false
  } finally {
    saving.value = false
  }
}

function onEditKey(e: KeyboardEvent): void {
  if (e.isComposing) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    editing.value = false
  } else if (e.key === 'Enter' && e.ctrlKey) {
    // 앱의 Ctrl+Enter(업체 전환)로 넘어가지 않게 한다
    e.preventDefault()
    e.stopPropagation()
    void saveEdit()
  }
}

// ── 출력: 새 줄이 오면 맨 아래에 붙어 있을 때만 따라 내려간다 ──
const outBox = ref<HTMLElement | null>(null)
let stick = true
function onOutScroll(): void {
  const el = outBox.value
  if (el) stick = el.scrollHeight - el.scrollTop - el.clientHeight < 24
}
watch(() => (isOpen.value ? todos.output : null), (lines) => {
  if (lines === null) {
    stick = true
    return
  }
  void nextTick(() => {
    const el = outBox.value
    if (el && stick) el.scrollTop = el.scrollHeight
  })
})
</script>

<template>
  <li class="trow" :class="[`s-${item.status}`, { open: isOpen }]">
    <div class="head">
      <input
        class="cbx"
        type="checkbox"
        :checked="isChecked"
        :disabled="item.status !== 'pending' || todos.running"
        :aria-label="`${item.client} 할 일 선택`"
        :title="item.status === 'pending' ? '선택 실행에 넣기' : '대기 상태인 항목만 고를 수 있습니다'"
        @change="todos.toggleChecked(item.id)"
      />
      <button class="main" type="button" :aria-expanded="isOpen" @click="todos.toggleExpanded(item.id)">
        <component :is="isOpen ? ChevronDown : ChevronRight" :size="14" class="chev" aria-hidden="true" />
        <span class="tag" :class="TAG_CLASS[item.status]">
          <LoaderCircle v-if="isRunning" :size="11" class="spin" aria-hidden="true" />{{ TODO_STATUS_LABELS[item.status] }}
        </span>
        <span class="client" :title="item.client">{{ item.client }}</span>
        <span class="prompt">{{ item.prompt }}</span>
        <span v-if="stageText" class="stage"><img v-if="isExecuting" class="ci" :src="iconClaude" alt="" aria-hidden="true" />{{ stageText }}</span>
        <span v-if="elapsed" class="time mono">{{ elapsed }}</span>
      </button>
      <div class="acts">
        <button class="iact" type="button" :disabled="!canUp" title="위로" :aria-label="`${item.client} 할 일 위로`" @click="todos.move(item.id, -1)"><ChevronUp :size="14" aria-hidden="true" /></button>
        <button class="iact" type="button" :disabled="!canDown" title="아래로" :aria-label="`${item.client} 할 일 아래로`" @click="todos.move(item.id, 1)"><ChevronDown :size="14" aria-hidden="true" /></button>
        <button class="iact" type="button" :disabled="isRunning" title="수정" :aria-label="`${item.client} 할 일 수정`" @click="startEdit"><Pencil :size="13" aria-hidden="true" /></button>
        <button
          class="iact"
          type="button"
          :disabled="isRunning || item.status === 'pending'"
          title="다시 대기로"
          :aria-label="`${item.client} 할 일 다시 대기로`"
          @click="todos.requeue(item.id)"
        ><RotateCcw :size="13" aria-hidden="true" /></button>
        <button class="iact del" type="button" :disabled="isRunning" title="삭제" :aria-label="`${item.client} 할 일 삭제`" @click="todos.remove(item.id)"><Trash2 :size="13" aria-hidden="true" /></button>
      </div>
    </div>

    <p v-if="item.error && !isOpen" class="why" :class="{ soft: item.status !== 'failed' }">{{ item.error }}</p>

    <form v-if="editing" class="edit" @submit.prevent="saveEdit">
      <select v-model="draftClient" class="sel" aria-label="업체">
        <option v-for="c in clientChoices" :key="c" :value="c">{{ c }}</option>
      </select>
      <textarea ref="editBox" v-model="draftPrompt" class="ta" rows="4" spellcheck="false" aria-label="할 일 내용" @keydown="onEditKey"></textarea>
      <div class="edit-btns">
        <span class="hint">Ctrl Enter 저장 · Esc 취소</span>
        <button class="btn" type="button" @click="editing = false">취소</button>
        <button class="btn pri" type="submit" :disabled="saving || draftPrompt.trim() === ''">저장</button>
      </div>
    </form>

    <div v-if="isOpen" class="detail">
      <pre v-if="!editing" class="full">{{ item.prompt }}</pre>
      <dl class="facts">
        <template v-for="f in facts" :key="f.k"><dt>{{ f.k }}</dt><dd class="mono">{{ f.v }}</dd></template>
      </dl>
      <p v-if="item.error" class="why" :class="{ soft: item.status !== 'failed' }">{{ item.error }}</p>
      <template v-if="item.summary">
        <h4>결과 요약</h4>
        <pre class="summary">{{ item.summary }}</pre>
      </template>
      <template v-if="item.logPath || isRunning">
        <h4>
          출력
          <span v-if="item.logPath" class="log mono" :title="item.logPath">{{ item.logPath }}</span>
          <button v-if="item.logPath" class="iact" type="button" title="로그 파일을 탐색기에서 보기" aria-label="로그 파일을 탐색기에서 보기" @click="todos.revealLog(item.id)"><FolderOpen :size="13" aria-hidden="true" /></button>
        </h4>
        <div ref="outBox" class="out mono" role="log" aria-live="off" tabindex="0" @scroll="onOutScroll">
          <p v-if="todos.outputLoading" class="dim">불러오는 중…</p>
          <p v-else-if="todos.output.length === 0" class="dim">{{ isRunning ? '출력을 기다리는 중…' : '출력이 없습니다.' }}</p>
          <template v-else>
            <p v-for="(l, i) in todos.output" :key="i" class="ol" :class="l.kind">{{ l.kind === 'tool' ? `▸ ${l.text}` : l.text }}</p>
          </template>
        </div>
      </template>
    </div>
  </li>
</template>

<style scoped>
.trow { border: 1px solid var(--bd); border-radius: var(--r); background: var(--panel); min-width: 0; }
.trow.s-running { border-color: var(--ac); }
.trow.open { border-color: var(--bd2); }
.trow.s-running.open { border-color: var(--ac); }
.head { display: flex; align-items: center; gap: 8px; padding: 0 6px 0 10px; min-height: 40px; }
.main {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: 40px; text-align: left;
  border-radius: var(--rt);
}
.chev { color: var(--t3); flex: none; }
.tag { flex: none; gap: 4px; }
.client { flex: none; max-width: 120px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.prompt { flex: 1; min-width: 0; color: var(--t2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.s-done .prompt, .s-skipped .prompt { color: var(--t3); }
.stage { flex: none; display: inline-flex; align-items: center; gap: 5px; color: var(--ac); font-size: var(--fss); }
.stage .ci { width: 14px; height: 14px; flex: none; }
.time { flex: none; color: var(--t3); font-size: 11.5px; }
.acts { display: flex; gap: 2px; flex: none; }
.iact {
  width: 24px; height: 24px; display: inline-grid; place-items: center; border-radius: var(--rt); color: var(--t3); flex: none;
  transition: background-color 120ms ease-out;
}
.iact:hover:not(:disabled) { background: var(--hover); color: var(--t1); }
.iact:active:not(:disabled) { background: var(--press); }
.iact.del:hover:not(:disabled) { color: var(--err); }
.iact:disabled { opacity: .35; cursor: not-allowed; }
.why {
  margin: 0 10px 8px 34px; padding: 6px 10px; border-radius: var(--rt); background: var(--ti-err); color: var(--err);
  font-size: var(--fss); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text;
}
.why.soft { background: var(--ti-warn); color: var(--warn); }
.detail .why { margin: 0; }

.edit { display: flex; flex-direction: column; gap: 8px; padding: 4px 10px 10px 34px; }
.edit-btns { display: flex; align-items: center; gap: 8px; }
.hint { margin-right: auto; color: var(--t3); font-size: var(--fss); }
.sel {
  height: var(--btnh); padding: 0 8px; border: 1px solid var(--bd2); border-radius: var(--r); background: var(--panel);
  color: var(--t1); font: inherit; align-self: flex-start; max-width: 100%;
}
.ta {
  width: 100%; min-height: 72px; padding: 8px 10px; border: 1px solid var(--bd2); border-radius: var(--r); background: transparent;
  color: var(--t1); font-size: var(--fs); line-height: 1.55; resize: vertical;
}

.detail { display: flex; flex-direction: column; gap: 10px; padding: 4px 10px 12px 34px; min-width: 0; }
.full, .summary {
  margin: 0; font-family: var(--ui); font-size: var(--fs); line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text;
}
.summary { padding: 8px 10px; border-radius: var(--rt); background: var(--ti-neu); max-height: 240px; overflow: auto; }
.facts { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: var(--fss); }
.facts dt { color: var(--t3); }
.facts dd { margin-right: 4px; font-size: 11.5px; user-select: text; }
.facts dt, .facts dd { display: inline; }
h4 { display: flex; align-items: center; gap: 8px; font-size: 11px; font-weight: 600; color: var(--t3); letter-spacing: .04em; min-width: 0; }
.log { font-weight: 400; letter-spacing: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; user-select: text; }
.out {
  height: 260px; overflow: auto; padding: 8px 10px; border: 1px solid var(--bd); border-radius: var(--rt); background: var(--log);
  font-size: var(--logfs); line-height: 1.55; user-select: text;
}
.ol { white-space: pre-wrap; overflow-wrap: anywhere; margin-bottom: 4px; }
.ol.tool { color: var(--info); }
.ol.info { color: var(--t3); }
.ol.error { color: var(--err); }
.ol.raw { color: var(--t3); font-size: 11.5px; }
.ol.result { color: var(--run); font-weight: 600; margin-top: 6px; }
.dim { color: var(--t3); }
.spin { animation: todo-row-spin 0.9s linear infinite; }
@keyframes todo-row-spin { to { transform: rotate(360deg); } }
</style>
