<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowDown, ArrowRight, ArrowUp, GitBranch, LoaderCircle, RefreshCw, TriangleAlert, X } from 'lucide-vue-next'
import { SERVICE_IDS, serviceLabel, type ServiceId } from '@shared/server'
import { GIT_ACTION_LABELS, shortHash, type GitRepoView } from '@shared/git'
import { useClients } from '@/stores/clients'
import { useSettings } from '@/stores/settings'
import { useSwitch } from '@/stores/switch'
import { useGit } from '@/stores/git'
import BrandArt from './BrandArt.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import GitChanges from './GitChanges.vue'
import GitGraph from './GitGraph.vue'
import GitDiffPanel from './GitDiffPanel.vue'

/** Git 탭: 왼쪽은 소스 제어(저장소 전환, 커밋, 스테이지된 변경 사항 · 변경 사항 · 커밋됨), 오른쪽은 늘 커밋 그래프. 파일의 변경 내용은 위에 뜨는 패널로 본다. */
const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ 'open-settings': [] }>()

const clients = useClients()
const settings = useSettings()
const sw = useSwitch()
const git = useGit()

/** 탭을 보고 있는 동안 상태를 가볍게 다시 확인하는 간격 */
const POLL_MS = 15000
/** 세그먼트 순서: 백엔드 먼저 */
const ORDER: readonly ServiceId[] = [...SERVICE_IDS].reverse()

const rootEl = ref<HTMLElement | null>(null)
const client = computed(() => clients.selectedClient)
const profile = computed(() => (client.value?.status === 'registered' ? client.value.profile : null))
const repo = computed(() => git.repo)
const upstreamOk = computed(() => repo.value !== null && repo.value.upstream !== '' && !repo.value.upstreamGone)
const branchText = computed(() => {
  const r = repo.value
  if (!r) return ''
  if (r.detached) return `분리된 HEAD (${shortHash(r.head)})`
  return r.branch
})

interface Badge { changes: number; ahead: number; behind: number; problem: boolean; loaded: boolean }
function badge(v: GitRepoView | null): Badge {
  if (!v) return { changes: 0, ahead: 0, behind: 0, problem: false, loaded: false }
  if (!v.ok) return { changes: 0, ahead: 0, behind: 0, problem: true, loaded: true }
  return { changes: v.repo.staged.length + v.repo.unstaged.length, ahead: v.repo.unpushedCount, behind: v.repo.behind, problem: false, loaded: true }
}
const badges = computed(() => ({ frontend: badge(git.views.frontend), backend: badge(git.views.backend) }))
function badgeTitle(id: ServiceId): string {
  const b = badges.value[id]
  if (!b.loaded) return serviceLabel(id)
  if (b.problem) return `${serviceLabel(id)}: 저장소를 볼 수 없습니다`
  if (b.changes === 0 && b.ahead === 0 && b.behind === 0) return `${serviceLabel(id)}: 바뀐 것 없음`
  return `${serviceLabel(id)}: 바뀐 파일 ${b.changes}개 · 푸시 전 ${b.ahead}개 · 받을 커밋 ${b.behind}개`
}

// ── 푸시(추적 브랜치가 없으면 한 번 확인한다) ──
const confirmPush = ref(false)
const firstPushMessage = computed(() => {
  const r = repo.value
  return r ? `추적 브랜치가 없습니다. ${r.pushRemote} 에 ${r.branch} 브랜치를 새로 만들어 올리고, 앞으로 그 브랜치를 추적합니다.` : ''
})
function push(): void {
  const r = repo.value
  if (!r) return
  // 처음 올리는 브랜치는 원격에 새 브랜치가 생기므로 한 번 확인한다
  if (!upstreamOk.value && r.pushRemote !== '') confirmPush.value = true
  else void git.act({ type: 'push' })
}
function doFirstPush(): void {
  confirmPush.value = false
  void git.act({ type: 'push' })
}

function openProfileDialog(): void {
  const c = client.value
  if (c) clients.openDialog(c.status === 'unregistered' ? 'register' : 'edit', c.name)
}

// ── 새로 고침 ──
function reload(force = false): void {
  void git.refresh({ withLog: props.visible, forceLog: force })
}
const onFocus = (): void => { if (props.visible) reload() }
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !props.visible || confirmPush.value) return
  if (git.diffFile === null && git.expanded === '') return
  // 다른 창이나 입력 칸의 Esc 는 건드리지 않는다
  const t = e.target
  if (document.querySelector('.dlg') || !(t instanceof Node) || !(t === document.body || rootEl.value?.contains(t))) return
  if (t instanceof HTMLTextAreaElement && git.diffFile === null) return
  e.preventDefault()
  // 변경 내용 패널이 떠 있으면 그것부터 닫고, 없으면 펼친 커밋을 접는다
  if (git.diffFile !== null) git.closeDiff()
  else git.collapseCommit()
}

let timer: ReturnType<typeof setInterval> | null = null
function poll(): void {
  if (!props.visible || !document.hasFocus() || git.acting !== null || sw.locked || git.loading) return
  void git.refresh({ withLog: true, quiet: true })
}

watch(
  [() => props.visible, () => clients.selected, () => profile.value?.frontend?.path, () => profile.value?.backend?.path, () => settings.data?.tools.git],
  () => reload(),
  { immediate: true }
)
// 전환이 끝나면 브랜치와 수정사항이 달라져 있다
watch(() => sw.finishedTick, () => reload(true))

onMounted(() => {
  window.addEventListener('focus', onFocus)
  window.addEventListener('keydown', onKey)
  timer = setInterval(poll, POLL_MS)
})
onBeforeUnmount(() => {
  window.removeEventListener('focus', onFocus)
  window.removeEventListener('keydown', onKey)
  if (timer !== null) clearInterval(timer)
})
</script>

<template>
  <div ref="rootEl" class="gv">
    <p v-if="!client" class="hint">왼쪽에서 업체를 선택해 주세요.</p>

    <div v-else-if="client.status === 'unregistered'" class="guide">
      <BrandArt name="git" :size="112" />
      <p>이 업체는 아직 등록되지 않았습니다. 등록하면 프론트엔드·백엔드 저장소의 git 현황을 볼 수 있습니다.</p>
      <button class="btn pri" type="button" @click="openProfileDialog">등록</button>
    </div>

    <p v-else-if="!profile" class="hint">설정 오류가 있어 git 현황을 볼 수 없습니다. 개발환경.md 머리말을 확인해 주세요.</p>

    <div v-else class="cols" :class="{ solo: !git.view?.ok }">
      <div class="left">
        <header class="top">
          <div class="seg" role="tablist" aria-label="저장소">
            <button
              v-for="id in ORDER"
              :key="id"
              class="seg-btn"
              :class="{ on: git.service === id }"
              type="button"
              role="tab"
              :aria-selected="git.service === id"
              :title="badgeTitle(id)"
              @click="git.setService(id)"
            >
              {{ serviceLabel(id) }}
              <TriangleAlert v-if="badges[id].problem" :size="12" class="b-warn" aria-label="볼 수 없음" />
              <template v-else-if="badges[id].loaded">
                <span v-if="badges[id].changes > 0" class="b b-chg" aria-label="바뀐 파일">{{ badges[id].changes }}</span>
                <span v-if="badges[id].ahead > 0" class="b b-up" aria-label="푸시 전"><ArrowUp :size="10" aria-hidden="true" />{{ badges[id].ahead }}</span>
                <span v-if="badges[id].behind > 0" class="b b-down" aria-label="받을 커밋"><ArrowDown :size="10" aria-hidden="true" />{{ badges[id].behind }}</span>
              </template>
            </button>
          </div>
          <span class="spacer"></span>
          <button class="ibtn" type="button" aria-label="새로 고침" title="새로 고침" :disabled="git.loading" @click="reload(true)">
            <RefreshCw :size="14" :class="{ spin: git.loading }" aria-hidden="true" />
          </button>
        </header>

        <div v-if="repo" class="brline">
          <span class="br" :class="{ warn: repo.detached }" title="현재 브랜치"><GitBranch :size="12" aria-hidden="true" />{{ branchText }}</span>
          <ArrowRight :size="12" class="arrow" aria-hidden="true" />
          <span v-if="upstreamOk" class="br up" title="추적 브랜치(upstream)">{{ repo.upstream }}</span>
          <span v-else-if="repo.upstreamGone" class="tag warn" :title="`${repo.upstream} 가 원격에서 사라졌습니다`">추적 브랜치가 사라짐</span>
          <span v-else class="tag warn" title="이 브랜치는 원격의 어느 브랜치도 추적하지 않습니다">추적 브랜치 없음</span>
        </div>

        <div v-if="sw.locked" class="note warn" role="status">{{ sw.lockReason }} 끝날 때까지 스테이지·커밋·푸시를 할 수 없습니다.</div>
        <div v-if="git.acting === 'push' || git.acting === 'pull' || git.acting === 'fetch'" class="note" role="status">
          <LoaderCircle :size="13" class="spin" aria-hidden="true" />{{ GIT_ACTION_LABELS[git.acting] }} 진행 중… 원격과 통신하고 있습니다.
        </div>
        <div v-if="git.notice" class="note" :class="git.notice.ok ? 'ok' : 'err'" :role="git.notice.ok ? 'status' : 'alert'">
          <div class="note-b">
            <b>{{ GIT_ACTION_LABELS[git.notice.action] }} {{ git.notice.ok ? '완료' : '실패' }}</b>
            <pre v-if="git.notice.text">{{ git.notice.text }}</pre>
          </div>
          <button class="xbtn" type="button" aria-label="알림 닫기" @click="git.clearNotice()"><X :size="14" aria-hidden="true" /></button>
        </div>

        <p v-if="!git.view" class="hint">저장소를 읽는 중…</p>

        <div v-else-if="!git.view.ok" class="guide">
          <BrandArt name="git" :size="112" />
          <template v-if="git.view.problem === 'unregistered'">
            <p>이 업체에는 {{ serviceLabel(git.service) }} 폴더가 등록되지 않았습니다.</p>
            <button class="btn" type="button" @click="openProfileDialog">업체 등록 창 열기</button>
          </template>
          <template v-else-if="git.view.problem === 'noFolder'">
            <p>{{ serviceLabel(git.service) }} 폴더를 찾지 못했습니다.</p>
            <p class="path mono">{{ git.view.path }}</p>
            <button class="btn" type="button" @click="openProfileDialog">업체 등록 창에서 폴더 고치기</button>
          </template>
          <template v-else-if="git.view.problem === 'notRepo'">
            <p>{{ serviceLabel(git.service) }} 폴더가 git 저장소가 아닙니다.</p>
            <p class="path mono">{{ git.view.path }}</p>
            <pre v-if="git.view.message.includes('\n')" class="detail">{{ git.view.message.split('\n').slice(1).join('\n') }}</pre>
            <button class="btn" type="button" @click="openProfileDialog">업체 등록 창에서 폴더 고치기</button>
          </template>
          <template v-else-if="git.view.problem === 'noGit'">
            <p>git 실행 파일을 찾지 못했습니다. 설정에서 git 경로를 지정해 주세요.</p>
            <p class="path mono">{{ git.view.message }}</p>
            <button class="btn" type="button" @click="emit('open-settings')">설정 열기</button>
          </template>
          <template v-else>
            <p>저장소를 읽지 못했습니다.</p>
            <pre class="detail">{{ git.view.message }}</pre>
            <button class="btn" type="button" @click="reload(true)">다시 시도</button>
          </template>
        </div>

        <template v-else>
          <GitChanges :repo="git.view.repo" @push="push" />
        </template>
      </div>

      <div v-if="git.view?.ok" class="right">
        <GitGraph />
      </div>
    </div>

    <GitDiffPanel v-if="git.diffFile" />

    <ConfirmDialog
      v-if="confirmPush"
      title="원격에 새 브랜치로 올리기"
      :message="firstPushMessage"
      confirm-label="푸시"
      cancel-label="취소"
      @confirm="doFirstPush"
      @cancel="confirmPush = false"
    />
  </div>
</template>

<style scoped>
.gv { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; container-type: inline-size; }
.hint { color: var(--t3); padding: 20px var(--pad); }
.guide {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 32px var(--pad);
  text-align: center; color: var(--t2); line-height: 1.6; min-height: 0; overflow: auto;
}
.guide .path { font-size: 12px; color: var(--t3); user-select: text; word-break: break-all; }
.guide .detail {
  max-width: 640px; padding: 8px 12px; border-radius: var(--r); background: var(--ti-neu); color: var(--t2); font: 400 12px/1.6 var(--mono);
  white-space: pre-wrap; text-align: left; user-select: text; word-break: break-word;
}
.guide .btn { margin-top: 4px; }

.cols { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(300px, min(36%, 400px)) minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
.cols.solo { grid-template-columns: minmax(0, 1fr); }
.left { display: flex; flex-direction: column; min-height: 0; min-width: 0; border-right: 1px solid var(--bd); background: var(--panel); }
.cols.solo .left { border-right: 0; background: var(--app); }
.right { min-height: 0; min-width: 0; background: var(--app); }

.top { flex: none; display: flex; align-items: center; gap: 8px; padding: 10px 8px 0 12px; }
.seg { display: inline-flex; border: 1px solid var(--bd2); border-radius: var(--r); overflow: hidden; flex: none; }
.seg-btn {
  height: 28px; padding: 0 10px; display: inline-flex; align-items: center; gap: 5px; color: var(--t2); font-weight: 500;
  transition: background-color 120ms ease-out;
}
.seg-btn + .seg-btn { border-left: 1px solid var(--bd2); }
.seg-btn:hover { background: var(--hover); }
.seg-btn.on { background: var(--ti-neu); color: var(--t1); font-weight: 600; }
.seg-btn:focus-visible { outline-offset: -2px; }
.b {
  display: inline-flex; align-items: center; gap: 1px; height: 16px; padding: 0 4px; border-radius: 999px;
  font: 600 11px/1 var(--ui); font-variant-numeric: tabular-nums;
}
.b-chg { background: var(--ti-warn); color: var(--warn); }
.b-up { background: var(--ti-info); color: var(--info); }
.b-down { background: var(--ti-neu); color: var(--t2); box-shadow: inset 0 0 0 1px var(--bd2); }
.b-warn { color: var(--warn); }
.ibtn { width: 28px; height: 28px; display: grid; place-items: center; border-radius: var(--r); color: var(--t2); flex: none; }
.ibtn:hover { background: var(--hover); color: var(--t1); }
.ibtn:disabled { color: var(--t3); cursor: default; }
.spin { animation: gv-spin 0.9s linear infinite; }
@keyframes gv-spin { to { transform: rotate(360deg); } }

.brline { flex: none; display: flex; align-items: center; gap: 6px; padding: 8px 12px 0; min-width: 0; }
.br {
  display: inline-block; height: 22px; padding: 0 8px; border-radius: 999px; min-width: 0; flex: 0 1 auto;
  background: var(--ac); color: var(--ac-on); font: 600 12px/22px var(--mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  user-select: text;
}
.br :deep(svg) { vertical-align: -2px; margin-right: 4px; }
.br.warn { background: var(--ti-warn); color: var(--warn); }
.br.up { background: var(--ti-neu); color: var(--t2); font-weight: 500; box-shadow: inset 0 0 0 1px var(--bd2); }
.brline .tag { flex: none; }
.arrow { color: var(--t3); flex: none; }

.note {
  flex: none; display: flex; align-items: flex-start; gap: 8px; margin: 8px 12px 0; padding: 6px 8px 6px 10px; border-radius: var(--r);
  font-size: var(--fss); color: var(--t2); background: var(--ti-neu);
}
.note.warn { background: var(--ti-warn); color: var(--warn); }
.note.ok { background: var(--ti-run); color: var(--run); }
.note.err { background: var(--ti-err); color: var(--err); }
.note .spin { margin-top: 2px; flex: none; }
.note-b { flex: 1; min-width: 0; }
.note-b pre { margin-top: 4px; font: 400 11.5px/1.5 var(--mono); white-space: pre-wrap; word-break: break-word; user-select: text; max-height: 120px; overflow: auto; }
.xbtn { flex: none; width: 20px; height: 20px; display: grid; place-items: center; border-radius: var(--rt); color: inherit; }
.xbtn:hover { background: var(--press); }

/* 좁은 창에서는 그래프를 아래로 내린다 */
@container (max-width: 700px) {
  .cols:not(.solo) { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1.1fr) minmax(0, 1fr); }
  .left { border-right: 0; border-bottom: 1px solid var(--bd); }
}
</style>
