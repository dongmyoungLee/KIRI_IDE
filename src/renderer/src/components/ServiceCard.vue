<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { CircleCheck, CircleX, LoaderCircle, TriangleAlert } from 'lucide-vue-next'
import type { ServiceConfig } from '@shared/client'
import { isAlive, portsText, statusLabel, statusShape, waitingText, type LogLine, type ServiceStatus } from '@shared/server'
import { buildCommandOf, buildLabel, type BuildStatus } from '@shared/build'
import StatusDot from './StatusDot.vue'
import BackendDbPassword from './BackendDbPassword.vue'

const props = defineProps<{
  title: string
  config: ServiceConfig
  status: ServiceStatus
  /** 저장소의 실제 브랜치. 분리된 HEAD 면 '', 아직 모르거나 읽을 수 없으면 null */
  actualBranch: string | null
  busy: boolean
  /** 이 서비스의 로그. 서버가 꺼져 있을 때 마지막 몇 줄을 카드에 보여 준다 */
  logs: LogLine[]
  /** 이 업체에서 본 이 서비스의 빌드 상태 */
  build: BuildStatus
  /** 지금 빌드를 시작할 수 없는 이유(전환 중, 다른 빌드 진행 중). 없으면 '' */
  buildBlocked: string
  /** 지금 시각(빌드 경과 시간 표시용) */
  now: number
  /** 백엔드 카드만: DB 비밀번호 저장 여부와 넘길 환경 변수 이름. 없으면 그 줄을 보이지 않는다 */
  dbPassword?: { saved: boolean; envName: string } | null
  /** "로그 확인" 버튼을 보일지(로그는 현재 업체의 서버 것만 있다) */
  canShowLogs?: boolean
}>()
const emit = defineEmits<{ start: []; stop: []; open: []; build: []; stopBuild: []; openBuildFolder: []; logs: [] }>()

// ── 시작 중: 무엇을 기다리는지와 경과 시간(1초마다) ──
const clock = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null
watch(() => props.status.state === 'starting', (on) => {
  if (on && ticker === null) {
    clock.value = Date.now()
    ticker = setInterval(() => { clock.value = Date.now() }, 1000)
  } else if (!on && ticker !== null) {
    clearInterval(ticker)
    ticker = null
  }
}, { immediate: true })
onBeforeUnmount(() => { if (ticker !== null) clearInterval(ticker) })
const waiting = computed(() => waitingText(props.status, clock.value))
const ports = computed(() => portsText(props.status))

const shape = computed(() => statusShape(props.status))
const alive = computed(() => isAlive(props.status))
const canOpen = computed(() => props.status.state === 'running' && props.config.url.trim() !== '')
const actualText = computed(() => (props.actualBranch === '' ? '(분리된 HEAD)' : props.actualBranch))
/** 서버가 꺼져 있으면 왜 꺼졌는지 바로 보이게 마지막 로그를 싣는다 */
const TAIL = 15
// 서버를 그냥 꺼 둔 채 빌드만 했으면 마지막 줄이 빌드 출력이므로 싣지 않는다(빌드 결과는 아래에 따로 보인다)
const tail = computed(() => (alive.value || (props.status.state === 'stopped' && props.build.state !== 'idle') ? [] : props.logs.slice(-TAIL)))
const exitText = computed(() => (!alive.value && props.status.exitCode !== null && props.status.exitCode !== 0 ? `종료 코드 ${props.status.exitCode}` : ''))
// ── 빌드 ──
const buildCommand = computed(() => buildCommandOf(props.config))
const buildPath = computed(() => (props.config.buildPath ?? '').trim())
const building = computed(() => props.build.state === 'building')
const buildBusy = computed(() => building.value || props.build.copying)
const buildText = computed(() => buildLabel(props.build, props.now))
/** 빌드 버튼을 쓸 수 없는 이유. 쓸 수 있으면 '' */
const cannotBuild = computed(() => (buildCommand.value === '' ? '빌드 명령어가 없습니다. 업체 설정에서 입력해 주세요.' : props.buildBlocked))
const buildNote = computed(() => props.build.error || props.build.note)
const mismatch = computed(() => props.actualBranch !== null && props.actualBranch !== props.config.branch)
</script>

<template>
  <section class="scard" :aria-label="title">
    <header class="scard-h">
      {{ title }}
      <span class="state" :class="shape"><StatusDot :kind="shape" />{{ statusLabel(status) }}</span>
    </header>
    <div v-if="waiting !== ''" class="bline building" role="status">
      <LoaderCircle class="spin" :size="14" aria-hidden="true" />
      <span class="bline-t">{{ waiting }}</span>
      <span class="wait-sub">DB 마이그레이션 등으로 오래 걸릴 수 있습니다. 로그는 아래 FE 로그 · BE 로그에서 볼 수 있습니다.</span>
    </div>
    <div v-if="mismatch" class="banner" role="status">
      <TriangleAlert :size="14" aria-hidden="true" />
      <span>브랜치 불일치: 프로필은 {{ config.branch }}, 실제는 {{ actualText }} 입니다.</span>
    </div>
    <div v-if="status.state === 'error' && status.error !== ''" class="banner err" role="alert">
      <span>{{ status.error }}</span>
    </div>
    <div v-else-if="alive && status.notice !== ''" class="banner" role="alert">
      <TriangleAlert :size="14" aria-hidden="true" />
      <span>{{ status.notice }}</span>
    </div>
    <div v-if="tail.length > 0" class="tail" :class="{ bad: status.state === 'error' || exitText !== '' }">
      <p class="tail-h">마지막 로그<span v-if="exitText">{{ exitText }}</span><span class="tail-tip">전체 로그는 아래 FE 로그 · BE 로그 (Ctrl+`)</span></p>
      <pre class="tail-b"><span v-for="l in tail" :key="l.seq" :class="l.level">{{ l.text }}
</span></pre>
    </div>
    <div v-if="buildText !== ''" class="bline" :class="[build.state, { copying: build.copying }]" role="status">
      <LoaderCircle v-if="buildBusy" class="spin" :size="14" aria-hidden="true" />
      <CircleCheck v-else-if="build.state === 'done'" :size="14" aria-hidden="true" />
      <CircleX v-else-if="build.state === 'failed'" :size="14" aria-hidden="true" />
      <span class="bline-t">{{ buildText }}</span>
      <template v-if="build.outDir !== ''">
        <span class="bline-d" :title="build.outDir">{{ build.outDir }}</span>
        <button class="btn bline-b" type="button" @click="emit('openBuildFolder')">폴더 열기</button>
      </template>
    </div>
    <div v-if="buildNote !== ''" class="banner" :class="{ err: build.state === 'failed' }" role="alert">
      <span>{{ buildNote }}</span>
    </div>
    <div v-if="build.state === 'failed' && build.tail.length > 0" class="tail bad">
      <p class="tail-h">빌드 로그<span v-if="build.exitCode !== null">종료 코드 {{ build.exitCode }}</span><span class="tail-tip">전체 로그는 아래 FE 로그 · BE 로그 (Ctrl+`)</span></p>
      <pre class="tail-b"><span v-for="(t, i) in build.tail" :key="i">{{ t }}
</span></pre>
    </div>
    <dl class="kv">
      <dt>폴더</dt><dd>{{ config.path }}</dd>
      <dt>브랜치</dt><dd>{{ actualBranch === null ? config.branch : actualText }}</dd>
      <dt>명령어</dt><dd>{{ config.command }}</dd>
      <dt>실행 위치</dt><dd>{{ config.cwd }}</dd>
      <dt>주소</dt><dd :class="{ dim: config.url === '' }">{{ config.url === '' ? '없음' : config.url }}</dd>
      <template v-if="status.state === 'running' && ports !== ''">
        <dt>포트</dt>
        <dd :class="{ dim: status.noPort }" :title="status.noPort ? '듣는 포트를 찾지 못해 프로세스가 살아 있는 것만 보고 실행 중으로 표시했습니다' : ''">{{ ports.replace(/^포트 /, '') }}</dd>
      </template>
      <template v-if="buildCommand !== ''"><dt>빌드 명령어</dt><dd>{{ buildCommand }}</dd></template>
      <template v-if="buildPath !== ''"><dt>빌드 폴더</dt><dd>{{ buildPath }}</dd></template>
      <template v-if="dbPassword">
        <dt>DB 비밀번호</dt>
        <dd v-if="dbPassword.saved" class="ui">저장됨 · <span class="mono">{{ dbPassword.envName }}</span> 로 전달</dd>
        <dd v-else class="dim">설정 안 함 — 프로젝트 기본값 사용</dd>
      </template>
    </dl>
    <BackendDbPassword v-if="dbPassword" :alive="alive" :busy="busy" @restart="emit('start')" />
    <div class="btns">
      <template v-if="alive">
        <button class="btn" type="button" :disabled="busy" @click="emit('start')">재시작</button>
        <button class="btn" type="button" :disabled="busy" @click="emit('stop')">중지</button>
      </template>
      <button v-else class="btn" type="button" :disabled="busy" @click="emit('start')">시작</button>
      <button v-if="building" class="btn" type="button" @click="emit('stopBuild')">빌드 중지</button>
      <button v-else class="btn" type="button" :disabled="cannotBuild !== ''" :title="cannotBuild" @click="emit('build')">빌드</button>
      <button v-if="canShowLogs" class="btn" type="button" title="아래 로그 패널에서 이 서버의 전체 로그를 봅니다" @click="emit('logs')">로그 확인</button>
      <button class="btn ghost" type="button" :disabled="!canOpen" @click="emit('open')">브라우저로 열기</button>
    </div>
  </section>
</template>

<style scoped>
.scard { border: 1px solid var(--bd); border-radius: var(--rc); background: var(--panel); box-shadow: var(--card-sh); }
.scard-h { display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--bd); font-weight: 600; }
.state { margin-left: auto; display: flex; align-items: center; gap: 6px; font-weight: 400; font-size: var(--fss); color: var(--t2); }
.state.running { color: var(--run); }
.state.error { color: var(--err); }
.banner {
  display: flex; gap: 8px; align-items: center; margin: 12px 16px 0; padding: 8px 12px; border-radius: var(--r);
  background: var(--ti-warn); color: var(--warn); font-size: var(--fss); user-select: text;
}
.banner.err { background: var(--ti-err); color: var(--err); }
.tail { margin: 12px 16px 0; border: 1px solid var(--bd); border-radius: var(--r); overflow: hidden; }
.tail.bad { border-color: var(--err); }
.tail-h { display: flex; gap: 10px; align-items: baseline; padding: 6px 10px; font-size: var(--fss); color: var(--t2); background: var(--ti-neu); }
.tail.bad .tail-h span:not(.tail-tip) { color: var(--err); font-weight: 600; }
.tail-tip { margin-left: auto; color: var(--t3); }
.tail-b { margin: 0; padding: 8px 10px; max-height: 220px; overflow: auto; font-family: var(--mono); font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; user-select: text; color: var(--t2); }
.tail-b .error { color: var(--err); }
.bline { display: flex; align-items: center; gap: 8px; margin: 12px 16px 0; font-size: var(--fss); color: var(--t2); min-width: 0; }
.bline.done { color: var(--run); }
.bline.failed { color: var(--err); }
/* 빌드 중·복사 중은 눈에 띄게(완료의 초록과 구분) */
.bline.building, .bline.copying { color: var(--info); }
.bline-t { flex: none; font-weight: 600; }
.wait-sub { min-width: 0; color: var(--t3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bline-d { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); font-size: 12px; color: var(--t2); user-select: text; }
.bline-b { flex: none; height: 24px; padding: 0 8px; font-size: var(--fss); }
.spin { animation: sc-spin 900ms linear infinite; }
@keyframes sc-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
.kv { display: grid; grid-template-columns: 90px 1fr; gap: 6px 12px; padding: 12px 16px; font-size: var(--fs); }
.kv dt { color: var(--t3); }
.kv dd { font-family: var(--mono); font-size: 12px; user-select: text; word-break: break-all; min-width: 0; }
.kv dd.dim { color: var(--t3); font-family: var(--ui); }
.kv dd.ui { font-family: var(--ui); font-size: var(--fs); }
.kv dd .mono { font-family: var(--mono); font-size: 12px; }
.btns { display: flex; gap: 8px; padding: 0 16px 14px; }
</style>
