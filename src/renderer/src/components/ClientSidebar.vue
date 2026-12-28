<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import {
  ContextMenuContent, ContextMenuItem, ContextMenuPortal, ContextMenuRoot, ContextMenuSeparator, ContextMenuTrigger,
  DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger
} from 'reka-ui'
import { Ellipsis, ListTodo, PanelLeftClose, SquareTerminal, Star } from 'lucide-vue-next'
import BrandArt from './BrandArt.vue'
import type { ClientSummary } from '@shared/client'
import { SERVICE_IDS, serviceLabel } from '@shared/server'
import { errorText } from '@shared/errorText'
import StatusDot from './StatusDot.vue'
import iconServerOn from '../assets/brand/server-on.svg'
import ConfirmDialog from './ConfirmDialog.vue'
import DeleteClientDialog from './DeleteClientDialog.vue'
import { useClients } from '@/stores/clients'
import { useServers } from '@/stores/servers'
import { useTerminals } from '@/stores/terminals'
import { useSwitch } from '@/stores/switch'
import { useTodos } from '@/stores/todos'
import { buildSections, flattenSections } from '@/clientList'

const emit = defineEmits<{ 'open-settings': []; collapse: [] }>()

const clients = useClients()
const servers = useServers()

/**
 * 서버 배지: 이 업체의 서버가 떠 있을 때만 보인다.
 * ready: 등록된 서버(프론트엔드·백엔드)가 모두 실행 중 / starting: 하나라도 시작 중 / partial: 일부만 실행 중
 */
function serverBadge(c: ClientSummary): '' | 'ready' | 'starting' | 'partial' {
  if (c.name !== servers.active || c.profile === null) return ''
  const states = SERVICE_IDS.filter((id) => c.profile?.[id]).map((id) => servers.snapshot.services[id].state)
  if (states.length === 0 || !states.some((x) => x === 'running' || x === 'starting')) return ''
  if (states.some((x) => x === 'starting')) return 'starting'
  return states.every((x) => x === 'running') ? 'ready' : 'partial'
}
/** 번개 아이콘의 설명. running 은 실제로 준비된 것(포트가 열림)이고, 포트를 확인하지 못하고 넘어간 서비스가 있으면 그렇게 적는다 */
function readyTitle(c: ClientSummary): string {
  const unchecked = SERVICE_IDS.filter((id) => c.profile?.[id] && servers.snapshot.services[id].noPort).map(serviceLabel)
  const base = '등록된 서버가 모두 준비됐습니다(포트가 열림)'
  return unchecked.length > 0 ? `${base}\n${unchecked.join('·')}: 포트 확인 못 함 — 듣는 포트가 없어 프로세스가 살아 있는 것만 보고 표시했습니다` : base
}
const terminals = useTerminals()
const sw = useSwitch()
const todos = useTodos()

const query = ref('')
const sections = computed(() => buildSections(clients.list, query.value, sw.active))
const ordered = computed(() => flattenSections(sections.value))

const hasDir = computed(() => clients.clientsDir !== null && clients.clientsDir !== '')
const dirMissing = computed(() => clients.clientsDir === '')
const folderEmpty = computed(() => hasDir.value && clients.loaded && clients.list.length === 0)
const noMatch = computed(() => clients.list.length > 0 && ordered.value.length === 0)

const listEl = ref<HTMLElement | null>(null)
const focusIdx = ref(0)
const menuFor = ref('')

function indexOf(c: ClientSummary): number {
  return ordered.value.findIndex((x) => x.name === c.name)
}

function isTabStop(c: ClientSummary): boolean {
  const idx = indexOf(c)
  const stop = Math.min(focusIdx.value, ordered.value.length - 1)
  return idx === stop
}

/** "선택"(파란 막대)과 별개로, 서버가 떠 있는 활성 업체는 채운 초록 원으로 표시한다 */
function dotKind(c: ClientSummary): 'running' | 'stopped' {
  return c.name === servers.active && servers.anyAlive ? 'running' : 'stopped'
}

function isFavorite(c: ClientSummary): boolean {
  return c.profile?.favorite === true
}

function focusRow(idx: number): void {
  void nextTick(() => {
    listEl.value?.querySelectorAll<HTMLElement>('[role="option"]')[idx]?.focus()
  })
}

function onKey(e: KeyboardEvent): void {
  const target = e.target as HTMLElement
  if (target.closest('.rbtn')) return
  const last = ordered.value.length - 1
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const next = e.key === 'ArrowDown' ? Math.min(last, focusIdx.value + 1) : Math.max(0, focusIdx.value - 1)
    focusIdx.value = next
    focusRow(next)
    return
  }
  const current = ordered.value[focusIdx.value]
  if (!current) return
  if (e.key === 'Enter') {
    e.preventDefault()
    void clients.select(current.name)
  } else if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault()
    void clients.toggleFavorite(current.name)
  }
  // 메뉴 키와 Shift+F10 은 막지 않는다: 브라우저가 우클릭 메뉴를 그 행에서 연다
}

function onFilterKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && query.value !== '') {
    e.preventDefault()
    query.value = ''
  } else if (e.key === 'ArrowDown' && ordered.value.length > 0) {
    e.preventDefault()
    focusIdx.value = 0
    focusRow(0)
  }
}

function setMenu(name: string, open: boolean): void {
  if (open) menuFor.value = name
  else if (menuFor.value === name) menuFor.value = ''
}

/** 전환: 확인 창을 거친다. 전환할 수 없는 업체면 이유를 알린다. */
function requestSwitch(c: ClientSummary): void {
  void clients.select(c.name).then((ok) => { if (ok) sw.request('switch', c.name) })
}
function switchLabel(c: ClientSummary): string {
  if (c.name === sw.active) return '전환 (현재 업체)'
  if (c.status === 'invalid') return '전환 (설정 오류)'
  if (sw.todoRunning) return '전환 (할 일 실행 중)'
  return sw.busy ? '전환 (진행 중)' : '전환'
}

function editProfile(name: string): void {
  clients.openDialog('edit', name)
}

// ── 우클릭 메뉴 동작 ──
function serversUp(c: ClientSummary): boolean {
  return c.name === servers.active && servers.anyAlive
}

/** 다른 업체의 서버가 떠 있으면 확인을 받고 시작한다 */
const startTarget = ref('')
function startServers(name: string): void {
  if (servers.active !== '' && servers.active !== name && servers.anyAlive) startTarget.value = name
  else void servers.startAll(name)
}
function confirmStart(): void {
  const name = startTarget.value
  startTarget.value = ''
  if (name !== '') void servers.startAll(name)
}

const unregisterTarget = ref('')
const deleteTarget = ref<ClientSummary | null>(null)
const working = ref(false)
const deleteError = ref('')
const deleteFolder = computed(() => {
  const dir = (clients.clientsDir ?? '').replace(/[\\/]+$/, '')
  return deleteTarget.value ? `${dir}\\${deleteTarget.value.name}` : ''
})

function askDelete(c: ClientSummary): void {
  deleteError.value = ''
  deleteTarget.value = c
}

async function doUnregister(): Promise<void> {
  const name = unregisterTarget.value
  unregisterTarget.value = ''
  if (name === '' || working.value) return
  working.value = true
  try {
    await clients.unregister(name)
  } catch (e: unknown) {
    console.error(e)
    clients.error = errorText(e)
  } finally {
    working.value = false
  }
}

async function doDelete(): Promise<void> {
  const target = deleteTarget.value
  if (!target || working.value) return
  working.value = true
  try {
    // 업체 삭제는 앱의 등록만 지운다. 옵시디언의 업체 폴더와 노트는 건드리지 않는다.
    await clients.unregister(target.name)
    deleteTarget.value = null
  } catch (e: unknown) {
    console.error(e)
    deleteError.value = errorText(e)
  } finally {
    working.value = false
  }
}
</script>

<template>
  <aside class="side">
    <div class="filter">
      <input
        v-model="query"
        class="filter-in"
        type="text"
        placeholder="이름으로 찾기"
        aria-label="업체 이름으로 찾기"
        autocomplete="off"
        spellcheck="false"
        @keydown="onFilterKey"
      />
      <button class="fold" type="button" aria-label="업체 목록 접기" title="업체 목록 접기 (Ctrl+B)" :aria-expanded="true" @click="emit('collapse')">
        <PanelLeftClose :size="16" aria-hidden="true" />
      </button>
    </div>

    <div v-if="clients.error" class="err-banner" role="alert">{{ clients.error }}</div>

    <div v-if="dirMissing" class="empty">
      <BrandArt name="clients" :size="96" />
      <p>옵시디언 업체 폴더가 설정되지 않았습니다. 설정에서 폴더를 지정해 주세요.</p>
      <button class="btn pri" type="button" @click="emit('open-settings')">설정 열기</button>
    </div>
    <div v-else-if="folderEmpty" class="empty">
      <BrandArt name="clients" :size="96" />
      <p>업체를 추가하세요.</p>
      <button class="btn pri" type="button" @click="clients.openDialog('create')">업체 추가</button>
    </div>
    <div v-else-if="noMatch" class="empty small"><p>일치하는 업체가 없습니다.</p></div>

    <div v-else ref="listEl" class="list" role="listbox" aria-label="업체 목록" @keydown="onKey">
      <template v-for="s in sections" :key="s.key">
        <div class="sec" role="presentation"><span>{{ s.title }}</span></div>
        <ContextMenuRoot v-for="c in s.items" :key="c.name">
        <ContextMenuTrigger as-child>
        <div
          class="row"
          :class="{ cur: c.name === clients.selected, muted: c.status !== 'registered' }"
          role="option"
          :aria-selected="c.name === clients.selected"
          :tabindex="isTabStop(c) ? 0 : -1"
          @focus="focusIdx = indexOf(c)"
          @click="clients.select(c.name)"
          @dblclick="requestSwitch(c)"
        >
          <StatusDot :kind="dotKind(c)" />
          <span class="nm" :title="c.name">{{ c.name }}</span>
          <span v-if="c.name === sw.active" class="bdg act" title="코드와 DB 가 이 업체로 맞춰져 있습니다">현재</span>
          <span v-if="serverBadge(c) === 'starting'" class="bdg srv" title="서버를 시작하는 중입니다. 포트가 열려 요청을 받을 준비가 되면 번개 아이콘으로 바뀝니다">서버 시작 중</span>
          <span v-else-if="serverBadge(c) === 'partial'" class="bdg srv warn" title="일부 서버만 실행 중입니다. 현황 탭에서 확인하세요">서버 일부만 실행</span>
          <span v-if="terminals.counts[c.name]" class="tcount" :title="`실행 중인 터미널 ${terminals.counts[c.name]}개`">
            <SquareTerminal :size="12" aria-hidden="true" />{{ terminals.counts[c.name] }}
            <span class="sr-only">실행 중인 터미널</span>
          </span>
          <span v-if="todos.counts[c.name]" class="tcount" :title="`대기 중인 할 일 ${todos.counts[c.name]}개`">
            <ListTodo :size="12" aria-hidden="true" />{{ todos.counts[c.name] }}
            <span class="sr-only">대기 중인 할 일</span>
          </span>
          <span v-if="c.status === 'invalid'" class="bdgs">
            <span class="bdg warn" :title="c.error">⚠ 설정 오류</span>
          </span>
          <template v-if="c.status === 'registered'">
            <button
              class="rbtn star"
              :class="{ on: isFavorite(c) }"
              type="button"
              tabindex="-1"
              :aria-label="isFavorite(c) ? `${c.name} 즐겨찾기 해제` : `${c.name} 즐겨찾기`"
              :aria-pressed="isFavorite(c)"
              :title="isFavorite(c) ? '즐겨찾기 해제 (F)' : '즐겨찾기 (F)'"
              @click.stop="clients.toggleFavorite(c.name)"
            >
              <Star :size="14" :fill="isFavorite(c) ? 'currentColor' : 'none'" aria-hidden="true" />
            </button>
            <DropdownMenuRoot :open="menuFor === c.name" @update:open="setMenu(c.name, $event)">
              <DropdownMenuTrigger
                class="rbtn more"
                :class="{ keep: menuFor === c.name }"
                tabindex="-1"
                :aria-label="`${c.name} 메뉴`"
                title="메뉴"
                @click.stop
              >
                <Ellipsis :size="14" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuPortal>
                <DropdownMenuContent class="menu" align="end" :side-offset="4">
                  <DropdownMenuItem class="menu-item" @select="editProfile(c.name)">설정 편집</DropdownMenuItem>
                  <DropdownMenuItem class="menu-item" @select="clients.openFolder('clientNotes', c.name)">노트 폴더 열기</DropdownMenuItem>
                  <DropdownMenuItem class="menu-item" @select="clients.openFolder('clientDb', c.name)">DB 폴더 열기</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenuPortal>
            </DropdownMenuRoot>
          </template>
          <!-- 서버 켜짐: 행의 오른쪽 끝 -->
          <img v-if="serverBadge(c) === 'ready'" class="srv-on" :src="iconServerOn" alt="서버 켜짐" :title="readyTitle(c)" />
        </div>
        </ContextMenuTrigger>
        <ContextMenuPortal>
          <ContextMenuContent class="menu" :aria-label="`${c.name} 메뉴`">
            <ContextMenuItem class="menu-item" :disabled="sw.blockedReason(c) !== ''" :title="sw.blockedReason(c)" @select="requestSwitch(c)">
              {{ switchLabel(c) }}<span v-if="sw.blockedReason(c) === ''" class="kbd">Ctrl Enter</span>
            </ContextMenuItem>
            <ContextMenuSeparator class="menu-sep" />
            <template v-if="c.status === 'registered'">
              <ContextMenuItem v-if="serversUp(c)" class="menu-item" :disabled="sw.locked" @select="servers.stopAll()">서버 중지</ContextMenuItem>
              <ContextMenuItem v-else class="menu-item" :disabled="sw.locked" @select="startServers(c.name)">서버 시작</ContextMenuItem>
              <ContextMenuItem class="menu-item" @select="editProfile(c.name)">편집</ContextMenuItem>
              <ContextMenuItem class="menu-item" @select="clients.toggleFavorite(c.name)">{{ isFavorite(c) ? '즐겨찾기 해제' : '즐겨찾기 추가' }}</ContextMenuItem>
              <ContextMenuSeparator class="menu-sep" />
              <ContextMenuItem class="menu-item" @select="clients.openFolder('clientNotes', c.name)">노트 폴더 열기</ContextMenuItem>
              <ContextMenuItem class="menu-item" @select="clients.openFolder('clientDb', c.name)">DB 폴더 열기</ContextMenuItem>
            </template>
            <template v-else>
              <ContextMenuItem class="menu-item" @select="clients.openFolder('clientNotes', c.name)">노트 폴더 열기</ContextMenuItem>
              <ContextMenuSeparator class="menu-sep" />
              <!-- 설정 오류 업체: 깨진 개발환경.md 를 치우고 다시 등록할 수 있게 한다 -->
              <ContextMenuItem v-if="c.status === 'invalid'" class="menu-item" :disabled="sw.locked" @select="unregisterTarget = c.name">등록 해제</ContextMenuItem>
            </template>
            <ContextMenuSeparator v-if="c.status === 'registered'" class="menu-sep" />
            <ContextMenuItem v-if="c.status === 'registered'" class="menu-item danger" :disabled="sw.locked" :title="sw.lockReason" @select="askDelete(c)">업체 삭제</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenuPortal>
        </ContextMenuRoot>
      </template>
    </div>

    <ConfirmDialog
      v-if="startTarget !== ''"
      title="다른 업체의 서버가 실행 중입니다"
      :message="`${servers.active}의 서버를 종료하고 ${startTarget}의 서버를 시작합니다.`"
      confirm-label="시작"
      cancel-label="취소"
      @confirm="confirmStart"
      @cancel="startTarget = ''"
    />
    <ConfirmDialog
      v-if="unregisterTarget !== ''"
      title="등록 해제"
      :message="`${unregisterTarget}의 개발환경 설정을 지웁니다. 노트와 DB 덤프는 그대로 남습니다.`"
      confirm-label="등록 해제"
      cancel-label="취소"
      @confirm="doUnregister"
      @cancel="unregisterTarget = ''"
    />
    <DeleteClientDialog
      v-if="deleteTarget"
      :name="deleteTarget.name"
      :folder="deleteFolder"
      :note-count="deleteTarget.notes.length"
      :busy="working"
      :error="deleteError"
      @confirm="doDelete"
      @cancel="deleteTarget = null"
    />

    <button
      class="add"
      type="button"
      :disabled="!hasDir"
      :title="hasDir ? '' : '설정에서 옵시디언 업체 폴더를 먼저 지정해 주세요.'"
      @click="clients.openDialog('create')"
    >+ 업체 추가</button>
  </aside>
</template>

<style scoped>
.side { display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden; }
.filter { padding: 8px 8px 0; flex: none; display: flex; gap: 4px; align-items: center; }
.fold {
  width: 28px; height: 28px; flex: none; display: grid; place-items: center; border-radius: var(--r); color: var(--t2);
  transition: background-color 120ms ease-out, color 120ms ease-out;
}
.fold:hover { background: var(--hover); color: var(--t1); }
.filter-in {
  flex: 1; min-width: 0; height: 32px; padding: 0 10px; border: 1px solid var(--bd2); border-radius: var(--r);
  background: transparent; font-size: 14px;
}
.filter-in::placeholder { color: var(--t3); }
.err-banner {
  margin: 8px 8px 0; padding: 8px 10px; border-radius: var(--r); background: var(--ti-err); color: var(--err);
  font-size: var(--fss); line-height: 1.5; user-select: text;
}
.list { flex: 1; overflow: auto; padding: 8px; min-height: 0; }
.sec {
  display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; color: var(--t3);
  padding: 10px 10px 6px; letter-spacing: .04em;
}
.row {
  display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 6px 0 12px; font-size: 14.5px;
  border-radius: var(--r); margin-bottom: var(--gap); cursor: pointer; position: relative;
  transition: background-color 120ms ease-out;
}
.row:hover { background: var(--hover); }
.row:active { background: var(--press); }
.nm { margin-right: auto; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.row.muted .nm { color: var(--t3); }
.row.cur { background: var(--sel); }
.row.cur .nm { font-weight: 600; }
.row.cur::before {
  content: ""; position: absolute; left: 0; top: 6px; bottom: 6px; width: 2px; border-radius: 2px; background: var(--ac);
}
.bdgs { display: flex; gap: 6px; align-items: center; flex: none; }
.bdg { font-size: 12.5px; white-space: nowrap; }
.bdg.warn { color: var(--warn); }
.bdg.act { color: var(--run); font-weight: 600; flex: none; }
.bdg.srv { display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 7px; border-radius: 999px; flex: none; background: var(--ti-neu); color: var(--t2); font-size: 12px; font-weight: 600; }
.srv-on { width: 18px; height: 18px; flex: none; margin-left: 2px; }
.bdg.srv.warn { color: var(--warn); }
.tcount {
  display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 7px; border-radius: 999px; flex: none;
  background: var(--ti-neu); color: var(--t2); font-size: 12px; font-weight: 600;
}

.rbtn {
  width: 26px; height: 26px; display: grid; place-items: center; border-radius: var(--rt); flex: none;
  color: var(--t3); opacity: 0; transition: background-color 120ms ease-out;
}
.row:hover .rbtn, .row:focus-within .rbtn, .rbtn.on, .rbtn.keep, .rbtn:focus-visible { opacity: 1; }
.rbtn:hover { background: var(--press); color: var(--t1); }
.rbtn.star.on { color: var(--t2); }

.empty {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px;
  padding: 24px 20px; text-align: center; color: var(--t2); min-height: 0;
}
.empty p { line-height: 1.6; }
.empty.small { justify-content: flex-start; color: var(--t3); padding-top: 28px; }
.add {
  height: 36px; border-top: 1px solid var(--bd); color: var(--t2); text-align: left; padding: 0 18px; flex: none;
  transition: background-color 120ms ease-out;
}
.add:hover:not(:disabled) { background: var(--hover); }
.add:active:not(:disabled) { background: var(--press); }
.add:disabled { color: var(--t3); cursor: not-allowed; }
</style>
