<script setup lang="ts">
import { RefreshCw } from 'lucide-vue-next'
import { USAGE_CHECKING_TEXT } from '@shared/claudeAccount'
import { useClaude } from '@/stores/claude'

/**
 * 사용량 새로 고침 버튼(작은 아이콘). 누르면 그 계정으로 Claude Code 를 화면 없이 한 번 실행해 사용량을 다시 받는다.
 * 확인 중에는 돌고, 최소 간격 안이면 메인이 실행하지 않고 "방금 확인했습니다"를 돌려준다.
 */
const props = defineProps<{ id: string; probing: boolean; size?: number }>()
const claude = useClaude()
</script>

<template>
  <button
    class="uref"
    type="button"
    :disabled="props.probing"
    :aria-label="props.probing ? USAGE_CHECKING_TEXT : '사용량 새로 고침'"
    :title="props.probing ? USAGE_CHECKING_TEXT : '사용량 새로 고침(Claude Code 의 /usage 를 한 번 실행합니다)'"
    :data-usage-refresh="props.id"
    @click.stop="claude.probe(props.id)"
  >
    <RefreshCw :size="props.size ?? 13" :class="{ spin: props.probing }" aria-hidden="true" />
  </button>
</template>

<style scoped>
.uref {
  width: 22px; height: 22px; display: inline-grid; place-items: center; flex: none; padding: 0;
  border: 0; border-radius: 4px; background: none; color: var(--t3); cursor: pointer;
}
.uref:hover { background: var(--hover); color: var(--t1); }
.uref:disabled { cursor: default; color: var(--t3); background: none; }
.uref:focus-visible { outline: 2px solid var(--ac); outline-offset: -2px; }
.spin { animation: uref-spin 900ms linear infinite; }
@keyframes uref-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
</style>
