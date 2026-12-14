<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, LoaderCircle, Minus, Plus, RefreshCcw, Undo2 } from 'lucide-vue-next'
import { planDiscard, planUndo, relativeTime, shortHash, type GitAction, type GitCommitInfo, type GitFile, type GitRepoState } from '@shared/git'
import { useGit, type FileZone } from '@/stores/git'
import { useClients } from '@/stores/clients'
import GitFileRow from './GitFileRow.vue'
import GitUndoDialog from './GitUndoDialog.vue'

/** 소스 제어: 커밋 메시지, 커밋·푸시·받기 버튼, 스테이지된 변경 사항 · 변경 사항 · 커밋됨(푸시 전) 목록 */
const props = defineProps<{ repo: GitRepoState }>()
const emit = defineEmits<{ push: [] }>()

const git = useGit()

const open = ref<Record<FileZone | 'committed', boolean>>({ staged: true, unstaged: true, committed: true })
/** 상대 시각의 기준(상태를 다시 읽을 때마다 새로 잡는다) */
const now = computed(() => (props.repo ? Date.now() : 0))
const moreCommitted = computed(() => Math.max(0, props.repo.unpushedCount - props.repo.unpushed.length))
const committedTitle = computed(() => (upstreamOk.value ? `${props.repo.upstream} 에 아직 올라가지 않은 커밋` : '어느 원격에도 아직 올라가지 않은 커밋'))
function commitTitle(c: GitCommitInfo): string {
  return `${c.subject}\n${c.author} · ${shortHash(c.hash)}\n누르면 그래프에서 펼칩니다`
}
const message = ref('')

const upstreamOk = computed(() => props.repo.upstream !== '' && !props.repo.upstreamGone)
const canCommit = computed(() => git.blocked === '' && props.repo.staged.length > 0 && message.value.trim() !== '')
/** 커밋할 수 없는 이유. 할 수 있으면 '' */
const commitWhy = computed(() => {
  if (git.blocked !== '') return git.blocked
  if (props.repo.staged.length === 0) {
    return props.repo.unstaged.length === 0 ? '커밋할 변경 사항이 없습니다.' : '스테이지된 변경 사항이 없습니다. 파일의 + 를 눌러 스테이지해 주세요.'
  }
  if (message.value.trim() === '') return '커밋 메시지를 입력해 주세요.'
  return ''
})

const canPull = computed(() => git.blocked === '' && !props.repo.detached && upstreamOk.value)
const pullWhy = computed(() => {
  if (git.blocked !== '') return git.blocked
  if (props.repo.detached) return '분리된 HEAD 에서는 받을 수 없습니다.'
  if (!upstreamOk.value) return '추적 브랜치가 없어 받을 곳이 없습니다.'
  return `${props.repo.upstream} 에서 받습니다(빨리 감기만: git pull --ff-only)`
})
const canPush = computed(() => {
  const r = props.repo
  return git.blocked === '' && !r.detached && r.head !== '' && r.hasRemote && !(upstreamOk.value && r.ahead === 0)
})
const pushWhy = computed(() => {
  const r = props.repo
  if (git.blocked !== '') return git.blocked
  if (r.detached) return '분리된 HEAD 에서는 푸시할 수 없습니다.'
  if (r.head === '') return '아직 커밋이 없습니다.'
  if (!r.hasRemote) return '원격 저장소가 없습니다.'
  if (upstreamOk.value && r.ahead === 0) return '푸시할 커밋이 없습니다.'
  return upstreamOk.value ? `${r.upstream} 로 푸시합니다(git push)` : '추적 브랜치가 없습니다. 원격에 같은 이름의 브랜치로 처음 올립니다.'
})
const syncText = computed(() => {
  const r = props.repo
  if (!r.hasRemote) return '원격 저장소가 없습니다'
  if (!upstreamOk.value) return r.unpushedCount > 0 ? `어느 원격에도 없는 커밋 ${r.unpushedCount}개` : ''
  if (r.ahead === 0 && r.behind === 0) return '원격과 같음'
  return [r.ahead > 0 ? `푸시 안 된 커밋 ${r.ahead}개` : '', r.behind > 0 ? `원격보다 ${r.behind}개 뒤처짐` : ''].filter((t) => t !== '').join(' · ')
})

function isSelected(zone: FileZone, file: GitFile): boolean {
  const s = git.selection
  return s !== null && s.zone === zone && s.path === file.path
}
function stage(file: GitFile): void {
  void git.act({ type: 'stage', paths: [file.path] })
}
function unstage(file: GitFile): void {
  // 이름이 바뀐 파일은 옛 경로까지 함께 되돌려야 한다
  void git.act({ type: 'unstage', paths: file.oldPath !== '' ? [file.path, file.oldPath] : [file.path] })
}
async function commit(): Promise<void> {
  if (!canCommit.value) return
  if (await git.act({ type: 'commit', message: message.value })) message.value = ''
}
// ── 취소(변경 취소, 커밋 취소). 되돌릴 수 없는 동작이라 확인 창을 거친다 ──
const clients = useClients()
/** 확인 창에 보여 줄 대상의 최대 개수 */
const CONFIRM_ITEMS = 8

interface Confirm {
  action: GitAction
  title: string
  lead: string
  items: string[]
  more: number
  notes: string[]
  warnings: string[]
  confirmLabel: string
}
// 통째로 바꾸기만 하므로 얕게 둔다(안의 action 을 반응형 껍데기 없이 그대로 IPC 로 넘길 수 있다)
const confirm = shallowRef<Confirm | null>(null)

/** 취소할 수 있는 변경(충돌 상태는 뺀다) */
const discardable = computed(() => {
  const p = planDiscard(props.repo.unstaged, null)
  return p.tracked.length + p.untracked.length
})
const discardAllWhy = computed(() => {
  if (git.blocked !== '') return git.blocked
  if (props.repo.unstaged.length === 0) return '취소할 변경 사항이 없습니다.'
  if (discardable.value === 0) return '충돌 상태의 파일은 여기서 취소할 수 없습니다.'
  return '모든 변경 취소(추적되는 파일은 patch 로 백업, 새 파일은 휴지통으로)'
})
function discardWhy(file: GitFile): string {
  if (git.blocked !== '') return git.blocked
  if (file.code === 'U') return '충돌 상태의 파일은 여기서 취소할 수 없습니다.'
  return file.code === '?' ? '변경 취소(새 파일을 휴지통으로 보냅니다)' : '변경 취소(patch 로 백업한 뒤 되돌립니다)'
}

async function askDiscard(file: GitFile | null): Promise<void> {
  if (git.blocked !== '' || confirm.value !== null) return
  const plan = planDiscard(props.repo.unstaged, file === null ? null : [file.path])
  const targets = [...plan.tracked, ...plan.untracked]
  if (targets.length === 0) return
  let dir = ''
  try {
    dir = await window.api.gitBackupDir(clients.selected)
  } catch (e: unknown) {
    console.error(e)
  }
  const notes: string[] = []
  // 백업 위치와 새 파일의 처리를 한 줄로 알린다
  const parts: string[] = []
  if (plan.tracked.length > 0) parts.push(`백업 patch 위치: ${dir === '' ? '업체 폴더의 discarded' : dir}`)
  if (plan.untracked.length > 0) parts.push(plan.tracked.length > 0 ? `새 파일 ${plan.untracked.length}개는 삭제하지 않고 휴지통으로 이동합니다` : '새 파일은 삭제하지 않고 휴지통으로 이동합니다')
  notes.push(parts.join(' · '))
  if (plan.tracked.length > 0 && props.repo.staged.length > 0) notes.push('스테이지해 둔 내용은 그대로 둡니다.')
  confirm.value = {
    action: file === null ? { type: 'discardAll' } : { type: 'discard', paths: [file.path] },
    title: file === null ? '모든 변경 취소' : '변경 취소',
    lead: targets.length === 1
      ? '이 파일의 변경을 취소합니다. 이 동작은 되돌릴 수 없습니다.'
      : `파일 ${targets.length}개의 변경을 취소합니다. 이 동작은 되돌릴 수 없습니다.`,
    items: targets.slice(0, CONFIRM_ITEMS).map((f) => f.path),
    more: Math.max(0, targets.length - CONFIRM_ITEMS),
    notes,
    warnings: plan.conflicted.length > 0 ? [`충돌 상태의 파일 ${plan.conflicted.length}개는 취소하지 않습니다.`] : [],
    confirmLabel: targets.length === 1 ? '변경 취소' : `${targets.length}개 변경 취소`
  }
}

const SOFT_NOTE = '--soft 로 되돌리므로 변경 내용은 사라지지 않고 "스테이지된 변경 사항"에 남습니다. 커밋 메시지는 남지 않습니다.'
const MERGE_WARNING = '머지 커밋이 들어 있습니다. 머지로 들어온 커밋도 함께 브랜치에서 빠지고, 그 변경 내용도 스테이지에 남습니다.'
const commitLine = (c: GitCommitInfo): string => `${shortHash(c.hash)}  ${c.subject}`

/** 커밋 행의 취소 버튼: 맨 위는 "커밋 취소", 그 아래는 "여기까지 취소" */
function undoWhy(c: GitCommitInfo, top: boolean): string {
  if (git.blocked !== '') return git.blocked
  const plan = planUndo(props.repo.unpushed, props.repo.head, c.hash)
  if (plan.reason !== '') return plan.reason
  return top ? '커밋 취소(변경 내용은 스테이지에 남습니다)' : `여기까지 취소: 이 커밋과 그 위의 커밋 ${plan.commits.length}개를 취소합니다(변경 내용은 스테이지에 남습니다)`
}
function canUndo(c: GitCommitInfo): boolean {
  return git.blocked === '' && planUndo(props.repo.unpushed, props.repo.head, c.hash).reason === ''
}
function askUndo(c: GitCommitInfo): void {
  if (confirm.value !== null) return
  const plan = planUndo(props.repo.unpushed, props.repo.head, c.hash)
  if (git.blocked !== '' || plan.reason !== '') return
  const n = plan.commits.length
  confirm.value = {
    action: { type: 'undoCommits', hash: c.hash },
    title: n === 1 ? '커밋 취소' : '여기까지 커밋 취소',
    lead: n === 1 ? '이 커밋을 취소합니다.' : `푸시 전 커밋 ${n}개를 한꺼번에 취소합니다.`,
    items: plan.commits.slice(0, CONFIRM_ITEMS).map(commitLine),
    more: Math.max(0, n - CONFIRM_ITEMS),
    notes: [SOFT_NOTE],
    warnings: plan.hasMerge ? [MERGE_WARNING] : [],
    confirmLabel: n === 1 ? '커밋 취소' : `커밋 ${n}개 취소`
  }
}

const undoAllWhy = computed(() => {
  if (git.blocked !== '') return git.blocked
  if (props.repo.unpushedCount === 0) return '취소할 커밋이 없습니다.'
  if (!upstreamOk.value) return '추적 브랜치가 없어 어디까지 취소할지 정할 수 없습니다. 커밋 행의 "여기까지 취소"를 써 주세요.'
  return `모든 커밋 취소: 푸시 전 커밋 ${props.repo.unpushedCount}개를 취소합니다(변경 내용은 스테이지에 남습니다)`
})
const canUndoAll = computed(() => git.blocked === '' && props.repo.unpushedCount > 0 && upstreamOk.value)
function askUndoAll(): void {
  if (!canUndoAll.value || confirm.value !== null) return
  const r = props.repo
  confirm.value = {
    action: { type: 'undoAllCommits' },
    title: '모든 커밋 취소',
    lead: `푸시 전 커밋 ${r.unpushedCount}개를 모두 취소하고 ${r.upstream} ${r.behind > 0 ? '와 갈라진 지점으로' : '위치로'} 되돌립니다.`,
    items: r.unpushed.slice(0, CONFIRM_ITEMS).map(commitLine),
    more: Math.max(0, r.unpushedCount - Math.min(r.unpushed.length, CONFIRM_ITEMS)),
    notes: [SOFT_NOTE],
    warnings: r.unpushed.some((c) => c.parents.length > 1) ? [MERGE_WARNING] : [],
    confirmLabel: `커밋 ${r.unpushedCount}개 취소`
  }
}

function doConfirm(): void {
  const c = confirm.value
  confirm.value = null
  if (c) void git.act(c.action)
}

function onMessageKey(e: KeyboardEvent): void {
  if (e.key !== 'Enter' || !e.ctrlKey) return
  // 앱 전체의 Ctrl+Enter(업체 전환)로 넘어가지 않게 여기서 끝낸다
  e.preventDefault()
  e.stopPropagation()
  void commit()
}
</script>

<template>
  <div class="gc">
    <div class="cbox">
      <textarea
        v-model="message"
        class="cmsg"
        rows="1"
        placeholder="메시지 (Ctrl+Enter 로 커밋)"
        aria-label="커밋 메시지"
        spellcheck="false"
        :disabled="git.acting === 'commit'"
        @keydown="onMessageKey"
      ></textarea>
      <button class="btn pri cbtn" type="button" :disabled="!canCommit" :title="commitWhy || 'Ctrl Enter'" @click="commit">
        <LoaderCircle v-if="git.acting === 'commit'" :size="14" class="gspin" aria-hidden="true" /><Check v-else :size="14" aria-hidden="true" />
        {{ git.acting === 'commit' ? '커밋 중…' : '커밋' }}
      </button>
      <p v-if="commitWhy && repo.staged.length === 0 && git.blocked === ''" class="why">{{ commitWhy }}</p>

      <div class="sync">
        <button class="btn sbtn" :class="{ hot: canPull && repo.behind > 0 }" type="button" :disabled="!canPull" :title="pullWhy" @click="git.act({ type: 'pull' })">
          <LoaderCircle v-if="git.acting === 'pull'" :size="13" class="gspin" aria-hidden="true" /><ArrowDown v-else :size="13" aria-hidden="true" />받기<b v-if="repo.behind > 0">{{ repo.behind }}</b>
        </button>
        <button class="btn sbtn" :class="{ hot: canPush && repo.unpushedCount > 0 }" type="button" :disabled="!canPush" :title="pushWhy" @click="emit('push')">
          <LoaderCircle v-if="git.acting === 'push'" :size="13" class="gspin" aria-hidden="true" /><ArrowUp v-else :size="13" aria-hidden="true" />푸시<b v-if="repo.unpushedCount > 0">{{ repo.unpushedCount }}</b>
        </button>
        <button
          class="btn sbtn fetch"
          type="button"
          :disabled="git.blocked !== '' || !repo.hasRemote"
          :title="git.blocked || (repo.hasRemote ? '원격의 새 커밋을 확인합니다(git fetch). 내 파일은 바뀌지 않습니다.' : '원격 저장소가 없습니다.')"
          @click="git.act({ type: 'fetch' })"
        >
          <LoaderCircle v-if="git.acting === 'fetch'" :size="13" class="gspin" aria-hidden="true" /><RefreshCcw v-else :size="13" aria-hidden="true" />원격 확인
        </button>
      </div>
      <p v-if="syncText" class="synctext" :class="{ quiet: upstreamOk }">{{ syncText }}</p>
    </div>

    <div class="lists">
      <section v-if="repo.staged.length > 0" class="sec staged" aria-label="스테이지된 변경 사항">
        <header class="sh">
          <button class="stog" type="button" :aria-expanded="open.staged" @click="open.staged = !open.staged">
            <component :is="open.staged ? ChevronDown : ChevronRight" :size="14" aria-hidden="true" />스테이지된 변경 사항
          </button>
          <button class="iact" type="button" :disabled="git.blocked !== ''" :title="git.blocked || '모두 스테이지 해제(파일 내용은 그대로)'" aria-label="모두 스테이지 해제" @click="git.act({ type: 'unstageAll' })">
            <Minus :size="14" aria-hidden="true" />
          </button>
          <span class="cnt">{{ repo.staged.length }}</span>
        </header>
        <div v-show="open.staged">
          <GitFileRow v-for="f in repo.staged" :key="f.path" :file="f" :selected="isSelected('staged', f)" @open="git.openWorkFile('staged', f)">
            <button class="iact" type="button" :disabled="git.blocked !== ''" :title="git.blocked || '스테이지 해제(파일 내용은 그대로)'" :aria-label="`${f.path} 스테이지 해제`" @click="unstage(f)">
              <Minus :size="14" aria-hidden="true" />
            </button>
          </GitFileRow>
        </div>
      </section>

      <section class="sec unstaged" aria-label="변경 사항">
        <header class="sh">
          <button class="stog" type="button" :aria-expanded="open.unstaged" @click="open.unstaged = !open.unstaged">
            <component :is="open.unstaged ? ChevronDown : ChevronRight" :size="14" aria-hidden="true" />변경 사항
          </button>
          <button class="iact" type="button" :disabled="git.blocked !== '' || discardable === 0" :title="discardAllWhy" aria-label="모든 변경 취소" @click="askDiscard(null)">
            <Undo2 :size="14" aria-hidden="true" />
          </button>
          <button class="iact" type="button" :disabled="git.blocked !== '' || repo.unstaged.length === 0" :title="git.blocked || '모든 변경 사항 스테이지'" aria-label="모두 스테이지" @click="git.act({ type: 'stageAll' })">
            <Plus :size="14" aria-hidden="true" />
          </button>
          <span class="cnt">{{ repo.unstaged.length }}</span>
        </header>
        <div v-show="open.unstaged">
          <p v-if="repo.unstaged.length === 0" class="empty">{{ repo.staged.length > 0 ? '스테이지하지 않은 변경 사항이 없습니다.' : '변경 사항이 없습니다.' }}</p>
          <GitFileRow v-for="f in repo.unstaged" :key="f.path" :file="f" :selected="isSelected('unstaged', f)" @open="git.openWorkFile('unstaged', f)">
            <button class="iact" type="button" :disabled="git.blocked !== '' || f.code === 'U'" :title="discardWhy(f)" :aria-label="`${f.path} 변경 취소`" @click="askDiscard(f)">
              <Undo2 :size="14" aria-hidden="true" />
            </button>
            <button class="iact" type="button" :disabled="git.blocked !== ''" :title="git.blocked || '변경 사항 스테이지'" :aria-label="`${f.path} 스테이지`" @click="stage(f)">
              <Plus :size="14" aria-hidden="true" />
            </button>
          </GitFileRow>
        </div>
      </section>
      <p v-if="repo.filesTruncated" class="empty warn" role="status">바뀐 파일이 너무 많아 일부만 보여 줍니다.</p>

      <section class="sec committed" aria-label="커밋됨 (푸시 전)" @mouseleave="git.hoverHash = ''">
        <header class="sh">
          <button class="stog" type="button" :aria-expanded="open.committed" :title="committedTitle" @click="open.committed = !open.committed">
            <component :is="open.committed ? ChevronDown : ChevronRight" :size="14" aria-hidden="true" />커밋됨 (푸시 전)
          </button>
          <button v-if="repo.unpushedCount > 0" class="iact" type="button" :disabled="!canUndoAll" :title="undoAllWhy" aria-label="모든 커밋 취소" @click="askUndoAll">
            <Undo2 :size="14" aria-hidden="true" />
          </button>
          <span class="cnt">{{ repo.unpushedCount }}</span>
        </header>
        <div v-show="open.committed">
          <p v-if="repo.unpushedCount === 0" class="empty">{{ repo.hasRemote ? '푸시할 커밋이 없습니다.' : '원격 저장소가 없어 푸시 여부를 구분하지 않습니다.' }}</p>
          <div
            v-for="(c, i) in repo.unpushed"
            :key="c.hash"
            class="crow"
            :class="{ on: git.expanded === c.hash }"
            @mouseenter="git.hoverHash = c.hash"
          >
            <button
              class="cmain"
              type="button"
              :title="commitTitle(c)"
              @focus="git.hoverHash = c.hash"
              @blur="git.hoverHash = ''"
              @click="git.revealCommit(c.hash)"
            >
              <ArrowUp :size="12" class="cup" aria-hidden="true" />
              <span class="csubj">{{ c.subject }}</span>
              <span class="chash">{{ shortHash(c.hash) }}</span>
              <span class="cwhen">{{ relativeTime(c.time, now) }}</span>
            </button>
            <span class="cacts">
              <button
                class="iact"
                type="button"
                :disabled="!canUndo(c)"
                :title="undoWhy(c, i === 0)"
                :aria-label="i === 0 ? `커밋 취소: ${c.subject}` : `여기까지 취소: ${c.subject}`"
                @click="askUndo(c)"
              >
                <Undo2 :size="14" aria-hidden="true" />
              </button>
            </span>
          </div>
          <p v-if="moreCommitted > 0" class="empty">외 {{ moreCommitted.toLocaleString() }}개 · 오른쪽 그래프에서 볼 수 있습니다.</p>
        </div>
      </section>
    </div>

    <GitUndoDialog
      v-if="confirm"
      :title="confirm.title"
      :lead="confirm.lead"
      :items="confirm.items"
      :more="confirm.more"
      :notes="confirm.notes"
      :warnings="confirm.warnings"
      :confirm-label="confirm.confirmLabel"
      @confirm="doConfirm"
      @cancel="confirm = null"
    />
  </div>
</template>

<style scoped>
.gc { display: flex; flex-direction: column; min-height: 0; flex: 1; }
.cbox { flex: none; display: flex; flex-direction: column; gap: 6px; padding: 10px 12px 10px; }
.cmsg {
  width: 100%; min-height: 32px; max-height: 140px; field-sizing: content; resize: vertical; padding: 6px 8px; border-radius: var(--r);
  border: 1px solid var(--bd2); background: var(--app); line-height: 1.5; font-size: var(--fs);
}
.cmsg::placeholder { color: var(--t3); }
.cmsg:focus-visible { outline-offset: 0; }
.cbtn { height: 28px; width: 100%; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.cbtn:disabled { background: transparent; border-color: var(--bd2); }
.why { font-size: 11px; color: var(--t3); line-height: 1.45; }
.sync { display: flex; gap: 6px; margin-top: 2px; }
.sbtn { flex: 1; height: 26px; padding: 0 8px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; font-size: var(--fss); white-space: nowrap; }
.sbtn b { font-weight: 600; font-variant-numeric: tabular-nums; }
.sbtn.hot { border-color: var(--info); color: var(--info); background: var(--ti-info); }
.sbtn.fetch { color: var(--t2); }
.sbtn:disabled { color: var(--t3); background: transparent; border-color: var(--bd2); }
.synctext { font-size: 11px; color: var(--t3); }
/* 버튼의 숫자로 이미 보이는 내용은 화면 낭독용으로만 둔다 */
.synctext.quiet { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.gspin { animation: gc-spin 0.9s linear infinite; }
@keyframes gc-spin { to { transform: rotate(360deg); } }

.lists { flex: 1; min-height: 0; overflow: auto; padding-bottom: 8px; border-top: 1px solid var(--bd); }
.sec + .sec, .sec.committed { margin-top: 2px; }
.sh { display: flex; align-items: center; gap: 4px; height: 24px; padding-right: 10px; }
.sh:hover { background: var(--hover); }
.stog {
  flex: 1; min-width: 0; height: 100%; display: flex; align-items: center; gap: 4px; padding-left: 8px; text-align: left;
  font-size: 11px; font-weight: 600; color: var(--t2); letter-spacing: 0.02em;
}
.stog:focus-visible { outline-offset: -2px; }
.cnt {
  flex: none; min-width: 18px; height: 16px; padding: 0 5px; border-radius: 999px; display: inline-grid; place-items: center;
  font: 600 11px/1 var(--ui); background: var(--ti-neu); color: var(--t2); font-variant-numeric: tabular-nums;
}
.sec.staged .cnt { background: var(--ti-run); color: var(--run); }
.sec.unstaged .cnt { background: var(--ti-warn); color: var(--warn); }
.sec.committed .cnt { background: var(--ti-info); color: var(--info); }
.crow { display: flex; align-items: center; gap: 4px; width: 100%; height: 24px; padding-right: 10px; min-width: 0; }
.crow:hover { background: var(--hover); }
.crow.on { background: var(--sel); }
.cmain { flex: 1; min-width: 0; height: 100%; display: flex; align-items: center; gap: 6px; padding: 0 2px 0 26px; text-align: left; }
.cmain:focus-visible { outline-offset: -2px; }
/* 취소 아이콘은 마우스를 올리거나 키보드로 들어왔을 때만 보인다 */
.cacts { flex: none; display: none; align-items: center; }
.crow:hover .cacts, .crow:focus-within .cacts { display: flex; }
.crow:hover .cwhen, .crow:focus-within .cwhen { display: none; }
.cup { flex: none; color: var(--info); }
.csubj { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--t1); font-weight: 500; }
.chash { flex: none; font: 400 11px/1 var(--mono); color: var(--t3); }
.cwhen { flex: none; font-size: 11px; color: var(--t3); white-space: nowrap; }
.iact {
  flex: none; width: 20px; height: 20px; display: grid; place-items: center; border-radius: var(--rt); color: var(--t2);
  transition: background-color 120ms ease-out;
}
.iact:hover { background: var(--press); color: var(--t1); }
.iact:disabled { color: var(--t3); cursor: not-allowed; background: transparent; }
.empty { padding: 4px 12px 4px 26px; font-size: var(--fss); color: var(--t3); }
.empty.warn { color: var(--warn); }
</style>
