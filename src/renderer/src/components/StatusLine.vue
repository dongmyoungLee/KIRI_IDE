<script setup lang="ts">
import { computed } from 'vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from 'reka-ui'
import { CalendarDays, ChevronUp, CircleAlert, Clock, Gauge, LoaderCircle, Sparkles } from 'lucide-vue-next'
import { USAGE_FAILED_TEXT, USAGE_STATUS_SHORT, limitActive, usageSlots, usageStatus } from '@shared/claudeAccount'
import { useClaude } from '@/stores/claude'
import ClaudeUsageBars from './ClaudeUsageBars.vue'
import ClaudeUsageRefresh from './ClaudeUsageRefresh.vue'
import iconClaude from '../assets/brand/tab-claude.svg'

/**
 * 창 맨 아래 한 줄: 로그인된 현재 Claude 계정의 사용량을 짧게 보여 준다(5시간 · 주간 · Fable).
 * 누르면 위로 상세(막대, 초기화까지 남은 시간, 마지막 확인 시각)가 열린다. 옆의 작은 버튼으로 사용량을 다시 확인한다.
 */
const emit = defineEmits<{ manage: [] }>()
const claude = useClaude()

const account = computed(() => (claude.activeHidden ? null : claude.active))
const loggedIn = computed(() => account.value?.auth?.state === 'in')
/** 한 줄에는 5시간·주간·Fable 자리만 싣는다(그 밖의 창은 상세에서). 받지 못한 창은 "–" 로 흐리게 둔다 */
const slots = computed(() => usageSlots(account.value?.usage ?? null, claude.now).filter((s) => s.kind === 'five' || s.kind === 'week' || s.kind === 'fable'))
const limited = computed(() => (account.value ? limitActive(account.value.limitAt, account.value.usage, claude.now) : false))
/** 값이 하나도 없을 때 보일 상태: 확인 중 / 실패 / 없음 */
const status = computed(() => (account.value ? usageStatus(account.value) : 'none'))
const hint = computed(() => (claude.usageHint && claude.usageHint.id === account.value?.id ? claude.usageHint.text : ''))
const title = computed(() => {
  const a = account.value
  if (a && a.usageError !== '' && !a.probing) return `${USAGE_FAILED_TEXT}: ${a.usageError}`
  return 'Claude 사용량 상세 보기'
})

const ICONS = { five: Clock, week: CalendarDays, fable: Sparkles } as const
function iconOf(kind: string): typeof Clock {
  return kind === 'five' || kind === 'week' || kind === 'fable' ? ICONS[kind] : Gauge
}

function manage(): void {
  claude.focusSettings()
  emit('manage')
}
</script>

<template>
  <footer v-if="loggedIn && account" class="sline">
    <DropdownMenuRoot>
      <DropdownMenuTrigger class="su" :class="{ limited }" aria-label="Claude 사용량 상세" :title="title">
        <img class="ci" :src="iconClaude" alt="" aria-hidden="true" />
        <span class="nm">{{ account.name }}</span>
        <template v-if="slots.length > 0">
          <template v-for="s in slots" :key="s.key">
            <span v-if="s.row" class="it" :class="[s.row.level, { stale: s.row.stale }]" :data-slot="s.kind">
              <component :is="iconOf(s.kind)" :size="12" aria-hidden="true" />
              <span class="lb">{{ s.label }}</span>
              <span class="track" aria-hidden="true"><span class="fill" :style="{ width: `${s.row.stale ? 0 : s.row.pct}%` }"></span></span>
              <span class="pct">{{ s.row.stale ? '–' : `${s.row.pct}%` }}</span>
            </span>
            <span v-else class="it missing" :data-slot="s.kind" :title="`${s.label} 값은 아직 받지 못했습니다`">
              <component :is="iconOf(s.kind)" :size="12" aria-hidden="true" />
              <span class="lb">{{ s.label }}</span>
              <span class="pct" :aria-label="`${s.label} 정보 없음`">–</span>
            </span>
          </template>
          <span v-if="account.probing" class="wait"><LoaderCircle class="spin" :size="12" aria-hidden="true" />확인 중…</span>
        </template>
        <span v-else class="wait" :class="status" role="status">
          <LoaderCircle v-if="status === 'checking'" class="spin" :size="12" aria-hidden="true" />
          <CircleAlert v-else-if="status === 'failed'" :size="12" aria-hidden="true" />
          <Gauge v-else :size="12" aria-hidden="true" />
          {{ USAGE_STATUS_SHORT[status] }}
        </span>
        <span v-if="limited" class="lim">한도 도달</span>
        <ChevronUp class="up" :size="12" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent class="menu usage-pop" side="top" align="start" :side-offset="6" @close-auto-focus.prevent>
          <p class="usage-pop-head">
            <img :src="iconClaude" alt="" aria-hidden="true" />{{ account.name }}<span v-if="account.auth?.email">{{ account.auth.email }}</span>
            <ClaudeUsageRefresh :id="account.id" class="usage-pop-refresh" :probing="account.probing" :size="14" />
          </p>
          <ClaudeUsageBars compact :usage="account.usage" :limit-at="account.limitAt" :now="claude.now" :probing="account.probing" :error="account.usageError" :hint="hint" />
          <DropdownMenuSeparator class="menu-sep" />
          <DropdownMenuItem class="menu-item" @select="manage">계정 관리</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
    <ClaudeUsageRefresh :id="account.id" :probing="account.probing" :size="12" />
    <span v-if="hint" class="hint" role="status">{{ hint }}</span>
  </footer>
</template>

<style scoped>
.sline {
  display: flex; align-items: center; gap: 2px; height: 24px; padding: 0 8px; min-width: 0;
  border-top: 1px solid var(--bd); background: var(--panel); font-size: 11.5px; color: var(--t2);
}
.su {
  display: inline-flex; align-items: center; gap: 12px; height: 20px; padding: 0 6px; min-width: 0;
  border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; cursor: pointer;
}
.su:hover, .su[data-state='open'] { background: var(--hover); color: var(--t1); }
.su:focus-visible { outline: 2px solid var(--ac); outline-offset: -2px; }
.ci { width: 13px; height: 13px; flex: none; margin-right: -6px; }
.nm { color: var(--t1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 160px; }
.it { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.it svg { color: var(--t3); flex: none; }
.track { width: 44px; height: 4px; border-radius: 999px; background: var(--ti-neu); overflow: hidden; display: block; }
.fill { display: block; height: 100%; border-radius: 999px; background: var(--ac); }
.it.warn .fill { background: var(--warn); }
.it.err .fill { background: var(--err); }
.it.warn .pct { color: var(--warn); }
.it.err .pct { color: var(--err); }
.it.stale { opacity: .55; }
.it.missing { opacity: .5; color: var(--t3); }
.it.missing .pct { color: var(--t3); }
.pct { font-variant-numeric: tabular-nums; color: var(--t1); }
.wait { display: inline-flex; align-items: center; gap: 5px; color: var(--t3); white-space: nowrap; }
.wait.failed { color: var(--warn); }
.lim { color: var(--err); font-weight: 600; }
.up { color: var(--t3); flex: none; margin-left: -4px; }
.hint { margin-left: 6px; color: var(--t3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sline :deep(.uref) { width: 20px; height: 20px; }
.spin { animation: sl-spin 900ms linear infinite; }
@keyframes sl-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
</style>
