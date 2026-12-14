<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, CloudUpload, Tag } from 'lucide-vue-next'
import { GIT_LOG_MAX, pushBoundaryIndex, pushStates, relativeTime, shortHash, type GitCommitInfo, type GitRef, type PushState } from '@shared/git'
import { layoutGraph, type GraphEdge, type GraphRow } from '@shared/gitGraph'
import { useGit } from '@/stores/git'
import GitCommitInline from './GitCommitInline.vue'

/** 커밋 그래프: 레인 선과 커밋 한 줄씩. 레인 배치는 layoutGraph 의 결과만 그린다. 커밋을 누르면 그 줄 아래로 내용이 펼쳐진다. */
const git = useGit()

/** 줄 높이, 레인 간격, 왼쪽 여백, 그려 줄 레인 수 상한(그 너머는 잘린다) */
const H = 30
const MID = H / 2
const BOUND_H = 24
const LANE = 14
const PAD = 14
const MAX_LANES = 14
const LANE_COLORS = 6
const MAX_REFS = 3

interface Row { commit: GitCommitInfo; graph: GraphRow; state: PushState; refs: GitRef[]; moreRefs: number; boundary: boolean }

const listEl = ref<HTMLElement | null>(null)
const commits = computed(() => git.log?.commits ?? [])
const layout = computed(() => layoutGraph(commits.value, git.log?.head ?? ''))
const states = computed(() => (git.log ? pushStates(git.log) : new Map<string, PushState>()))
const boundaryAt = computed(() => (git.log ? pushBoundaryIndex(commits.value, git.log.head, states.value) : -1))
const now = computed(() => (git.log ? Date.now() : 0))

const rows = computed<Row[]>(() => commits.value.map((commit, i) => ({
  commit,
  graph: layout.value.rows[i],
  state: states.value.get(commit.hash) ?? 'none',
  refs: commit.refs.slice(0, MAX_REFS),
  moreRefs: Math.max(0, commit.refs.length - MAX_REFS),
  boundary: i === boundaryAt.value
})))

const graphWidth = computed(() => PAD * 2 + Math.max(0, Math.min(layout.value.lanes, MAX_LANES) - 1) * LANE)
const boundaryText = computed(() => (git.log && git.log.upstream !== '' ? `여기까지 푸시됨 · ${git.log.upstream}` : '여기까지 원격에 올라가 있음'))
const canMore = computed(() => git.log?.hasMore === true && commits.value.length < GIT_LOG_MAX)
const counts = computed(() => ({ out: git.log?.unpushed.length ?? 0, in: git.log?.incoming.length ?? 0 }))

const x = (lane: number): number => PAD + lane * LANE
const stroke = (color: number): string => `var(--lane-${color % LANE_COLORS})`
/** 줄 위쪽 끝에서 점으로 */
function inPath(e: GraphEdge): string {
  const a = x(e.from)
  const b = x(e.to)
  return a === b ? `M${a} 0V${MID}` : `M${a} 0C${a} ${MID} ${b} 0 ${b} ${MID}`
}
/** 점에서 줄 아래쪽 끝으로 */
function outPath(e: GraphEdge): string {
  const a = x(e.from)
  const b = x(e.to)
  return a === b ? `M${a} ${MID}V${H}` : `M${a} ${MID}C${a} ${H} ${b} ${MID} ${b} ${H}`
}
/** 이 줄 위쪽 끝을 지나는 레인(경계선이 줄 위에 끼어들 때 이어 그린다) */
function above(g: GraphRow): { lane: number; color: number }[] {
  return [...g.through, ...g.ins].map((e) => ({ lane: e.from, color: e.color }))
}
/** 이 줄 아래쪽 끝을 지나는 레인(펼친 내용 옆으로 이어 그린다) */
function below(g: GraphRow): { lane: number; color: number }[] {
  return [...g.through, ...g.outs].map((e) => ({ lane: e.to, color: e.color }))
}

const STATE_TEXT: Record<PushState, string> = { unpushed: '푸시 전', incoming: '받을 커밋', local: '로컬에만 있음', pushed: '푸시됨', none: '' }
function rowTitle(r: Row): string {
  const d = new Date(r.commit.time)
  const p = (n: number): string => String(n).padStart(2, '0')
  const when = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  return `${r.commit.subject}\n${r.commit.author} · ${when} · ${shortHash(r.commit.hash)}${STATE_TEXT[r.state] ? ` · ${STATE_TEXT[r.state]}` : ''}`
}
function refTitle(ref: GitRef): string {
  if (ref.kind === 'tag') return `태그 ${ref.name}`
  if (ref.kind === 'remote') return `원격 브랜치 ${ref.name}`
  if (ref.kind === 'head') return '분리된 HEAD(지금 위치)'
  return ref.current ? `현재 브랜치 ${ref.name}` : `로컬 브랜치 ${ref.name}`
}

function rowEl(hash: string): HTMLElement | null {
  return listEl.value?.querySelector<HTMLElement>(`[data-hash="${hash}"]`) ?? null
}
// 왼쪽 목록에서 커밋을 고르면 그 줄이 보이게 스크롤한다
watch(() => git.revealTick, () => {
  void nextTick(() => rowEl(git.expanded)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
})
// 왼쪽 목록에서 가리킨 커밋이 화면 밖에 있으면 보이는 데까지만 옮긴다
watch(() => git.hoverHash, (hash) => {
  if (hash !== '') rowEl(hash)?.scrollIntoView({ block: 'nearest' })
})
</script>

<template>
  <section class="gg" aria-label="커밋 그래프">
    <header class="gg-h">
      <h2>커밋 그래프</h2>
      <span v-if="git.log && git.log.hasRemote" class="legend">
        <span class="lg"><svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="4" class="ldot fill" /></svg>푸시 전<b v-if="counts.out > 0">{{ counts.out }}</b></span>
        <span class="lg"><svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="4" class="ldot" /></svg>푸시됨</span>
        <span v-if="counts.in > 0" class="lg"><svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="4" class="ldot dash" /></svg>받을 커밋<b>{{ counts.in }}</b></span>
      </span>
      <span class="spacer"></span>
      <span v-if="git.log" class="gg-count">{{ commits.length.toLocaleString() }}개{{ git.log.hasMore ? '+' : '' }}</span>
    </header>

    <p v-if="git.logError" class="gg-msg err" role="alert">{{ git.logError }}</p>
    <p v-else-if="!git.log" class="gg-msg">{{ git.logLoading ? '커밋 기록을 읽는 중…' : '' }}</p>
    <p v-else-if="commits.length === 0" class="gg-msg">아직 커밋이 없습니다.</p>

    <div v-else ref="listEl" class="gg-list" role="list" aria-label="커밋 목록">
      <p v-if="!git.log.hasRemote" class="gg-note">원격 저장소가 없어 푸시 여부를 구분하지 않습니다.</p>
      <template v-for="r in rows" :key="r.commit.hash">
        <div v-if="r.boundary" class="gg-bound" role="separator" :aria-label="boundaryText">
          <svg :width="graphWidth" :height="BOUND_H" class="gg-svg" aria-hidden="true">
            <line v-for="e in above(r.graph)" :key="e.lane" :x1="x(e.lane)" y1="0" :x2="x(e.lane)" :y2="BOUND_H" :stroke="stroke(e.color)" />
          </svg>
          <span class="bline"></span>
          <span class="blabel"><CloudUpload :size="12" aria-hidden="true" />{{ boundaryText }}</span>
          <span class="bline"></span>
        </div>
        <button
          class="gg-row"
          :class="[r.state, { on: git.expanded === r.commit.hash, hl: git.hoverHash === r.commit.hash }]"
          type="button"
          role="listitem"
          :data-hash="r.commit.hash"
          :title="rowTitle(r)"
          :aria-expanded="git.expanded === r.commit.hash"
          @click="git.toggleCommit(r.commit.hash)"
        >
          <svg :width="graphWidth" :height="H" class="gg-svg" aria-hidden="true">
            <line v-for="e in r.graph.through" :key="`t${e.from}`" :x1="x(e.from)" y1="0" :x2="x(e.from)" :y2="H" :stroke="stroke(e.color)" />
            <path v-for="e in r.graph.ins" :key="`i${e.from}`" :d="inPath(e)" :stroke="stroke(e.color)" />
            <path v-for="e in r.graph.outs" :key="`o${e.to}`" :d="outPath(e)" :stroke="stroke(e.color)" />
            <circle
              :cx="x(r.graph.lane)"
              :cy="MID"
              :r="r.commit.hash === git.log.head ? 5.5 : 4.5"
              class="dot"
              :class="[r.state, { head: r.commit.hash === git.log.head }]"
              :style="{ '--lc': stroke(r.graph.color) }"
            />
          </svg>
          <component :is="git.expanded === r.commit.hash ? ChevronDown : ChevronRight" :size="13" class="chev" aria-hidden="true" />
          <span v-for="ref in r.refs" :key="`${ref.kind}/${ref.name}`" class="ref" :class="[ref.kind, { cur: ref.current }]" :title="refTitle(ref)">
            <Tag v-if="ref.kind === 'tag'" :size="10" aria-hidden="true" />{{ ref.name }}
          </span>
          <span v-if="r.moreRefs > 0" class="ref more" :title="r.commit.refs.slice(MAX_REFS).map((x) => x.name).join(', ')">+{{ r.moreRefs }}</span>
          <span class="subj">{{ r.commit.subject }}</span>
          <span v-if="r.state === 'unpushed'" class="chip out"><ArrowUp :size="11" aria-hidden="true" />푸시 전</span>
          <span v-else-if="r.state === 'incoming'" class="chip in"><ArrowDown :size="11" aria-hidden="true" />받을 커밋</span>
          <span v-else-if="r.state === 'local'" class="chip">로컬</span>
          <span class="who">{{ r.commit.author }}</span>
          <span class="hash">{{ shortHash(r.commit.hash) }}</span>
          <span class="when">{{ relativeTime(r.commit.time, now) }}</span>
        </button>
        <div v-if="git.expanded === r.commit.hash" class="gg-open">
          <div class="rail" :style="{ width: `${graphWidth}px` }" aria-hidden="true">
            <span v-for="e in below(r.graph)" :key="e.lane" class="rline" :style="{ left: `${x(e.lane)}px`, background: stroke(e.color) }"></span>
          </div>
          <GitCommitInline class="inline" />
        </div>
      </template>

      <div class="gg-more">
        <button v-if="canMore" class="btn" type="button" :disabled="git.logLoading" @click="git.loadMore()">
          {{ git.logLoading ? '읽는 중…' : '더 보기' }}
        </button>
        <span v-else-if="git.log.hasMore" class="gg-end">최근 {{ GIT_LOG_MAX.toLocaleString() }}개까지만 보여 줍니다.</span>
        <span v-else class="gg-end">처음 커밋까지 모두 표시했습니다.</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.gg { display: flex; flex-direction: column; min-height: 0; min-width: 0; height: 100%; container-type: inline-size; }
.gg-h { flex: none; height: 40px; display: flex; align-items: center; gap: 14px; padding: 0 16px; border-bottom: 1px solid var(--bd); min-width: 0; }
.gg-h h2 { font-size: var(--fs); font-weight: 600; flex: none; }
.legend { display: flex; align-items: center; gap: 12px; min-width: 0; overflow: hidden; font-size: 11px; color: var(--t3); white-space: nowrap; }
.lg { display: inline-flex; align-items: center; gap: 4px; }
.lg b { font-weight: 600; color: var(--t2); font-variant-numeric: tabular-nums; }
.ldot { fill: none; stroke: var(--t2); stroke-width: 1.75; }
.ldot.fill { fill: var(--t2); }
.ldot.dash { stroke-dasharray: 2.5 2; }
.gg-count { flex: none; font-size: 11px; color: var(--t3); font-variant-numeric: tabular-nums; }
.gg-msg { padding: 20px 16px; color: var(--t3); }
.gg-msg.err { color: var(--err); white-space: pre-wrap; user-select: text; }
.gg-note { padding: 4px 16px 6px; font-size: var(--fss); color: var(--t3); }
.gg-list { flex: 1; min-height: 0; overflow: auto; padding: 6px 0 12px; }

.gg-row { display: flex; align-items: center; gap: 8px; width: 100%; height: 30px; padding: 0 16px 0 2px; text-align: left; min-width: 0; }
.gg-row:hover { background: var(--hover); }
.gg-row.hl { background: var(--hover); box-shadow: inset 2px 0 0 var(--info); }
.gg-row.on { background: var(--sel); }
.gg-row:focus-visible { outline-offset: -2px; }
.gg-svg { flex: none; overflow: hidden; fill: none; stroke-width: 2; }
.dot { stroke: var(--lc); stroke-width: 2; fill: var(--app); }
/* 아직 원격에 없는 커밋은 속을 채우고, 원격에 있는 커밋은 속을 비운다(색 없이도 구분된다) */
.dot.unpushed, .dot.local, .dot.none { fill: var(--lc); }
.dot.incoming { stroke-dasharray: 2.5 2; }
.dot.head { stroke-width: 3; }
.chev { flex: none; color: var(--t3); margin: 0 -4px 0 -6px; }

.ref {
  flex: 0 1 auto; min-width: 32px; max-width: 200px; display: inline-block; height: 18px; padding: 0 7px; border-radius: 999px;
  font: 500 11px/18px var(--mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  background: var(--ti-info); color: var(--info);
}
.ref :deep(svg) { vertical-align: -1px; margin-right: 3px; }
.ref.cur, .ref.head { background: var(--ac); color: var(--ac-on); font-weight: 600; }
.ref.remote { background: var(--ti-neu); color: var(--t2); box-shadow: inset 0 0 0 1px var(--bd2); }
.ref.tag { background: var(--ti-warn); color: var(--warn); }
.ref.more { flex: none; min-width: 0; background: var(--ti-neu); color: var(--t3); }
.subj { flex: 1 1 0; min-width: 80px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--t2); }
.gg-row.unpushed .subj, .gg-row.local .subj, .gg-row.none .subj { color: var(--t1); font-weight: 500; }
.gg-row.incoming .subj { font-style: italic; }
.chip {
  flex: none; display: inline-flex; align-items: center; gap: 2px; height: 18px; padding: 0 6px; border-radius: var(--rt);
  font-size: 11px; font-weight: 500; background: var(--ti-neu); color: var(--t2); white-space: nowrap;
}
.chip.out { background: var(--ti-info); color: var(--info); }
.chip.in { background: var(--ti-warn); color: var(--warn); }
.who { flex: none; width: 76px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fss); color: var(--t3); }
.hash { flex: none; font: 400 11.5px/1 var(--mono); color: var(--t3); }
.when { flex: none; width: 58px; text-align: right; font-size: var(--fss); color: var(--t3); white-space: nowrap; }

.gg-open { display: flex; align-items: stretch; padding: 0 16px 0 2px; min-width: 0; }
.rail { flex: none; position: relative; }
.rline { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; }
.inline { flex: 1; min-width: 0; margin: 2px 0 8px; }

.gg-bound { display: flex; align-items: center; gap: 8px; height: 24px; padding: 0 16px 0 2px; }
.bline { flex: 1; height: 0; border-top: 1px dashed var(--bd2); }
.blabel { flex: none; display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 500; color: var(--run); }
.gg-more { display: flex; justify-content: center; padding: 14px 0 4px; }
.gg-more .btn { height: 28px; }
.gg-end { font-size: var(--fss); color: var(--t3); }

@container (max-width: 620px) {
  .who, .hash { display: none; }
}
@container (max-width: 440px) {
  .chip { display: none; }
}
</style>
