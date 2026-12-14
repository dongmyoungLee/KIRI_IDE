<script setup lang="ts">
import { computed, ref } from 'vue'
import { statusLabel, statusShape, type ServiceId } from '@shared/server'
import StatusDot from './StatusDot.vue'
import LogView from './LogView.vue'
import { useServers } from '@/stores/servers'

type LogTab = 'fe' | 'be'

const TABS: { id: LogTab; label: string }[] = [
  { id: 'fe', label: 'FE 로그' },
  { id: 'be', label: 'BE 로그' }
]
// 터미널은 위쪽 탭 줄의 + 버튼에서 연다(여기에는 서버 로그만 둔다)
const SERVICE: Record<LogTab, ServiceId> = { fe: 'frontend', be: 'backend' }
const active = ref<LogTab>('fe')

const servers = useServers()
const service = computed<ServiceId>(() => SERVICE[active.value])
const tabLabel = computed(() => TABS.find((t) => t.id === active.value)?.label ?? '')
/** 탭 오른쪽 상태 표시: 보고 있는 탭의 서비스 상태 */
const state = computed(() => {
  const status = servers.snapshot.services[service.value]
  return { shape: statusShape(status), text: statusLabel(status) }
})

const props = defineProps<{ collapsed: boolean }>()
const emit = defineEmits<{ toggle: [] }>()

/** 접힌 상태에서 탭을 누르면 그 탭으로 바꾸면서 펼친다 */
function selectTab(id: LogTab): void {
  active.value = id
  if (props.collapsed) emit('toggle')
}
</script>

<template>
  <section class="bot" :class="{ collapsed }">
    <div class="btabs">
      <div class="btab-list" role="tablist" aria-label="하단 패널">
        <button
          v-for="t in TABS"
          :key="t.id"
          class="btab"
          :class="{ on: active === t.id && !collapsed }"
          type="button"
          role="tab"
          :aria-selected="active === t.id"
          @click="selectTab(t.id)"
        >{{ t.label }}</button>
      </div>
      <span class="st" :class="state.shape"><StatusDot :kind="state.shape" />{{ state.text }}</span>
      <button
        class="fold"
        type="button"
        :aria-expanded="!collapsed"
        :aria-label="collapsed ? '하단 패널 펼치기' : '하단 패널 접기'"
        :title="collapsed ? '펼치기 (Ctrl+`)' : '접기 (Ctrl+`)'"
        @click="emit('toggle')"
      >
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path :d="collapsed ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'" />
        </svg>
      </button>
    </div>
    <template v-if="!collapsed">
    <LogView :key="service" :service="service" :label="tabLabel" />
    </template>
  </section>
</template>

<style scoped>
.bot { display: grid; grid-template-rows: var(--bth) 1fr; background: var(--log); min-height: 0; min-width: 0; }
.btabs {
  display: flex; align-items: center; gap: 18px; padding: 0 var(--pad);
  border-bottom: 1px solid var(--bd); font-size: var(--fss); color: var(--t2);
}
.btab-list { display: flex; gap: 18px; align-self: stretch; }
.btab { color: var(--t2); transition: color 120ms ease-out; }
.btab:hover { color: var(--t1); }
.btab.on { color: var(--t1); font-weight: 600; }
.bot.collapsed { grid-template-rows: var(--bth); border-top: 1px solid var(--bd); }
.bot.collapsed .btabs { border-bottom: 0; }
.fold {
  width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--r);
  color: var(--t2); transition: background 120ms ease-out, color 120ms ease-out;
}
.fold:hover { background: var(--hover); color: var(--t1); }
.st { margin-left: auto; display: flex; gap: 6px; align-items: center; color: var(--t2); }
.st.running { color: var(--run); }
.st.error { color: var(--err); }
</style>
