<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FileKey, RefreshCw, Search, X } from 'lucide-vue-next'
import { serviceLabel } from '@shared/server'
import { baseName, dirName, type FileHit, type FileRootId } from '@shared/files'
import { useClients } from '@/stores/clients'
import { useSwitch } from '@/stores/switch'
import { tabKey, useFiles } from '@/stores/files'
import BrandArt from './BrandArt.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import FileTree from './FileTree.vue'
import FileEditor from './FileEditor.vue'

/** 파일 탭: 왼쪽은 빠른 열기·.env 바로가기·파일 트리, 오른쪽은 편집기. 소스를 훑어보고 설정 파일을 빠르게 고치는 용도다. */
const props = defineProps<{ visible: boolean }>()

const clients = useClients()
const sw = useSwitch()
const files = useFiles()

const rootEl = ref<HTMLElement | null>(null)
const searchEl = ref<HTMLInputElement | null>(null)
const editorRef = ref<InstanceType<typeof FileEditor> | null>(null)
/** 빠른 열기 결과에서 가리키고 있는 줄 */
const hitIdx = ref(0)
/** 저장 안 한 채 닫으려는 탭 */
const confirmClose = ref('')

const client = computed(() => clients.selectedClient)
const profile = computed(() => (client.value?.status === 'registered' ? client.value.profile : null))
const searchingMode = computed(() => files.query.trim() !== '')
/** .env 바로가기: 루트마다 그 아래의 .env* 파일 */
const envLinks = computed(() => files.usableRoots.flatMap((r) => r.env.map((name) => ({
  root: r.id, name, key: tabKey(r.id, name), label: r.services.map(serviceLabel).join('·')
}))))
/** 무엇을 보여 줄지: 안내 화면들 또는 트리와 편집기(cols) */
const screen = computed<'none' | 'unregistered' | 'invalid' | 'loading' | 'error' | 'empty' | 'cols'>(() => {
  if (!client.value) return 'none'
  if (client.value.status === 'unregistered') return 'unregistered'
  if (!profile.value) return 'invalid'
  const st = files.cur
  if (st?.rootsError) return 'error'
  if (!st?.roots) return 'loading'
  return files.usableRoots.length === 0 && files.tabs.length === 0 ? 'empty' : 'cols'
})
const multiRoot = computed(() => files.usableRoots.length > 1)
const problems = computed(() => files.roots.filter((r) => r.state === 'unregistered' || r.state === 'noFolder'))

function openProfileDialog(): void {
  const c = client.value
  if (c) clients.openDialog(c.status === 'unregistered' ? 'register' : 'edit', c.name)
}

// ── 빠른 열기 ──
function focusSearch(): void {
  void nextTick(() => {
    searchEl.value?.focus()
    searchEl.value?.select()
  })
}
function clearSearch(): void {
  files.setQuery('')
  hitIdx.value = 0
}
function openHit(hit: FileHit | undefined, pin: boolean): void {
  if (!hit) return
  void files.open(hit.root, hit.path, pin)
  if (!pin) return
  clearSearch()
  editorRef.value?.focus()
}
function onSearchKey(e: KeyboardEvent): void {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const n = files.hits.length
    if (n === 0) return
    hitIdx.value = (hitIdx.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
    void nextTick(() => rootEl.value?.querySelector('.hit.on')?.scrollIntoView({ block: 'nearest' }))
  } else if (e.key === 'Enter') {
    e.preventDefault()
    openHit(files.hits[hitIdx.value], true)
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    if (files.query !== '') clearSearch()
    else editorRef.value?.focus()
  }
}
watch(() => files.hits, () => { hitIdx.value = 0 })

// ── 닫기(저장 안 한 수정이 있으면 확인) ──
function requestClose(key: string): void {
  const tab = files.tabs.find((t) => t.key === key)
  if (!tab) return
  if (tab.dirty) confirmClose.value = key
  else files.close(key)
}
function doClose(): void {
  const key = confirmClose.value
  confirmClose.value = ''
  files.close(key)
}
const closingName = computed(() => files.tabs.find((t) => t.key === confirmClose.value)?.name ?? '')

const conflictMessage = computed(() => {
  const c = files.conflict
  if (!c) return ''
  const name = baseName(c.key.slice(c.key.indexOf(':') + 1))
  return c.reason === 'deleted'
    ? `${name} 파일이 디스크에서 사라졌습니다(지워졌거나 지금 브랜치에 없습니다). 지금 내용으로 다시 만들까요?`
    : `${name} 파일이 열어 둔 사이 디스크에서 바뀌었습니다. 덮어쓰면 디스크의 변경은 사라집니다.`
})

// ── 단축키: 편집기가 포커스를 쥐고 있어도 먼저 받도록 캡처 단계에서 듣는다 ──
function onKey(e: KeyboardEvent): void {
  if (!props.visible || !e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return
  if (document.querySelector('.dlg')) return
  if (e.code === 'KeyS') {
    e.preventDefault()
    if (!e.repeat && files.activeTab) void files.save(files.activeTab.key)
  } else if (e.code === 'KeyP') {
    e.preventDefault()
    focusSearch()
  } else if (e.code === 'KeyW') {
    // 창이 닫히지 않게 하는 일은 탭 줄이 이미 한다. 여기서는 보고 있는 파일 탭을 닫는다
    if (!e.repeat && files.activeTab) requestClose(files.activeTab.key)
  }
}
// 창으로 돌아오면 밖에서 생기거나 바뀐 파일을 반영한다
const onFocus = (): void => { if (props.visible && !sw.busy) void files.sync(clients.selected) }

function refresh(): void {
  void files.sync(clients.selected)
}

// 탭이 보이게 되거나 업체·폴더가 바뀌면 트리를 읽고, 열어 둔 파일이 디스크에서 바뀌었는지 본다
watch(
  [() => props.visible, () => clients.selected, () => profile.value?.frontend?.path, () => profile.value?.backend?.path],
  (next, prev) => {
    if (!props.visible) return
    clearSearch()
    const pathChanged = prev !== undefined && next[1] === prev[1] && (next[2] !== prev[2] || next[3] !== prev[3])
    void files.enter(clients.selected, pathChanged)
  },
  { immediate: true }
)
// 전환이 끝나면 브랜치가 달라져 있다: 트리를 새로 읽고 열린 파일을 디스크와 맞춘다
watch(() => sw.finishedTick, () => files.afterSwitch())

onMounted(() => {
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('focus', onFocus)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('focus', onFocus)
})
</script>

<template>
  <div ref="rootEl" class="fv">
    <p v-if="screen === 'none'" class="hint">왼쪽에서 업체를 선택해 주세요.</p>

    <div v-else-if="screen === 'unregistered'" class="guide">
      <BrandArt name="notes" :size="112" />
      <p>이 업체는 아직 등록되지 않았습니다. 등록하면 프론트엔드·백엔드 폴더의 파일을 보고 고칠 수 있습니다.</p>
      <button class="btn pri" type="button" @click="openProfileDialog">등록</button>
    </div>

    <p v-else-if="screen === 'invalid'" class="hint">설정 오류가 있어 파일을 볼 수 없습니다. 개발환경.md 머리말을 확인해 주세요.</p>

    <p v-else-if="screen === 'loading'" class="hint">폴더를 읽는 중…</p>

    <div v-else-if="screen === 'error'" class="guide">
      <BrandArt name="notes" :size="112" />
      <p>폴더를 읽지 못했습니다.</p>
      <pre class="detail">{{ files.cur?.rootsError }}</pre>
      <button class="btn" type="button" @click="refresh">다시 시도</button>
    </div>

    <div v-else-if="screen === 'empty'" class="guide">
      <BrandArt name="notes" :size="112" />
      <p>볼 수 있는 폴더가 없습니다.</p>
      <p v-for="r in problems" :key="r.id" class="why">
        <template v-if="r.state === 'unregistered'">{{ serviceLabel(r.id) }} 폴더가 등록되지 않았습니다.</template>
        <template v-else>{{ serviceLabel(r.id) }} 폴더를 찾지 못했습니다. <span class="path mono">{{ r.path }}</span></template>
      </p>
      <button class="btn" type="button" @click="openProfileDialog">업체 등록 창에서 폴더 고치기</button>
    </div>

    <!-- 편집기는 저장 안 한 본문을 쥐고 있으므로 안내 화면을 보여 줄 때도 없애지 않고 숨기기만 한다 -->
    <div v-show="screen === 'cols'" class="cols">
      <aside class="left">
        <header class="top">
          <label class="search" :class="{ on: searchingMode }">
            <Search :size="14" aria-hidden="true" />
            <input
              ref="searchEl"
              :value="files.query"
              type="text"
              spellcheck="false"
              placeholder="파일 이름으로 찾기 (Ctrl+P)"
              aria-label="파일 이름으로 찾기"
              @input="files.setQuery(($event.target as HTMLInputElement).value)"
              @keydown="onSearchKey"
            />
            <button v-if="files.query !== ''" class="sx" type="button" aria-label="검색어 지우기" @click="clearSearch(); focusSearch()"><X :size="13" aria-hidden="true" /></button>
          </label>
          <button class="ibtn" type="button" aria-label="새로 고침" title="트리 새로 고침" :disabled="files.loadingRoots" @click="refresh">
            <RefreshCw :size="14" :class="{ spin: files.loadingRoots }" aria-hidden="true" />
          </button>
        </header>

        <div v-if="envLinks.length > 0 && !searchingMode" class="envs" aria-label=".env 바로가기">
          <button
            v-for="e in envLinks"
            :key="e.key"
            class="env"
            :class="{ on: files.cur?.active === e.key }"
            type="button"
            :title="`${e.label} ${e.name} 열기`"
            @click="files.open(e.root, e.name, true); editorRef?.focus()"
          >
            <FileKey :size="12" aria-hidden="true" /><span v-if="multiRoot" class="env-root">{{ e.label }}</span>{{ e.name }}
          </button>
        </div>

        <div v-if="searchingMode" class="hits" role="listbox" aria-label="찾은 파일">
          <p v-if="files.searching && files.hits.length === 0" class="hint">찾는 중…</p>
          <p v-else-if="files.hits.length === 0" class="hint">찾은 파일이 없습니다. node_modules 같은 무거운 폴더는 찾지 않습니다.</p>
          <button
            v-for="(h, i) in files.hits"
            :key="tabKey(h.root, h.path)"
            class="hit"
            :class="{ on: i === hitIdx }"
            type="button"
            role="option"
            :aria-selected="i === hitIdx"
            :title="`${serviceLabel(h.root)} / ${h.path}`"
            @mousemove="hitIdx = i"
            @click="openHit(h, false)"
            @dblclick="openHit(h, true)"
          >
            <span class="hname">{{ baseName(h.path) }}</span>
            <span class="hdir">{{ multiRoot ? `${serviceLabel(h.root)} · ` : '' }}{{ dirName(h.path) }}</span>
          </button>
        </div>
        <FileTree v-else @opened="editorRef?.focus()" @edit-profile="openProfileDialog" />
      </aside>

      <FileEditor ref="editorRef" class="right" :visible="visible && screen === 'cols'" @close="requestClose" />
    </div>

    <ConfirmDialog
      v-if="confirmClose !== ''"
      title="저장 안 한 변경"
      :message="`${closingName} 파일에 저장 안 한 수정이 있습니다. 저장하지 않고 닫으면 수정한 내용이 사라집니다.`"
      confirm-label="저장하지 않고 닫기"
      cancel-label="취소"
      @confirm="doClose"
      @cancel="confirmClose = ''"
    />
    <ConfirmDialog
      v-else-if="files.conflict && files.conflict.client === clients.selected"
      :title="files.conflict.reason === 'deleted' ? '디스크에서 사라진 파일' : '디스크에서 바뀐 파일'"
      :message="conflictMessage"
      :confirm-label="files.conflict.reason === 'deleted' ? '다시 만들기' : '덮어쓰기'"
      cancel-label="취소"
      @confirm="files.resolveConflict(true)"
      @cancel="files.resolveConflict(false)"
    />
  </div>
</template>

<style scoped>
.fv { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; container-type: inline-size; }
.hint { color: var(--t3); padding: 20px var(--pad); }
.guide {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 32px var(--pad);
  text-align: center; color: var(--t2); line-height: 1.6; min-height: 0; overflow: auto;
}
.guide .why { color: var(--t3); font-size: var(--fss); }
.guide .path { font-size: 12px; user-select: text; word-break: break-all; }
.guide .detail {
  max-width: 640px; padding: 8px 12px; border-radius: var(--r); background: var(--ti-neu); color: var(--t2); font: 400 12px/1.6 var(--mono);
  white-space: pre-wrap; text-align: left; user-select: text; word-break: break-word;
}
.guide .btn { margin-top: 4px; }

.cols { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(220px, min(30%, 320px)) minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
.left { display: flex; flex-direction: column; min-height: 0; min-width: 0; border-right: 1px solid var(--bd); background: var(--panel); }
.right { min-height: 0; min-width: 0; }

.top { flex: none; display: flex; align-items: center; gap: 4px; padding: 8px 6px 6px 10px; }
.search {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 4px 0 8px; border: 1px solid var(--bd2);
  border-radius: var(--r); background: var(--app); color: var(--t3); cursor: text;
}
.search:focus-within { border-color: var(--ac); }
.search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--t1); font-size: var(--fss); }
.search input::placeholder { color: var(--t3); }
.sx { flex: none; width: 20px; height: 20px; display: grid; place-items: center; border-radius: var(--rt); color: var(--t3); }
.sx:hover { background: var(--press); color: var(--t1); }
.ibtn { width: 28px; height: 28px; display: grid; place-items: center; border-radius: var(--r); color: var(--t2); flex: none; }
.ibtn:hover { background: var(--hover); color: var(--t1); }
.ibtn:disabled { color: var(--t3); cursor: default; }
.spin { animation: fv-spin 0.9s linear infinite; }
@keyframes fv-spin { to { transform: rotate(360deg); } }

.envs { flex: none; display: flex; flex-wrap: wrap; gap: 4px; padding: 0 10px 8px; border-bottom: 1px solid var(--bd); }
.env {
  display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; border-radius: 999px; max-width: 100%;
  background: var(--ti-neu); color: var(--t1); font: 500 11.5px/1 var(--mono); white-space: nowrap; overflow: hidden;
  box-shadow: inset 0 0 0 1px var(--bd2); transition: background-color 120ms ease-out;
}
.env:hover { background: var(--hover); }
.env.on { background: var(--sel); box-shadow: inset 0 0 0 1px var(--ac); }
.env :deep(svg) { flex: none; color: var(--warn); }
.env-root { font-family: var(--ui); font-size: 11px; color: var(--t3); }

.hits { flex: 1; min-height: 0; overflow: auto; padding: 4px 0 12px; }
.hits .hint { padding: 10px 12px; font-size: var(--fss); line-height: 1.6; }
.hit { display: flex; align-items: baseline; gap: 8px; width: 100%; height: 26px; padding: 0 12px; text-align: left; white-space: nowrap; min-width: 0; }
.hit.on { background: var(--sel); }
.hit:focus-visible { outline-offset: -2px; }
.hname { flex: 0 1 auto; min-width: 24px; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
.hdir { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: var(--fss); color: var(--t3); }

/* 좁은 창에서는 트리를 조금 더 줄인다 */
@container (max-width: 640px) {
  .cols { grid-template-columns: minmax(180px, 34%) minmax(0, 1fr); }
}
</style>
