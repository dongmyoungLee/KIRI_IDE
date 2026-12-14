<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { CircleCheck, CircleX, TriangleAlert } from 'lucide-vue-next'
import {
  STEP_LABELS, STEP_STATE_LABELS, formatMs, isServerFailure, progressTitle, serverFailureText, serverOfStep, stepPosition, type StepProgress
} from '@shared/switch'
import { waitingText, type LogLine, type ServiceStatus } from '@shared/server'
import { useSwitch } from '@/stores/switch'
import { useServers } from '@/stores/servers'
import StepIcon from './StepIcon.vue'
import art from '../assets/brand/switch.jpg'

/** 가운데 영역의 단계 목록 패널: 단계별 상태(모양·글자)와 걸린 시간, 실패 사유와 되돌리기 결과 */
const sw = useSwitch()
const servers = useServers()

const p = computed(() => sw.progress)
const pos = computed(() => stepPosition(p.value?.steps ?? []))
/** 제목은 도착 업체만 보여 준다: "B업체 세팅 중", 되돌릴 때는 "A업체로 되돌리는 중" */
const title = computed(() => (p.value ? progressTitle(p.value) : ''))
const phaseText = computed(() => {
  const cur = p.value
  if (!cur) return ''
  switch (cur.phase) {
    case 'running': return cur.cancelRequested ? '지금 단계가 끝나면 취소합니다' : `${pos.value.index} / ${pos.value.total} 단계`
    case 'rollingBack': return ''
    case 'done': return sw.warningCount > 0 ? `경고 ${sw.warningCount}건` : ''
    case 'cancelled': return '원래대로 되돌렸습니다'
    default: return `${pos.value.index} / ${pos.value.total} ${pos.value.id ? STEP_LABELS[pos.value.id] : ''}에서 실패`
  }
})

// 진행 중인 단계의 걸린 시간을 보여 주기 위한 시계
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
watch(() => sw.busy, (busy) => {
  if (busy && timer === null) timer = setInterval(() => { now.value = Date.now() }, 200)
  else if (!busy && timer !== null) {
    clearInterval(timer)
    timer = null
  }
}, { immediate: true })
onBeforeUnmount(() => { if (timer !== null) clearInterval(timer) })

function timeText(s: StepProgress): string {
  if (s.state === 'running') return formatMs(Math.max(0, now.value - s.startedAt))
  if (s.state === 'skipped') return ''
  return s.ms === null ? '' : formatMs(s.ms)
}
function stateText(s: StepProgress): string {
  if (s.state === 'done' && s.warnings.length > 0) return '완료(경고)'
  return STEP_STATE_LABELS[s.state]
}
function countText(s: StepProgress): string {
  return s.count ? `${s.count.done} / ${s.count.total} ${s.count.unit}` : ''
}

// ── 서버 시작 단계(서비스별): 무엇을 기다리는지와 마지막 로그 몇 줄 ──
const LOG_TAIL = 5
/** 그 서버 단계의 서비스 상태. 이 전환의 대상 업체 서버가 아니면 null */
function serverStatus(s: StepProgress): ServiceStatus | null {
  const id = serverOfStep(s.id)
  if (id === null || !p.value || servers.active !== p.value.to) return null
  return servers.snapshot.services[id]
}
function serverWaitText(s: StepProgress): string {
  if (s.state !== 'running' || serverOfStep(s.id) === null) return ''
  const st = serverStatus(s)
  return st && st.state === 'starting' ? waitingText(st, now.value) : '서버를 띄우는 중'
}
/** 진행 중이거나 실패한 서버 단계 아래에 흘려 보일 마지막 로그 */
function serverTail(s: StepProgress): LogLine[] {
  const id = serverOfStep(s.id)
  if (id === null || (s.state !== 'running' && s.state !== 'failed') || !p.value || servers.active !== p.value.to) return []
  return servers.logsOf(id).slice(-LOG_TAIL)
}
/** 남은 진행 중 단계가 서버 대기뿐이면 패널만 닫을 수 있다(서버는 계속 뜬다) */
const onlyServersLeft = computed(() => {
  const steps = p.value?.steps ?? []
  const running = steps.filter((s) => s.state === 'running')
  return running.length > 0 && running.every((s) => serverOfStep(s.id) !== null)
})
const serverFailed = computed(() => (p.value ? isServerFailure(p.value) : false))
function openStatus(): void {
  const cur = p.value
  if (cur) sw.showStatus(cur.to)
}

const retryLabel = computed(() => {
  const cur = p.value
  if (!cur || cur.phase !== 'failed') return ''
  if (cur.resumeFrom === 'dbImport') return 'DB 교체 다시 시도'
  if (cur.resumeFrom !== null && serverOfStep(cur.resumeFrom) !== null) return '서버 다시 시작'
  return cur.resumeFrom !== null ? `${STEP_LABELS[cur.resumeFrom]}부터 다시 시도` : '다시 시도'
})
const cancelTitle = computed(() => {
  if (sw.cancellable) return '지금 단계가 끝나면 멈추고 원래대로 되돌립니다'
  if (p.value?.cancelRequested) return '취소를 기다리는 중입니다'
  return p.value?.mode === 'switch' ? 'DB 교체가 시작된 뒤에는 취소할 수 없습니다' : '이 작업은 취소할 수 없습니다'
})
</script>

<template>
  <section v-if="p" class="spanel" aria-label="전환 진행 상황">
    <div class="art" aria-hidden="true" :style="{ backgroundImage: `url(${art})` }"></div>
    <div class="inner">
      <header class="head">
        <h2>{{ title }}</h2>
        <span v-if="phaseText" class="phase" :class="[p.phase, { warned: sw.warningCount > 0 }]">{{ phaseText }}</span>
      </header>

      <ol class="steps">
        <li v-for="(s, i) in p.steps" :key="s.id" class="step" :class="s.state">
          <StepIcon :state="s.state" :warned="s.warnings.length > 0" />
          <div class="body">
            <div class="line">
              <span class="num">{{ i + 1 }}</span>
              <span class="name">{{ STEP_LABELS[s.id] }}</span>
              <span class="st">{{ stateText(s) }}</span>
              <span v-if="s.state === 'running' && countText(s)" class="cnt mono">{{ countText(s) }}</span>
              <span v-if="s.note" class="note" :title="s.note">{{ s.note }}</span>
              <span class="tm mono">{{ timeText(s) }}</span>
            </div>
            <div v-if="s.state === 'running' && s.count && s.count.total > 0" class="bar" aria-hidden="true">
              <span :style="{ width: `${Math.min(100, Math.round((s.count.done / s.count.total) * 100))}%` }"></span>
            </div>
            <p v-if="serverWaitText(s)" class="wait">{{ serverWaitText(s) }}</p>
            <pre v-if="serverTail(s).length > 0" class="tail" :class="{ bad: s.state === 'failed' }" aria-label="마지막 로그"><span v-for="l in serverTail(s)" :key="l.seq" :class="`lv-${l.level}`">{{ l.text }}
</span></pre>
            <p v-for="(w, wi) in s.warnings" :key="wi" class="warn" role="status">
              <TriangleAlert :size="14" aria-hidden="true" /><span>{{ w }}</span>
            </p>
            <p v-if="s.state === 'failed' && s.error" class="fail" role="alert">{{ s.error }}</p>
          </div>
        </li>
      </ol>

      <div v-if="p.phase === 'failed' || p.phase === 'cancelled' || p.phase === 'rollingBack'" class="after">
        <p v-if="p.dbPartial" class="partial" role="alert">
          <TriangleAlert :size="16" aria-hidden="true" />
          <span>DB 가 {{ p.to }} 덤프로 일부만 채워진 상태입니다. 실패한 파일을 고친 뒤 다시 시도해 주세요.</span>
        </p>
        <template v-if="p.rollback">
          <h3>되돌리기 결과</h3>
          <ul class="rb">
            <li v-for="(r, i) in p.rollback" :key="i" :class="{ bad: !r.ok }">
              <CircleCheck v-if="r.ok" :size="15" aria-hidden="true" />
              <CircleX v-else :size="15" aria-hidden="true" />
              <div>
                <span>{{ r.ok ? '완료' : '실패' }} · {{ r.label }}</span>
                <small v-if="r.message">{{ r.message }}</small>
              </div>
            </li>
          </ul>
        </template>
        <p v-else-if="serverFailed" class="partial" role="alert">
          <TriangleAlert :size="16" aria-hidden="true" />
          <span>{{ serverFailureText(p) }} 앞 단계는 되돌리지 않았습니다. 로그를 확인한 뒤 서버를 다시 시작해 주세요.</span>
        </p>
        <p v-else-if="p.phase === 'failed' && p.resumeFrom !== null" class="hint">
          DB 를 이미 바꿨기 때문에 브랜치와 보관한 수정사항은 되돌리지 않았습니다. 지금 코드는 {{ p.to }} 브랜치에 있습니다.
        </p>
        <p v-else-if="p.phase !== 'rollingBack'" class="hint">되돌릴 것이 없습니다.</p>
      </div>

      <p v-if="sw.error" class="fail" role="alert">{{ sw.error }}</p>

      <footer class="btns">
        <template v-if="sw.busy">
          <button class="btn" type="button" :disabled="!sw.cancellable" :title="cancelTitle" @click="sw.cancel()">취소</button>
          <button v-if="onlyServersLeft" class="btn" type="button" title="패널만 닫습니다. 서버는 계속 뜨고, 진행 상황은 위의 띠와 현황 탭에서 볼 수 있습니다" @click="sw.panelOpen = false">기다리지 않고 닫기</button>
          <span v-if="!sw.cancellable" class="hint">{{ cancelTitle }}</span>
        </template>
        <template v-else>
          <button v-if="p.phase === 'failed'" class="btn pri" type="button" @click="sw.retry()">{{ retryLabel }}</button>
          <button v-if="serverFailed" class="btn" type="button" @click="openStatus">현황에서 보기</button>
          <button class="btn" type="button" @click="sw.dismiss()">닫기</button>
        </template>
      </footer>
    </div>
  </section>
</template>

<style scoped>
.spanel { position: relative; height: 100%; overflow: auto; background: var(--panel); min-height: 0; }
/* 배경 그림은 글자 대비를 해치지 않게 아주 옅게 깔고, 라이트 테마에서는 쓰지 않는다 */
.art {
  position: absolute; inset: 0; background-size: cover; background-position: center; opacity: .1; pointer-events: none;
  -webkit-mask-image: linear-gradient(to left, black 0%, transparent 70%); mask-image: linear-gradient(to left, black 0%, transparent 70%);
}
html[data-theme=light] .art { display: none; }
.inner { position: relative; max-width: 760px; padding: 28px var(--pad) 32px 32px; }
.head { display: flex; align-items: baseline; gap: 12px; margin-bottom: 20px; }
.head h2 { font-size: 21px; font-weight: 650; }
.phase { font-size: var(--fs); color: var(--t2); }
.phase.failed { color: var(--err); font-weight: 600; }
.phase.done.warned, .phase.cancelled { color: var(--warn); font-weight: 600; }

.steps { list-style: none; padding: 0; }
.step { display: flex; gap: 12px; position: relative; padding-bottom: 14px; }
.step:not(:last-child)::before { content: ""; position: absolute; left: 10px; top: 26px; bottom: 2px; border-left: 1.5px solid var(--bd2); }
.body { flex: 1; min-width: 0; }
.line { display: flex; align-items: baseline; gap: 10px; min-height: 22px; line-height: 22px; }
.num { color: var(--t3); font-size: 11px; width: 10px; flex: none; }
.name { font-weight: 500; flex: none; }
.step.pending .name, .step.skipped .name { color: var(--t3); }
.step.running .name { font-weight: 600; }
.st { font-size: var(--fss); color: var(--t3); flex: none; }
.step.running .st { color: var(--ac); }
.step.failed .st { color: var(--err); font-weight: 600; }
.cnt { font-size: 12px; color: var(--t1); flex: none; }
.note { font-size: var(--fss); color: var(--t2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; user-select: text; }
.tm { margin-left: auto; font-size: 12px; color: var(--t3); flex: none; }
.bar { height: 4px; background: var(--bd2); border-radius: 2px; margin: 6px 0 2px; overflow: hidden; max-width: 420px; }
.bar span { display: block; height: 100%; background: var(--ac); transition: width 150ms ease-out; }
.warn {
  display: flex; gap: 8px; align-items: flex-start; margin-top: 6px; padding: 8px 12px; border-radius: var(--r);
  background: var(--ti-warn); color: var(--warn); font-size: var(--fss); line-height: 1.55; user-select: text; overflow-wrap: anywhere;
}
.warn svg { flex: none; margin-top: 2px; }
.fail {
  margin-top: 6px; padding: 8px 12px; border-radius: var(--r); background: var(--ti-err); color: var(--err);
  font-size: var(--fss); line-height: 1.55; white-space: pre-wrap; user-select: text; overflow-wrap: anywhere; font-family: var(--mono);
}
.wait { margin-top: 4px; font-size: var(--fss); color: var(--ac); }
/* 현황 카드의 "마지막 로그"와 같은 모양 */
.tail {
  margin: 6px 0 0; padding: 6px 10px; max-height: 120px; overflow: auto; border: 1px solid var(--bd); border-radius: var(--r);
  font-family: var(--mono); font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; user-select: text; color: var(--t2);
}
.tail.bad { border-color: var(--err); }
.tail .lv-error { color: var(--err); }
.tail .lv-warn { color: var(--warn); }
.after { margin: 8px 0 0 34px; }
.after h3 { font-size: var(--fs); font-weight: 600; margin: 12px 0 6px; }
.partial {
  display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: var(--r);
  background: var(--ti-err); color: var(--err); font-weight: 600; line-height: 1.55;
}
.partial svg { flex: none; margin-top: 2px; }
.rb { list-style: none; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.rb li { display: flex; gap: 8px; align-items: flex-start; color: var(--t2); line-height: 1.5; }
.rb li svg { flex: none; margin-top: 2px; color: var(--run); }
.rb li.bad { color: var(--err); }
.rb li.bad svg { color: var(--err); }
.rb small { display: block; font-size: var(--fss); color: var(--t3); font-family: var(--mono); white-space: pre-wrap; user-select: text; overflow-wrap: anywhere; }
.hint { font-size: var(--fss); color: var(--t3); line-height: 1.6; margin-top: 8px; }
.btns { display: flex; align-items: center; gap: 8px; margin: 20px 0 0 34px; }
.btns .hint { margin: 0 0 0 4px; }
</style>
