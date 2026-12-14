<script setup lang="ts">
import { computed } from 'vue'
import { STEP_LABELS, overallFraction, progressTitle, stepPosition, type StepProgress } from '@shared/switch'
import { useSwitch } from '@/stores/switch'

/** 상단 바 아래의 진행 띠: 어디서 어디로, 단계 칸, 지금 단계와 진행률 */
const sw = useSwitch()

const p = computed(() => sw.progress)
const pos = computed(() => stepPosition(p.value?.steps ?? []))
const percent = computed(() => Math.round(overallFraction(p.value?.steps ?? []) * 100))
/** 제목은 도착 업체만 보여 준다: "B업체 세팅 중", "B업체 세팅 완료 (12초)" */
const route = computed(() => (p.value ? progressTitle(p.value) : ''))

/** 칸의 모양: 대기 / 진행 / 끝남(완료·건너뜀) / 실패 */
function segClass(s: StepProgress): string {
  if (s.state === 'running') return 'go'
  if (s.state === 'failed') return 'bad'
  if (s.state === 'done') return s.warnings.length > 0 ? 'warn' : 'ok'
  return s.state === 'skipped' ? 'skip' : ''
}

const text = computed(() => {
  const cur = p.value
  if (!cur) return ''
  if (cur.phase === 'done') return sw.warningCount > 0 ? `경고 ${sw.warningCount}건` : ''
  if (cur.phase === 'cancelled') return '원래대로 되돌렸습니다'
  if (cur.phase === 'rollingBack') return ''
  const id = pos.value.id
  const name = id ? STEP_LABELS[id] : ''
  if (cur.phase === 'failed') return `${pos.value.index}/${pos.value.total} ${name}에서 실패`
  const step = cur.steps.find((s) => s.state === 'running')
  const count = step?.count ? ` ${step.count.done} / ${step.count.total} ${step.count.unit}` : ''
  if (cur.cancelRequested) return `${pos.value.index}/${pos.value.total} ${name} 끝나면 취소…`
  return id ? `${pos.value.index}/${pos.value.total} ${name} 중…${count}` : `${pos.value.index}/${pos.value.total}`
})
const tone = computed(() => {
  const phase = p.value?.phase
  if (phase === 'failed') return 'bad'
  if (phase === 'done') return sw.warningCount > 0 ? 'warn' : 'ok'
  return ''
})
</script>

<template>
  <div v-if="p" class="sband" :class="tone" role="status" aria-live="polite">
    <b class="route" :title="route">{{ route }}</b>
    <div
      class="segs"
      role="progressbar"
      :aria-valuenow="percent"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuetext="text || route"
    >
      <span v-for="(s, i) in p.steps" :key="s.id" :class="segClass(s)" :title="STEP_LABELS[s.id]">{{ i + 1 }}</span>
    </div>
    <span class="now">{{ text }}</span>
    <span v-if="sw.busy" class="pct mono">{{ percent }}%</span>
    <span class="spacer"></span>
    <button
      v-if="sw.busy"
      class="btn ghost"
      type="button"
      :disabled="!sw.cancellable"
      :title="sw.cancellable ? '지금 단계가 끝나면 멈추고 되돌립니다' : p.cancelRequested ? '취소를 기다리는 중입니다' : 'DB 교체가 시작된 뒤에는 취소할 수 없습니다'"
      @click="sw.cancel()"
    >취소</button>
    <button class="btn ghost" type="button" :aria-pressed="sw.panelOpen" @click="sw.panelOpen = !sw.panelOpen">{{ sw.panelOpen ? '접기' : '자세히' }}</button>
    <button v-if="!sw.busy" class="btn ghost" type="button" @click="sw.dismiss()">닫기</button>
  </div>
</template>

<style scoped>
.sband {
  height: 56px; display: flex; align-items: center; gap: 20px; padding: 0 20px; background: var(--float);
  border-bottom: 1px solid var(--bd2); min-width: 0;
}
.route { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 280px; flex: none; }
.segs { display: flex; gap: 2px; width: 360px; flex: 0 1 360px; min-width: 120px; }
.segs span { flex: 1; font-size: 10.5px; color: var(--t3); text-align: center; line-height: 1.2; }
.segs span::after { content: ""; display: block; height: 4px; background: var(--bd2); margin-top: 3px; border-radius: 1px; transition: background-color 150ms ease-out; }
.segs .ok::after { background: var(--t1); }
.segs .skip::after { background: var(--t3); }
.segs .go::after { background: var(--ac); }
.segs .go { color: var(--ac); font-weight: 600; }
.segs .bad::after { background: var(--err); }
.segs .bad { color: var(--err); font-weight: 600; }
.segs .warn::after { background: var(--warn); }
.now { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.sband.bad .route, .sband.bad .now { color: var(--err); }
.sband.bad .now { font-weight: 600; }
.sband.warn .now { color: var(--warn); }
.pct { color: var(--t3); font-size: 12px; flex: none; }
.btn { height: 28px; padding: 0 10px; flex: none; }
.btn[aria-pressed=true] { color: var(--t1); }
</style>
