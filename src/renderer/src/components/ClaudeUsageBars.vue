<script setup lang="ts">
import { computed } from 'vue'
import { USAGE_CHECKING_TEXT, USAGE_FAILED_TEXT, agoText, limitActive, usageSlots, type ClaudeUsage } from '@shared/claudeAccount'

/**
 * 계정 하나의 사용량: 5시간·주간·Fable 사용률 막대(그 밖의 창이 오면 뒤에), 초기화까지 남은 시간, 마지막 확인 시각.
 * 받지 못한 창은 값을 지어내지 않고 "–" 로 흐리게 둔다. 값이 하나도 없으면 확인 중/실패/없음 가운데 하나를 보인다.
 */
const props = defineProps<{
  usage: ClaudeUsage | null; limitAt: number | null; now: number; compact?: boolean
  /** 사용량 확인 실행이 도는 중 */
  probing?: boolean
  /** 마지막 확인의 실패 사유 */
  error?: string
  /** 잠깐 보일 안내("방금 확인했습니다" 등) */
  hint?: string
}>()

const slots = computed(() => usageSlots(props.usage, props.now))
const limited = computed(() => limitActive(props.limitAt, props.usage, props.now))
</script>

<template>
  <div class="usage" :class="{ compact }">
    <p v-if="limited" class="limit" role="status">한도 도달 · 할 일 실행 중 사용량 한도에 걸렸습니다({{ agoText(limitAt ?? now, now).replace('마지막 확인 ', '') }})</p>
    <template v-for="s in slots" :key="s.key">
      <div v-if="s.row" class="row" :class="[s.row.level, { stale: s.row.stale }]" :data-window="s.key">
        <span class="lb" :title="s.key">{{ s.label }}</span>
        <span
          class="track"
          role="progressbar"
          :aria-label="`${s.label} 사용률`"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="s.row.pct"
        ><span class="fill" :style="{ width: `${s.row.stale ? 0 : s.row.pct}%` }"></span></span>
        <span class="pct">{{ s.row.stale ? '–' : `${s.row.pct}%` }}</span>
        <span class="tx">{{ s.row.text }}</span>
      </div>
      <div v-else class="row missing" :data-window-missing="s.kind" :title="`${s.label} 값은 아직 받지 못했습니다`">
        <span class="lb">{{ s.label }}</span>
        <span class="track" aria-hidden="true"></span>
        <span class="pct" :aria-label="`${s.label} 정보 없음`">–</span>
      </div>
    </template>
    <p v-if="probing" class="state" role="status">{{ USAGE_CHECKING_TEXT }}</p>
    <p v-else-if="error" class="state fail" role="status">{{ USAGE_FAILED_TEXT }} · <span class="why">{{ error }}</span></p>
    <p v-else-if="slots.length === 0" class="state">아직 받은 사용량 값이 없습니다.</p>
    <p v-if="hint" class="state" role="status">{{ hint }}</p>
    <p v-if="usage" class="ago">{{ agoText(usage.at, now) }}</p>
  </div>
</template>

<style scoped>
.usage { display: flex; flex-direction: column; gap: 6px; min-width: 0; flex: 1; }
.row { display: grid; grid-template-columns: 76px minmax(80px, 200px) 40px 1fr; align-items: center; gap: 8px; font-size: var(--fss); }
.compact .row { grid-template-columns: 64px 96px 36px 1fr; }
.lb { color: var(--t2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.track { height: 6px; border-radius: 999px; background: var(--ti-neu); overflow: hidden; display: block; }
.fill { display: block; height: 100%; border-radius: 999px; background: var(--ac); transition: width 200ms ease-out; }
.row.warn .fill { background: var(--warn); }
.row.err .fill { background: var(--err); }
.pct { font-family: var(--mono); font-size: 12px; text-align: right; color: var(--t1); }
.row.warn .pct { color: var(--warn); }
.row.err .pct { color: var(--err); }
.tx { color: var(--t3); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row.stale .lb, .row.stale .pct, .row.stale .tx { color: var(--t3); }
.row.missing { opacity: .5; }
.row.missing .lb, .row.missing .pct { color: var(--t3); }
.ago, .state { color: var(--t3); font-size: var(--fss); }
.state.fail { color: var(--warn); user-select: text; overflow-wrap: anywhere; }
.state .why { color: var(--t3); }
.limit { align-self: flex-start; padding: 2px 8px; border-radius: var(--rt); background: var(--ti-err); color: var(--err); font-size: var(--fss); }
</style>
