<script setup lang="ts">
import { computed } from 'vue'
import { Check, Minus, TriangleAlert, X } from 'lucide-vue-next'
import { STEP_STATE_LABELS, type StepState } from '@shared/switch'

/** 전환 단계의 상태 모양. 색만이 아니라 모양으로도 구분한다(대기: 빈 원, 진행: 도는 원호, 완료: 체크, 건너뜀: 점선 원 + 줄, 실패: X, 경고: 삼각형). */
const props = defineProps<{ state: StepState; warned?: boolean }>()

const kind = computed(() => (props.state === 'done' && props.warned === true ? 'warned' : props.state))
const label = computed(() => (kind.value === 'warned' ? '완료(경고)' : STEP_STATE_LABELS[props.state]))
</script>

<template>
  <span class="sic" :class="kind" role="img" :aria-label="label">
    <Check v-if="kind === 'done'" :size="13" :stroke-width="2.5" aria-hidden="true" />
    <Minus v-else-if="kind === 'skipped'" :size="12" aria-hidden="true" />
    <X v-else-if="kind === 'failed'" :size="13" :stroke-width="2.5" aria-hidden="true" />
    <TriangleAlert v-else-if="kind === 'warned'" :size="13" aria-hidden="true" />
  </span>
</template>

<style scoped>
.sic {
  width: 22px; height: 22px; border-radius: 50%; border: 1.5px solid var(--bd2); display: inline-grid; place-items: center;
  flex: none; color: var(--t3); background: var(--float); transition: background-color 150ms ease-out, border-color 150ms ease-out;
}
.sic.done { background: var(--run); border-color: var(--run); color: var(--ac-on); }
.sic.running { border-color: var(--ac); border-right-color: transparent; animation: sic-spin 1.2s linear infinite; }
.sic.skipped { border-style: dashed; }
.sic.failed { border-color: var(--err); color: var(--err); background: var(--ti-err); }
.sic.warned { border-color: var(--warn); color: var(--warn); background: var(--ti-warn); border-radius: 6px; }
@keyframes sic-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .sic.running { animation-duration: 1.2s !important; }
}
</style>
