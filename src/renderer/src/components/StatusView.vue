<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { SERVICE_IDS, isAlive, serviceLabel, type ServiceId } from '@shared/server'
import { buildTargets } from '@shared/build'
import type { DumpFolderInfo } from '@shared/client'
import { dbPillText, dbSettingsBlocked, type WorkCopyInfo } from '@shared/switch'
import { errorText } from '@shared/errorText'
import { DEFAULT_DB_ENV_NAME } from '@shared/settings'
import { CircleCheck, CircleStop, CircleX, LoaderCircle, X } from 'lucide-vue-next'
import ServiceCard from './ServiceCard.vue'
import BrandArt from './BrandArt.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { useClients } from '@/stores/clients'
import { useServers } from '@/stores/servers'
import { useBuilds } from '@/stores/builds'
import { useSettings } from '@/stores/settings'
import { useSwitch } from '@/stores/switch'
import { useDumps } from '@/stores/dumps'
import { importBandText, importRatio } from '@shared/dumpImport'
import { showLog } from '@/logPanel'

const props = defineProps<{ visible: boolean }>()

const clients = useClients()
const servers = useServers()
const builds = useBuilds()
const settings = useSettings()
const sw = useSwitch()
const dumps = useDumps()

/** 코드와 DB 가 이 업체로 맞춰져 있는지(전환을 마친 업체인지) */
const isCurrent = computed(() => client.value !== null && client.value.name === sw.active)
const switchBlocked = computed(() => sw.blockedReason(client.value))

const client = computed(() => clients.selectedClient)
const profile = computed(() => (client.value?.status === 'registered' ? client.value.profile : null))
const isActive = computed(() => client.value !== null && client.value.name === servers.active)
const aliveHere = computed(() => isActive.value && servers.anyAlive)
/** 프로필에 있는 서비스가 모두 떠 있으면 "모두 시작" 할 것이 없다 */
const allAlive = computed(() => {
  const p = profile.value
  const name = client.value?.name ?? ''
  if (!p) return false
  return SERVICE_IDS.filter((id) => p[id] !== null).every((id) => isAlive(servers.statusFor(name, id)))
})
const anyBusy = computed(() => servers.busy.frontend || servers.busy.backend)

/** "모두 빌드"를 쓸 수 없는 이유. 쓸 수 있으면 '' */
const buildAllBlocked = computed(() => {
  const targets = profile.value ? buildTargets(profile.value) : []
  if (targets.length === 0) return '빌드 명령어가 없습니다. 업체 설정에서 입력해 주세요.'
  if (sw.locked) return sw.lockReason
  return targets.some((id) => builds.busy(id)) ? '빌드가 진행 중입니다.' : ''
})

/** "DB 포함"을 쓸 수 없는 이유(설정 미비, 현재 업체 아님, 전환·가져오기 중). 쓸 수 있으면 '' */
const includeDbBlocked = computed(() => {
  const s = settings.data
  if (!s) return '설정을 읽는 중입니다.'
  const missing = dbSettingsBlocked(s, true)
  if (missing !== '') return missing
  if (!isCurrent.value) return '현재 업체가 아닙니다(지금 DB 에는 다른 업체의 데이터가 들어 있습니다). 먼저 이 업체로 전환해 주세요.'
  if (sw.locked) return sw.lockReason
  if (Object.values(dumps.byClient).some((p) => p.phase === 'running')) return '원본에서 덤프를 가져오는 중입니다.'
  return ''
})
/** 체크박스에 보이는 값이자 실제로 쓰는 값: 기억해 둔 선택이 켜져 있고 지금 쓸 수 있을 때만 켜진다 */
const includeDb = computed(() => (settings.data?.buildPrefs.includeDb ?? false) && includeDbBlocked.value === '')
function setIncludeDb(e: Event): void {
  const on = (e.target as HTMLInputElement).checked
  if (settings.data && settings.data.buildPrefs.includeDb !== on) void settings.update({ buildPrefs: { includeDb: on } })
}

// ── 빌드 진행 띠(모두 빌드 / 개별 빌드) ──
const band = computed(() => (client.value ? builds.bandFor(client.value.name) : null))
function buildAll(): void {
  const p = profile.value
  const name = client.value?.name
  if (p && name) void builds.buildAll(name, buildTargets(p), includeDb.value)
}
/** 납품 폴더가 정해진 서비스 하나로 폴더를 연다(모두 빌드면 같은 폴더) */
function openBandFolder(): void {
  const name = client.value?.name ?? ''
  const id = SERVICE_IDS.find((s) => builds.statusFor(name, s).outDir === band.value?.outDir)
  if (id) void builds.openFolder(id)
}

// ── 백엔드 DB 비밀번호(저장 여부와 넘길 변수 이름만 안다) ──
const dbPassword = computed(() => ({
  saved: settings.data?.backendDb.hasPassword ?? false,
  envName: settings.data?.backendDb.envName || DEFAULT_DB_ENV_NAME
}))

// ── 다른 업체 서버가 떠 있을 때의 확인 ──
const pending = ref<(() => Promise<void>) | null>(null)
const confirmMessage = computed(() => `${servers.active}의 서버를 종료하고 ${client.value?.name ?? ''}의 서버를 시작합니다.`)

function guarded(action: () => Promise<void>): void {
  const name = client.value?.name ?? ''
  if (servers.active !== '' && servers.active !== name && servers.anyAlive) pending.value = action
  else void action()
}
function confirmPending(): void {
  const action = pending.value
  pending.value = null
  if (action) void action()
}

function start(id: ServiceId): void {
  const name = client.value?.name
  if (name) guarded(() => servers.start(name, id))
}
function startAll(): void {
  const name = client.value?.name
  if (name) guarded(() => servers.startAll(name))
}

const openError = ref('')
async function openUrl(url: string): Promise<void> {
  try {
    await window.api.openExternal(url)
    openError.value = ''
  } catch (e: unknown) {
    console.error(e)
    openError.value = errorText(e)
  }
}

// ── 실제 브랜치 확인(바꾸지는 않는다) ──
const branches = ref<Record<ServiceId, string | null>>({ frontend: null, backend: null })
let branchSeq = 0
async function refreshBranches(): Promise<void> {
  const mine = ++branchSeq
  const p = profile.value
  const next: Record<ServiceId, string | null> = { frontend: null, backend: null }
  if (p) {
    for (const id of SERVICE_IDS) {
      const config = p[id]
      if (!config) continue
      try {
        next[id] = await window.api.currentBranch(config.path)
      } catch (e: unknown) {
        console.error(e)
      }
    }
  }
  if (mine === branchSeq) branches.value = next
}

// ── DB 덤프 폴더(지정값 또는 기본 위치)와 .sql 파일 수 ──
const dump = ref<DumpFolderInfo | null>(null)
let dumpSeq = 0
async function refreshDump(): Promise<void> {
  const mine = ++dumpSeq
  const name = profile.value ? client.value?.name ?? '' : ''
  let next: DumpFolderInfo | null = null
  if (name !== '') {
    try {
      next = await window.api.dumpFolderInfo(name)
    } catch (e: unknown) {
      console.error(e)
    }
  }
  if (mine === dumpSeq) dump.value = next
}
const dumpCount = computed(() => {
  const d = dump.value
  if (!d || d.path === '') return ''
  if (!d.exists) return '폴더 없음'
  return d.importedAt > 0 ? `.sql ${d.sqlCount}개 · ${fmtTime(d.importedAt)} 가져옴` : `.sql ${d.sqlCount}개`
})

// ── 원본 폴더 → 로컬 덤프 폴더 가져오기 ──
const importBand = computed(() => (client.value ? dumps.bandFor(client.value.name) : null))
const importing = computed(() => importBand.value?.phase === 'running')
/** 원본 칸 옆 꼬리표: 글자와 색 */
const sourceTag = computed<{ text: string; cls: string } | null>(() => {
  const d = dump.value
  if (!d || !d.custom) return null
  if (d.path === '') return { text: '데이터 폴더를 먼저 설정해 주세요', cls: 'warn' }
  if (d.sourceState === 'same') return { text: '로컬 폴더와 겹쳐 그대로 씀', cls: '' }
  if (d.sourceState === 'unreachable') {
    return { text: d.importedAt > 0 ? `원본에 연결할 수 없음(마지막 가져오기: ${fmtTime(d.importedAt)})` : '원본에 연결할 수 없음', cls: 'warn' }
  }
  if (d.needsImport) return { text: '아직 가져오지 않음', cls: 'warn' }
  if (d.sourceState === 'changed') return { text: '원본 덤프가 바뀌었습니다', cls: 'warn' }
  return { text: '연결됨', cls: '' }
})
/** "원본에서 다시 가져오기"를 쓸 수 없는 이유. 쓸 수 있으면 '' */
const importBlocked = computed(() => {
  const d = dump.value
  if (!d || !d.custom) return '원본 폴더가 지정되지 않았습니다.'
  if (d.path === '') return '데이터 폴더를 먼저 설정해 주세요.'
  if (d.sourceState === 'same') return '원본이 로컬 덤프 폴더와 겹쳐 복사하지 않습니다.'
  if (d.sourceState === 'unreachable') return `원본 폴더에 연결할 수 없습니다: ${d.source}`
  if (sw.busy && sw.progress?.to === client.value?.name) return '전환이 진행 중입니다.'
  return ''
})
function startImport(): void {
  const name = client.value?.name
  if (name) void dumps.start(name)
}
function cancelImport(): void {
  const name = client.value?.name
  if (name) void dumps.cancel(name)
}
const importPct = computed(() => (importBand.value ? Math.round(importRatio(importBand.value) * 100) : 0))

// ── 작업본("현재 DB 저장하고 넘어가기"로 만든 덤프) ──
const work = ref<WorkCopyInfo | null>(null)
let workSeq = 0
async function refreshWork(): Promise<void> {
  const mine = ++workSeq
  const name = profile.value ? client.value?.name ?? '' : ''
  let next: WorkCopyInfo | null = null
  if (name !== '') {
    try {
      next = await window.api.workCopyInfo(name)
    } catch (e: unknown) {
      console.error(e)
    }
  }
  if (mine === workSeq) work.value = next
}
function fmtTime(ms: number): string {
  if (ms <= 0) return ''
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
const workText = computed(() => {
  const w = work.value
  if (!w || w.path === '') return ''
  return w.exists && w.sqlCount > 0 ? `있음 · .sql ${w.sqlCount}개 · ${fmtTime(w.savedAt)} 저장` : '없음'
})
/** 지금 DB 에 들어 있는 덤프 */
const dbNow = computed(() => {
  const d = sw.status.db
  return d ? `${dbPillText(d)} · ${fmtTime(d.at)}` : '이 앱으로 넣은 덤프가 없습니다'
})
/** DB 버튼을 쓸 수 없는 이유. 쓸 수 있으면 '' */
const dbBlocked = computed(() => {
  if (sw.busy) return '전환이 진행 중입니다.'
  if (sw.todoRunning) return '할 일 실행 중입니다.'
  if (!isCurrent.value) return '현재 업체가 아닙니다. 먼저 이 업체로 전환해 주세요.'
  if (importing.value) return '원본에서 덤프를 가져오는 중입니다.'
  return ''
})

function refreshAll(): void {
  void refreshBranches()
  void refreshDump()
  void refreshWork()
}
// 전환이나 DB 작업이 끝나면 브랜치와 덤프 상태가 달라져 있다
watch(() => sw.finishedTick, () => { if (props.visible) refreshAll() })
// 가져오기가 끝나면 로컬 덤프 상태가 달라져 있다
watch(() => dumps.finishedTick, () => { if (props.visible) void refreshDump() })
const onFocus = (): void => { if (props.visible) refreshAll() }
watch([profile, () => props.visible, () => settings.data?.dataDir], () => { if (props.visible) refreshAll() }, { immediate: true })
// 서버를 켜고 끌 때도 다시 읽는다(그 사이 밖에서 브랜치를 바꿨을 수 있다)
watch(() => servers.snapshot, () => { if (props.visible) void refreshBranches() })
onMounted(() => window.addEventListener('focus', onFocus))
onBeforeUnmount(() => window.removeEventListener('focus', onFocus))
</script>

<template>
  <div class="stat">
    <p v-if="!client" class="hint">왼쪽에서 업체를 선택해 주세요.</p>

    <div v-else-if="client.status === 'unregistered'" class="guide">
      <BrandArt name="servers" :size="112" />
      <p>이 업체는 아직 등록되지 않았습니다. 등록하면 서버를 시작하고 상태를 볼 수 있습니다.</p>
      <button class="btn pri" type="button" @click="clients.openDialog('register', client.name)">등록</button>
    </div>

    <p v-else-if="!profile" class="hint">설정 오류가 있어 현황을 볼 수 없습니다. 개발환경.md 머리말을 확인해 주세요.</p>

    <template v-else>
      <div class="bar">
        <span v-if="isCurrent" class="tag run">현재 업체</span>
        <button v-else class="btn pri" type="button" :disabled="switchBlocked !== ''" :title="switchBlocked !== '' ? switchBlocked : 'Ctrl Enter'" @click="sw.request('switch', client.name)">이 업체로 전환</button>
        <button class="btn" type="button" :disabled="anyBusy || allAlive || sw.locked" @click="startAll">모두 시작</button>
        <button class="btn" type="button" :disabled="anyBusy || !aliveHere || sw.locked" @click="servers.stopAll()">모두 중지</button>
        <button
          v-if="band?.phase === 'running'"
          class="btn btn-ic"
          type="button"
          :aria-label="`빌드 중 ${band.finished}/${band.total}. 누르면 모두 중지`"
          title="돌고 있는 빌드를 모두 중지합니다"
          @click="builds.stopBatch()"
        >
          <LoaderCircle class="spin" :size="14" aria-hidden="true" />빌드 중 {{ band.finished }}/{{ band.total }} · 빌드 모두 중지
        </button>
        <button v-else class="btn" type="button" :disabled="buildAllBlocked !== ''" :title="buildAllBlocked" @click="buildAll">모두 빌드</button>
        <label class="incdb" :class="{ off: includeDbBlocked !== '' }" :title="includeDbBlocked">
          <input
            class="cbx"
            type="checkbox"
            :checked="includeDb"
            :disabled="includeDbBlocked !== '' || band?.phase === 'running'"
            @change="setIncludeDb"
          />
          <span>DB 포함</span>
        </label>
        <span v-if="servers.error || builds.error || openError" class="bar-err" role="alert">{{ servers.error || builds.error || openError }}</span>
      </div>

      <div v-if="band" class="bband" :class="band.phase" aria-label="빌드 진행">
        <div class="bband-row">
          <LoaderCircle v-if="band.phase === 'running'" class="spin" :size="14" aria-hidden="true" />
          <CircleCheck v-else-if="band.phase === 'done'" :size="14" aria-hidden="true" />
          <CircleX v-else-if="band.phase === 'failed'" :size="14" aria-hidden="true" />
          <CircleStop v-else :size="14" aria-hidden="true" />
          <span class="bband-t">{{ band.text }}</span>
          <template v-if="band.phase === 'done' && band.outDir !== ''">
            <span class="bband-d" :title="band.outDir">— 납품 폴더: {{ band.outDir }}</span>
            <button class="btn bband-b" type="button" @click="openBandFolder">폴더 열기</button>
          </template>
          <button v-if="band.phase !== 'running'" class="btn ghost bband-x" type="button" aria-label="빌드 결과 닫기" title="닫기" @click="builds.dismiss()">
            <X :size="14" aria-hidden="true" />
          </button>
        </div>
        <p v-if="band.note !== ''" class="bband-n">{{ band.note }}</p>
        <div v-if="band.phase === 'running'" class="bband-bar" aria-hidden="true"><span /></div>
      </div>

      <template v-for="id in SERVICE_IDS" :key="id">
        <ServiceCard
          v-if="profile[id]"
          :title="serviceLabel(id)"
          :config="profile[id]"
          :status="servers.statusFor(client.name, id)"
          :actual-branch="branches[id]"
          :busy="servers.busy[id] || sw.locked"
          :logs="client.name === servers.snapshot.active ? servers.logsOf(id) : []"
          @start="start(id)"
          @stop="servers.stop(id)"
          :build="builds.statusFor(client.name, id)"
          :build-blocked="sw.locked ? sw.lockReason : builds.busy(id) ? '빌드가 진행 중입니다.' : ''"
          :now="builds.now"
          :db-password="id === 'backend' ? dbPassword : null"
          @open="openUrl(profile[id].url)"
          @build="builds.build(client.name, id)"
          @stop-build="builds.stop(id)"
          @open-build-folder="builds.openFolder(id)"
          :can-show-logs="isCurrent"
          @logs="showLog(id)"
        />
        <p v-else class="absent">이 업체는 {{ serviceLabel(id) }}를 사용하지 않습니다.</p>
      </template>

      <section class="scard" aria-label="DB">
        <header class="scard-h">
          DB
          <span v-if="isCurrent && sw.status.db" class="tag" :class="sw.status.db.partial ? 'err' : sw.status.db.kind === 'work' ? 'info' : ''">
            {{ sw.status.db.partial ? '일부만 들어감' : sw.status.db.kind === 'work' ? '작업본' : '원본' }}
          </span>
        </header>
        <div v-if="importBand" class="bband dband" :class="importBand.phase" aria-label="덤프 가져오기 진행">
          <div class="bband-row">
            <LoaderCircle v-if="importBand.phase === 'running'" class="spin" :size="14" aria-hidden="true" />
            <CircleCheck v-else-if="importBand.phase === 'done'" :size="14" aria-hidden="true" />
            <CircleX v-else-if="importBand.phase === 'failed'" :size="14" aria-hidden="true" />
            <CircleStop v-else :size="14" aria-hidden="true" />
            <span class="bband-t">{{ importBandText(importBand) }}</span>
            <span v-if="importBand.phase === 'running' && importBand.currentFile !== ''" class="bband-d" :title="importBand.currentFile">— {{ importBand.currentFile }}</span>
            <button v-if="importBand.phase === 'running'" class="btn bband-b bband-x" type="button" @click="cancelImport">취소</button>
            <button v-else class="btn ghost bband-x" type="button" aria-label="가져오기 결과 닫기" title="닫기" @click="dumps.dismiss(client.name)">
              <X :size="14" aria-hidden="true" />
            </button>
          </div>
          <p v-if="importBand.error !== '' || importBand.note !== ''" class="bband-n">{{ importBand.error || importBand.note }}</p>
          <div v-if="importBand.phase === 'running'" class="bband-bar fill" aria-hidden="true"><span :style="{ width: `${importPct}%` }" /></div>
        </div>
        <dl class="kv">
          <dt>DB명</dt>
          <dd v-if="(settings.data?.mysql.database ?? '') !== ''">{{ settings.data?.mysql.database }}</dd>
          <dd v-else class="dim">설정되지 않음</dd>
          <dt>들어 있는 것</dt><dd :class="{ dim: !sw.status.db }">{{ dbNow }}</dd>
          <dt>덤프 폴더</dt>
          <dd v-if="dump && dump.path !== ''">{{ dump.path }}<span class="tag" :class="{ warn: !dump.exists }">{{ dumpCount }}</span></dd>
          <dd v-else class="dim">데이터 폴더가 설정되지 않았습니다.</dd>
          <template v-if="dump && dump.custom">
            <dt>원본</dt>
            <dd>{{ dump.source }}<span v-if="sourceTag" class="tag" :class="sourceTag.cls">{{ sourceTag.text }}</span></dd>
          </template>
          <dt>작업본</dt>
          <dd v-if="work && work.path !== ''" :class="{ dim: !(work.exists && work.sqlCount > 0) }">{{ workText }}</dd>
          <dd v-else class="dim">데이터 폴더가 설정되지 않았습니다.</dd>
        </dl>
        <div class="btns">
          <button class="btn" type="button" :disabled="dbBlocked !== ''" :title="dbBlocked" @click="sw.request('dbOnly', client.name)">DB 만 다시 넣기</button>
          <button class="btn" type="button" :disabled="dbBlocked !== ''" :title="dbBlocked" @click="sw.request('dbSave', client.name)">현재 DB 를 작업본으로 저장</button>
          <button
            v-if="dump && dump.custom && dump.sourceState !== 'same'"
            class="btn"
            :class="{ pri: dump.sourceState === 'changed' || dump.needsImport }"
            type="button"
            :disabled="importBlocked !== '' || importing"
            :title="importBlocked"
            @click="startImport"
          >원본에서 다시 가져오기</button>
          <button class="btn ghost" type="button" :disabled="!dump || dump.path === ''" @click="clients.openFolder('clientDb', client.name)">DB 폴더 열기</button>
          <span v-if="clients.error || dumps.error" class="bar-err" role="alert">{{ clients.error || dumps.error }}</span>
        </div>
      </section>
    </template>

    <ConfirmDialog
      v-if="pending"
      title="다른 업체의 서버가 실행 중입니다"
      :message="confirmMessage"
      confirm-label="시작"
      cancel-label="취소"
      @confirm="confirmPending"
      @cancel="pending = null"
    />
  </div>
</template>

<style scoped>
.stat { display: flex; flex-direction: column; gap: 12px; max-width: 900px; }
.hint { color: var(--t3); }
.guide {
  display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 32px 0; text-align: center;
  color: var(--t2); line-height: 1.6;
}
.bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.bar-err { color: var(--err); font-size: var(--fss); user-select: text; margin-left: 4px; }
.absent {
  padding: 12px 16px; border: 1px dashed var(--bd2); border-radius: var(--rc); color: var(--t3);
}
.scard { border: 1px solid var(--bd); border-radius: var(--rc); background: var(--panel); box-shadow: var(--card-sh); }
.scard-h { display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--bd); font-weight: 600; }
.kv { display: grid; grid-template-columns: 90px 1fr; gap: 6px 12px; padding: 12px 16px 6px; font-size: var(--fs); }
.kv dt { color: var(--t3); }
.kv dd { font-family: var(--mono); font-size: 12px; user-select: text; word-break: break-all; min-width: 0; }
.kv dd .tag { margin-left: 8px; vertical-align: middle; }
.kv dd.dim { color: var(--t3); font-family: var(--ui); }
.btns { display: flex; align-items: center; gap: 8px; padding: 0 16px 14px; }
.scard-h .tag { font-weight: 500; }
.btn-ic { display: inline-flex; align-items: center; gap: 6px; }
.incdb { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-size: var(--fss); color: var(--t2); }
.incdb.off { cursor: default; color: var(--t3); }
/* 빌드 진행 띠 */
.bband { border: 1px solid var(--bd); border-radius: var(--rc); background: var(--panel); overflow: hidden; font-size: var(--fss); }
.bband.running { border-color: var(--info); }
.bband.failed { border-color: var(--err); }
.bband-row { display: flex; align-items: center; gap: 8px; padding: 8px 12px; min-width: 0; color: var(--t2); }
.bband.running .bband-row { color: var(--info); }
.bband.done .bband-row { color: var(--run); }
.bband.failed .bband-row { color: var(--err); }
.bband-t { flex: none; font-weight: 600; }
.bband-d { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); font-size: 12px; color: var(--t2); user-select: text; }
.bband-b { flex: none; height: 24px; padding: 0 8px; font-size: var(--fss); }
.bband-x { flex: none; margin-left: auto; height: 24px; padding: 0 6px; display: inline-grid; place-items: center; }
.bband-n { padding: 0 12px 8px 34px; color: var(--warn); user-select: text; }
/* 끝을 알 수 없으므로 막대가 계속 흐른다 */
.bband-bar { height: 2px; background: var(--ti-info); overflow: hidden; }
.bband-bar span { display: block; width: 30%; height: 100%; background: var(--info); animation: bb-flow 1.4s ease-in-out infinite; }
@keyframes bb-flow { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
/* 덤프 가져오기 띠: DB 카드 안에 두고, 진행률을 알 수 있으므로 막대가 채워진다 */
.dband { margin: 12px 16px 0; }
.bband-bar.fill span { animation: none; transition: width 200ms linear; }
.spin { animation: sv-spin 900ms linear infinite; }
@keyframes sv-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .spin { animation: none; }
  .bband-bar { display: none; }
}
.btns { flex-wrap: wrap; }
</style>
