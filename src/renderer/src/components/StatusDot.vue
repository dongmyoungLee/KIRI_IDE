<script setup lang="ts">
import { computed } from 'vue'

type DotKind = 'running' | 'starting' | 'stopped' | 'error' | 'unregistered'

const props = defineProps<{ kind: DotKind }>()

const LABELS: Record<DotKind, string> = { running: '실행 중', starting: '시작 중', stopped: '중지', error: '오류', unregistered: '미등록' }
const label = computed(() => LABELS[props.kind])
</script>

<template>
  <!-- 오류: 원 + X -->
  <svg v-if="kind === 'error'" class="ico err" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" role="img" :aria-label="label">
    <circle cx="6" cy="6" r="5" />
    <path d="M4.2 4.2l3.6 3.6M7.8 4.2L4.2 7.8" />
  </svg>
  <!-- 시작 중: 1.2초 주기로 도는 원호 -->
  <svg v-else-if="kind === 'starting'" class="ico spin" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" role="img" :aria-label="label">
    <path d="M6 1.2a4.8 4.8 0 1 1-4.8 4.8" />
  </svg>
  <span v-else class="dot" :class="kind" role="img" :aria-label="label"></span>
</template>

<style scoped>
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; display: inline-block; }
.running { background: var(--run); }
.stopped { background: none; border: 1.5px solid var(--t3); }
.unregistered { background: none; border: 1.5px dashed var(--t3); }
.ico { flex: none; display: inline-block; }
.ico.err { color: var(--err); }
.ico.spin { color: var(--t2); animation: dot-spin 1.2s linear infinite; }
@keyframes dot-spin { to { transform: rotate(360deg); } }
</style>
