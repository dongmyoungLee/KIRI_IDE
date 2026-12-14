<script setup lang="ts">
import { computed } from 'vue'
import { statusLabel, statusShape, type ServiceId } from '@shared/server'
import StatusDot from './StatusDot.vue'
import BrandArt from './BrandArt.vue'
import { useServers } from '@/stores/servers'
import { useSwitch } from '@/stores/switch'
import { dbPillText } from '@shared/switch'
import { runTitle } from '@shared/todo'
import { ListTodo, LoaderCircle } from 'lucide-vue-next'
import { useTodos } from '@/stores/todos'
import ClaudePill from './ClaudePill.vue'

const servers = useServers()
const sw = useSwitch()
const todos = useTodos()

/** 할 일 버튼의 글자: 실행 중이면 "할 일 2/5 · B업체" */
const todoLabel = computed(() => (todos.run && todos.running ? runTitle(todos.run) : '할 일'))

/** 현재 업체: 마지막으로 전환을 마친 업체. 아직 전환한 적이 없으면 서버가 떠 있는 업체 */
const current = computed(() => (sw.active !== '' ? sw.active : servers.active))
const db = computed(() => sw.status.db)
const dbTitle = computed(() => {
  const d = db.value
  if (!d) return '아직 이 앱으로 넣은 덤프가 없습니다'
  const kind = d.kind === 'work' ? '작업본' : '원본 덤프'
  const when = new Date(d.at).toLocaleString('ko-KR')
  return d.partial ? `${d.client} ${kind}을(를) 넣다가 중단됐습니다 (${when})` : `${d.client} ${kind} (${when})`
})

const PILLS: { id: ServiceId; label: string }[] = [{ id: 'frontend', label: 'FE' }, { id: 'backend', label: 'BE' }]
const pills = computed(() => PILLS.map((p) => {
  const status = servers.snapshot.services[p.id]
  return { ...p, shape: statusShape(status), text: statusLabel(status), detail: status.error }
}))

defineProps<{ settingsOpen: boolean }>()
const emit = defineEmits<{ 'open-settings': []; 'open-palette': [] }>()
</script>

<template>
  <header class="top">
    <!-- 버튼이 아니므로 창 끌기 영역(drag)에 그대로 포함된다 -->
    <BrandArt name="mark" :size="18" class="mark" />
    <button class="search" type="button" title="업체 검색 (Ctrl K)" @click="emit('open-palette')">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
        <circle cx="7" cy="7" r="4.5" />
        <path d="M10.5 10.5L14 14" />
      </svg>
      <span>업체 검색</span>
      <span class="kbd">Ctrl K</span>
    </button>
    <span class="spacer"></span>
    <span v-if="current === ''" class="current none">현재 없음</span>
    <span v-else class="current"><span class="k">현재</span> <b :title="current">{{ current }}</b></span>
    <span v-for="p in pills" :key="p.id" class="pill" :class="{ err: p.shape === 'error' }" :title="p.detail">
      <StatusDot :kind="p.shape" /><span class="k">{{ p.label }}</span> {{ p.text }}
    </span>
    <span class="pill db" :class="{ err: db?.partial }" :title="dbTitle">
      <StatusDot :kind="!db ? 'stopped' : db.partial ? 'error' : 'running'" /><span class="k">DB</span> <span class="dbn">{{ dbPillText(db) }}</span>
    </span>
    <ClaudePill @manage="emit('open-settings')" />
    <button
      class="todo-btn"
      :class="{ run: todos.running }"
      type="button"
      :aria-pressed="todos.open"
      :title="todos.running ? `${todoLabel} (Ctrl J)` : `할 일: 대기 ${todos.pendingTotal}개 (Ctrl J)`"
      @click="todos.open = !todos.open"
    >
      <LoaderCircle v-if="todos.running" :size="14" class="spin" aria-hidden="true" />
      <ListTodo v-else :size="15" aria-hidden="true" />
      <span class="tl">{{ todoLabel }}</span>
      <span v-if="!todos.running && todos.pendingTotal > 0" class="cnt">{{ todos.pendingTotal }}<span class="sr-only">개 대기</span></span>
    </button>
    <button
      class="icon-btn"
      type="button"
      aria-label="설정"
      title="설정"
      :aria-pressed="settingsOpen"
      @click="emit('open-settings')"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
        <circle cx="8" cy="8" r="2.2" />
        <path d="M8 1.5l1.2 1.6 2-.4.7 1.9 1.9.7-.4 2L14.9 8l-1.5 1.2.4 2-1.9.7-.7 1.9-2-.4L8 14.9l-1.2-1.6-2 .4-.7-1.9-1.9-.7.4-2L1.1 8l1.5-1.2-.4-2 1.9-.7.7-1.9 2 .4z" />
      </svg>
    </button>
  </header>
</template>

<style scoped>
.top {
  display: flex; align-items: center; gap: 14px;
  padding: 0 var(--winbtn) 0 var(--pad);
  border-bottom: 1px solid var(--bd);
  -webkit-app-region: drag;
}
.top button { -webkit-app-region: no-drag; }
.mark { color: var(--t1); }
.search {
  display: flex; align-items: center; gap: 8px; width: 320px; height: 28px; padding: 0 8px;
  border: 1px solid var(--bd2); border-radius: var(--r); color: var(--t3); font-size: var(--fs);
  text-align: left; transition: background-color 120ms ease-out;
}
.search:hover { background: var(--hover); }
.search:active { background: var(--press); }
.current { white-space: nowrap; display: flex; gap: 6px; min-width: 0; }
.current .k { color: var(--t2); }
.current b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; max-width: 220px; }
.current.none { color: var(--t3); }
.pill { white-space: nowrap; flex: none; }
.pill.err { background: var(--ti-err); }
.pill.db { min-width: 0; flex: 0 1 auto; }
.dbn { overflow: hidden; text-overflow: ellipsis; max-width: 180px; }
.todo-btn {
  display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: var(--r); flex: none;
  color: var(--t2); font-size: var(--fs); white-space: nowrap; max-width: 260px; transition: background-color 120ms ease-out;
}
.todo-btn:hover { background: var(--hover); color: var(--t1); }
.todo-btn:active { background: var(--press); }
.todo-btn[aria-pressed="true"] { background: var(--sel); color: var(--t1); }
.todo-btn.run { color: var(--ac); font-weight: 600; }
.todo-btn .tl { overflow: hidden; text-overflow: ellipsis; }
.todo-btn .cnt {
  min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; background: var(--ti-info); color: var(--info);
  font-size: 11px; font-weight: 600; line-height: 18px; text-align: center;
}
.spin { animation: top-spin 0.9s linear infinite; flex: none; }
@keyframes top-spin { to { transform: rotate(360deg); } }
.icon-btn {
  width: 28px; height: 28px; display: grid; place-items: center; border-radius: var(--r);
  color: var(--t2); transition: background-color 120ms ease-out;
}
.icon-btn:hover { background: var(--hover); color: var(--t1); }
.icon-btn:active { background: var(--press); }
.icon-btn[aria-pressed="true"] { background: var(--sel); color: var(--t1); }
</style>
