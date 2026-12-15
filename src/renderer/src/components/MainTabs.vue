<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from 'reka-ui'
import { ArrowRightLeft, Plus, X } from 'lucide-vue-next'
import iconClaude from '../assets/brand/tab-claude.svg'
import iconPowershell from '../assets/brand/tab-powershell.svg'
import iconCmd from '../assets/brand/tab-cmd.svg'
import {
  CLAUDE_WHERE, kindLabel, launchProblemText, placeLabel, resolveWhere, tabLabel, tabTooltip,
  type LaunchPlan, type TerminalInfo, type TerminalKind, type TerminalWhere
} from '@shared/terminal'
import { useClients } from '@/stores/clients'
import { useTerminals } from '@/stores/terminals'
import { useSwitch } from '@/stores/switch'
import { useGit } from '@/stores/git'
import { useFiles } from '@/stores/files'
import { useClaude } from '@/stores/claude'
import { useSettings } from '@/stores/settings'
import { accountTabNotes, hasOwnSystemPrompt, isAuthTerminal } from '@shared/claudeAccount'
import { CONTEXT_ON_TEXT } from '@shared/claudeContext'
import { terminalShortcut } from '@/terminalKeys'
import { branchMismatchText } from '@/branchCheck'
import NoteView from './NoteView.vue'
import StatusView from './StatusView.vue'
import GitView from './GitView.vue'
import FileView from './FileView.vue'
import TerminalPane from './TerminalPane.vue'
import ConfirmDialog from './ConfirmDialog.vue'

type TabId = 'note' | 'git' | 'file' | 'stat'

const emit = defineEmits<{ select: [tab: string]; 'open-settings': [] }>()

const clients = useClients()
const terminals = useTerminals()
const sw = useSwitch()
const git = useGit()
const files = useFiles()
const claude = useClaude()
const settings = useSettings()

/** 화면을 살려 둘 터미널: 로그인 창의 숨은 터미널은 그 창이 직접 그린다 */
const paneList = computed<TerminalInfo[]>(() => terminals.list.filter((t) => !isAuthTerminal(t)))
/** 탭 툴팁: 이름·위치·폴더·업체 정보 전달 여부에 계정 관련 줄(어느 계정인지, 이어 열기 불가, 사용량 수집 꺼짐, 셸 탭의 예전 계정)을 덧붙인다 */
function termTitle(t: TerminalInfo): string {
  // 되살린 탭은 아직 띄우지 않았으므로 계정·업체 정보 줄 대신 대기 중임을 알린다
  if (t.state === 'waiting') return [`${t.title} · ${placeLabel(t.where, t.addDir)}`, t.cwd, '이어 열기 대기: 이 탭을 열면 지난 대화를 이어 엽니다'].join('\n')
  return [tabTooltip(t), ...accountTabNotes(t, claude.accounts, claude.state.active)].join('\n')
}

/** 선택된 업체가 현재(전환을 마친) 업체인지 */
const isCurrent = computed(() => clients.selected !== '' && clients.selected === sw.active)
/** 전환할 수 없는 이유. 전환할 수 있으면 '' */
const switchBlocked = computed(() => sw.blockedReason(clients.selectedClient))
const switchBlockedShort = computed(() => {
  const c = clients.selectedClient
  if (!c || switchBlocked.value === '') return ''
  if (c.status === 'unregistered') return '미등록 업체는 전환할 수 없습니다'
  if (c.status === 'invalid') return '설정 오류가 있어 전환할 수 없습니다'
  return switchBlocked.value
})

const TABS: { id: TabId; label: string }[] = [
  { id: 'note', label: '노트' },
  { id: 'git', label: 'Git' },
  { id: 'file', label: '파일' },
  { id: 'stat', label: '현황' }
]
/** + 메뉴: "Claude Code", "PowerShell", "cmd" 세 줄 */
/** 터미널 종류별 탭 아이콘 */
const KIND_ICONS: Record<TerminalKind, string> = { claude: iconClaude, powershell: iconPowershell, cmd: iconCmd }
const MENU_ITEMS: { kind: TerminalKind; keys: string }[] = [
  { kind: 'claude', keys: 'Ctrl+Shift+T' },
  { kind: 'powershell', keys: 'Ctrl+Shift+`' },
  { kind: 'cmd', keys: '' }
]

const active = ref<TabId>('note')
const tabsEl = ref<HTMLElement | null>(null)

/** 선택된 업체의 터미널 탭(다른 업체의 터미널은 계속 돌지만 여기에는 안 보인다) */
const termTabs = computed<TerminalInfo[]>(() => terminals.forClient(clients.selected))
/** 보고 있는 터미널 탭의 id. 고정 탭을 보고 있으면 '' */
const activeTerm = computed(() => terminals.activeOf(clients.selected))
/** 지금 선택된 탭(고정 탭 id 또는 터미널 id) */
const current = computed<string>(() => (activeTerm.value !== '' ? activeTerm.value : active.value))
/** 탭 줄의 순서: 열려 있는 Claude 탭(연 순서) · 노트 · Git · 파일 · 현황 · 셸 탭. Claude 탭이 없으면 그 자리는 비운다. */
type StripItem = { key: string; fixed: { id: TabId; label: string; n: number }; term: null } | { key: string; fixed: null; term: TerminalInfo }
const strip = computed<StripItem[]>(() => {
  const term = (t: TerminalInfo): StripItem => ({ key: t.id, fixed: null, term: t })
  return [
    ...termTabs.value.filter((t) => t.kind === 'claude').map(term),
    ...TABS.map((t, i): StripItem => ({ key: t.id, fixed: { ...t, n: i + 1 }, term: null })),
    ...termTabs.value.filter((t) => t.kind !== 'claude').map(term)
  ]
})
/** 방향키로 오갈 탭 순서(보이는 순서 그대로) */
const order = computed<string[]>(() => strip.value.map((x) => x.key))

const profile = computed(() => clients.selectedClient?.profile ?? null)

// ── 새 터미널이 열릴 곳 ──
// 위치는 고르지 않는다. Claude 도 셸도 백엔드 폴더에서 열고(없으면 프론트엔드), Claude 는 다른 쪽을 --add-dir 로 붙인다.
// 메뉴를 열 때 메인에 물어 폴더가 실제로 있는지까지 확인한다. 답이 오기 전에는 프로필에 적힌 것만으로 보여 준다.
const launch = ref<LaunchPlan | null>(null)
let launchSeq = 0
async function refreshLaunch(): Promise<void> {
  const mine = ++launchSeq
  let next: LaunchPlan | null = null
  if (clients.selected !== '') {
    try {
      next = await window.api.terminalPlan(clients.selected, CLAUDE_WHERE)
    } catch (e: unknown) {
      console.error(e)
    }
  }
  if (mine !== launchSeq) return
  launch.value = next
}
function onMenuOpen(open: boolean): void {
  if (open) void refreshLaunch()
}
watch(() => [clients.selected, profile.value], () => {
  launch.value = null
  void refreshLaunch()
})

/** 실제로 열릴 쪽. 열 폴더가 없으면 null */
const openWhere = computed<TerminalWhere | null>(() => (launch.value ? launch.value.where : resolveWhere(profile.value, CLAUDE_WHERE)))
/** + 메뉴 항목의 툴팁: 어디서 열리는지(이름에는 넣지 않는다) */
function itemTitle(kind: TerminalKind): string {
  const plan = launch.value
  if (!plan || plan.where === null) return ''
  const other = kind === 'claude' ? plan.other : ''
  const lines = [placeLabel(plan.where, other), plan.cwd]
  if (other !== '') lines.push(`--add-dir ${other}`)
  // Claude 는 지금 업체의 작업 환경 글도 함께 받는다(파일 경로는 보이지 않는다). 명령어에 시스템 프롬프트 옵션이 있으면 붙지 않는다
  if (kind === 'claude' && !hasOwnSystemPrompt(settings.data?.terminal.claudeCommand ?? '')) lines.push(CONTEXT_ON_TEXT)
  return lines.join('\n')
}
/** 열 폴더가 없는 이유 */
const noFolderText = computed(() => (launch.value && launch.value.where === null ? launchProblemText(launch.value) : ''))
/** 폴더를 고칠 수 있는 업체 등록 창을 연다 */
function openProfileDialog(): void {
  const c = clients.selectedClient
  if (!c) return
  terminals.noFolder = null
  clients.openDialog(c.status === 'unregistered' ? 'register' : 'edit', c.name)
}

function select(tab: TabId): void {
  active.value = tab
  terminals.deactivate(clients.selected)
  emit('select', tab)
}

function selectTerm(id: string): void {
  terminals.activate(clients.selected, id)
  emit('select', id)
}

/** 탭을 마우스로 누르면(이미 보고 있던 탭이어도) 바로 입력할 수 있게 터미널로 포커스를 옮긴다 */
function onTermClick(id: string): void {
  selectTerm(id)
  void nextTick(() => document.querySelector<HTMLElement>(`#pane-${id} .xterm-helper-textarea`)?.focus())
}

function selectAny(id: string): void {
  const fixed = TABS.find((t) => t.id === id)
  if (fixed) select(fixed.id)
  else selectTerm(id)
}

function onTabKey(e: KeyboardEvent, id: string): void {
  if (e.target !== e.currentTarget) return
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    selectAny(id)
    return
  }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  const ids = order.value
  const idx = ids.indexOf(id)
  const next = ids[(idx + (e.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length]
  selectAny(next)
  void nextTick(() => tabsEl.value?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus())
}

/** 저장소가 이 업체의 브랜치가 아닐 때의 경고(업체를 등록만 하고 전환하지 않은 경우). 터미널을 열기 전에 묻는다. */
const branchWarn = ref<{ client: string; kind: TerminalKind; text: string } | null>(null)

/** 등록된 브랜치와 실제 브랜치가 다른 저장소를 찾아 문구로 돌려준다. 다르지 않거나 확인할 수 없으면 빈 문자열 */
function branchMismatch(): Promise<string> {
  return branchMismatchText(profile.value)
}

async function openTerminal(kind: TerminalKind, force = false): Promise<void> {
  if (clients.selected === '') return
  // Claude Code 가 없으면 동작하지 않는 탭을 열지 않고 설치 창을 띄운다
  if (kind === 'claude' && claude.missing) {
    claude.openInstall()
    return
  }
  const client = clients.selected
  if (!force) {
    const text = await branchMismatch()
    if (text !== '' && client === clients.selected) {
      branchWarn.value = { client, kind, text }
      return
    }
  }
  branchWarn.value = null
  const info = await terminals.open(client, kind)
  if (info) emit('select', info.id)
}

function switchFromWarn(): void {
  branchWarn.value = null
  sw.request('switch', clients.selected)
}

// Claude 탭은 진행 중인 작업이 끊기므로 닫기 전에 확인한다. 그 외에는 바로 프로세스 트리를 종료한다.
const confirmClose = ref<TerminalInfo | null>(null)
function requestClose(t: TerminalInfo): void {
  if (t.kind === 'claude' && t.state === 'running') confirmClose.value = t
  else void terminals.close(t.id)
}
function doClose(): void {
  const t = confirmClose.value
  confirmClose.value = null
  if (t) void terminals.close(t.id)
}

function onMiddle(e: MouseEvent, t: TerminalInfo): void {
  if (e.button !== 1) return
  e.preventDefault()
  requestClose(t)
}

function onGlobalKey(e: KeyboardEvent): void {
  // 터미널에 포커스가 있어도 동작하는 단축키. Ctrl+W 는 터미널 탭이 아닐 때도 삼켜서 창이 닫히지 않게 한다.
  const shortcut = terminalShortcut(e)
  if (shortcut !== null) {
    e.preventDefault()
    if (e.repeat || clients.dialog || confirmClose.value || clients.selected === '') return
    if (shortcut === 'newClaude') void openTerminal('claude')
    else if (shortcut === 'newPowerShell') void openTerminal('powershell')
    else {
      const t = termTabs.value.find((x) => x.id === activeTerm.value)
      if (t) requestClose(t)
    }
    return
  }
  if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return
  const n = Number(e.key)
  if (!Number.isInteger(n) || n < 1 || n > TABS.length) return
  e.preventDefault()
  select(TABS[n - 1].id)
}

// 전환이 끝나면 대상 업체의 노트 탭을 연다
watch(() => sw.doneTick, () => select('note'))
watch(() => sw.statusTick, () => select('stat'))

onMounted(() => window.addEventListener('keydown', onGlobalKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKey))
</script>

<template>
  <section class="main-tabs">
    <div ref="tabsEl" class="tabs" role="tablist" aria-label="업체 화면">
      <template v-for="x in strip" :key="x.key">
        <button
          v-if="x.fixed"
          :id="`tab-${x.fixed.id}`"
          :data-tab="x.fixed.id"
          class="tab"
          :class="{ on: current === x.fixed.id }"
          type="button"
          role="tab"
          :aria-selected="current === x.fixed.id"
          :aria-controls="`pane-${x.fixed.id}`"
          :tabindex="current === x.fixed.id ? 0 : -1"
          :title="`${x.fixed.label} (Ctrl ${x.fixed.n})`"
          @click="select(x.fixed.id)"
          @keydown="onTabKey($event, x.fixed.id)"
        >
          {{ x.fixed.label }}<span v-if="x.fixed.id === 'git' && git.unpushedTotal > 0" class="cnt" :title="`푸시 안 된 커밋 ${git.unpushedTotal}개`">{{ git.unpushedTotal }}</span>
          <span v-else-if="x.fixed.id === 'file' && files.dirtyHere > 0" class="dirty" :title="`저장 안 한 파일 ${files.dirtyHere}개`" :aria-label="`저장 안 한 파일 ${files.dirtyHere}개`"></span>
        </button>

        <div
          v-else
          :id="`tab-${x.term.id}`"
          :data-tab="x.term.id"
          class="tab term"
          :class="{ on: current === x.term.id, ended: x.term.state !== 'running' }"
          role="tab"
          :aria-selected="current === x.term.id"
          :aria-controls="`pane-${x.term.id}`"
          :tabindex="current === x.term.id ? 0 : -1"
          :title="termTitle(x.term)"
          @click="onTermClick(x.term.id)"
          @mousedown="onMiddle($event, x.term)"
          @keydown="onTabKey($event, x.term.id)"
        >
          <img class="ticon" :src="KIND_ICONS[x.term.kind]" alt="" aria-hidden="true" />
          <span class="tname">{{ tabLabel(x.term) }}</span>
          <span v-if="x.term.state === 'exited'" class="tend">종료됨</span>
          <span v-else-if="x.term.state === 'waiting'" class="tend">대기</span>
          <button
            class="tx"
            type="button"
            tabindex="-1"
            :aria-label="`${x.term.title} 닫기`"
            title="닫기 (Ctrl+W)"
            @click.stop="requestClose(x.term)"
          >
            <X :size="13" aria-hidden="true" />
          </button>
        </div>
      </template>

      <DropdownMenuRoot @update:open="onMenuOpen">
        <DropdownMenuTrigger class="tadd" aria-label="새 터미널" title="새 터미널" :disabled="clients.selected === ''">
          <Plus :size="15" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent class="menu term-menu" align="start" :side-offset="4" @close-auto-focus.prevent>
            <DropdownMenuItem
              v-for="n in MENU_ITEMS"
              :key="n.kind"
              class="menu-item"
              :disabled="openWhere === null"
              :title="itemTitle(n.kind)"
              @select="openTerminal(n.kind)"
            >
              <img class="ticon" :src="KIND_ICONS[n.kind]" alt="" aria-hidden="true" />{{ kindLabel(n.kind) }}<span v-if="n.keys" class="kbd">{{ n.keys }}</span>
            </DropdownMenuItem>
            <template v-if="openWhere === null">
              <DropdownMenuSeparator class="menu-sep" />
              <p class="menu-hint">{{ noFolderText || '등록된 폴더가 없어 터미널을 열 수 없습니다.' }}</p>
              <DropdownMenuItem class="menu-item" @select="openProfileDialog">업체 등록 창 열기</DropdownMenuItem>
            </template>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>

      <span class="spacer"></span>
      <span v-if="isCurrent" class="cur-chip" title="코드와 DB 가 이 업체로 맞춰져 있습니다">현재 업체</span>
      <template v-else-if="clients.selectedClient">
        <span v-if="switchBlockedShort" class="sw-why">{{ switchBlockedShort }}</span>
        <button
          class="btn pri sw-btn"
          type="button"
          :disabled="switchBlocked !== ''"
          :title="switchBlocked !== '' ? switchBlocked : '브랜치, DB, 서버를 이 업체로 바꿉니다 (Ctrl Enter)'"
          @click="sw.request('switch', clients.selected)"
        >
          <ArrowRightLeft :size="14" aria-hidden="true" />이 업체로 전환
        </button>
      </template>
    </div>

    <div v-if="branchWarn && branchWarn.client === clients.selected" class="band warn" role="alert">
      <span>{{ branchWarn.text }}. 전환해야 브랜치가 바뀝니다.</span>
      <button class="btn pri" type="button" :disabled="switchBlocked !== ''" :title="switchBlocked" @click="switchFromWarn">이 업체로 전환</button>
      <button class="btn" type="button" @click="openTerminal(branchWarn.kind, true)">그대로 열기</button>
      <button class="btn" type="button" @click="branchWarn = null">닫기</button>
    </div>
    <div v-else-if="terminals.error" class="band err" role="alert">
      <span>{{ terminals.error }}</span>
      <button class="btn" type="button" @click="terminals.clearError()">닫기</button>
    </div>
    <div v-else-if="terminals.noFolder && terminals.noFolder.client === clients.selected" class="band err" role="alert">
      <span>{{ terminals.noFolder.message }}</span>
      <button class="btn pri" type="button" @click="openProfileDialog">업체 등록 창 열기</button>
      <button class="btn" type="button" @click="terminals.noFolder = null">닫기</button>
    </div>
    <div v-else-if="clients.selectedClient?.status === 'unregistered'" class="band" role="status">
      <span>이 업체는 아직 등록되지 않았습니다.</span>
      <button class="btn pri" type="button" @click="clients.openDialog('register', clients.selectedClient.name)">등록</button>
    </div>
    <div v-else-if="clients.selectedClient?.status === 'invalid'" class="band err" role="alert">
      <span>{{ clients.selectedClient.error }}</span>
    </div>

    <div class="panes">
      <div v-show="current === 'note'" id="pane-note" class="pane" role="tabpanel" aria-labelledby="tab-note">
        <NoteView @open-settings="emit('open-settings')" />
      </div>

      <div v-show="current === 'stat'" id="pane-stat" class="pane" role="tabpanel" aria-labelledby="tab-stat">
        <StatusView :visible="current === 'stat'" />
      </div>

      <div v-show="current === 'git'" id="pane-git" class="pane git" role="tabpanel" aria-labelledby="tab-git">
        <GitView :visible="current === 'git'" @open-settings="emit('open-settings')" />
      </div>

      <div v-show="current === 'file'" id="pane-file" class="pane file" role="tabpanel" aria-labelledby="tab-file">
        <FileView :visible="current === 'file'" />
      </div>

      <!-- 모든 업체의 터미널 화면을 살려 두고 보고 있는 것만 보여 준다(탭이나 업체를 바꿔도 내용이 유지된다) -->
      <div
        v-for="t in paneList"
        v-show="current === t.id"
        :id="`pane-${t.id}`"
        :key="t.id"
        class="pane term"
        role="tabpanel"
        :aria-labelledby="`tab-${t.id}`"
      >
        <TerminalPane :info="t" :visible="current === t.id" />
      </div>
    </div>

    <ConfirmDialog
      v-if="confirmClose"
      title="Claude Code 종료"
      message="Claude Code 를 종료합니다. 진행 중인 작업이 멈춥니다."
      confirm-label="종료"
      cancel-label="취소"
      @confirm="doClose"
      @cancel="confirmClose = null"
    />
  </section>
</template>

<style scoped>
.main-tabs { display: grid; grid-template-rows: var(--tabh) auto 1fr; min-height: 0; min-width: 0; }
.tabs {
  display: flex; gap: 20px; padding: 0 var(--pad); border-bottom: 1px solid var(--bd); align-items: stretch;
  min-width: 0; overflow-x: auto; overflow-y: hidden; scrollbar-width: none;
}
.tabs::-webkit-scrollbar { display: none; }
.tab {
  display: flex; align-items: center; gap: 6px; color: var(--t2); font-weight: 500; flex: none; white-space: nowrap;
  border-bottom: 2px solid transparent; border-top: 2px solid transparent;
  transition: color 120ms ease-out;
}
.tab:hover { color: var(--t1); }
.tab.on { color: var(--t1); border-bottom-color: var(--t1); }
.cnt {
  font-size: 11px; font-weight: 600; background: var(--ti-info); color: var(--info);
  border-radius: 999px; padding: 0 6px; line-height: 17px;
}
.dirty { width: 7px; height: 7px; border-radius: 50%; background: var(--t1); }
.tab.term { cursor: pointer; gap: 6px; }
.ticon { width: 15px; height: 15px; flex: none; }
.tab.term.ended .ticon { opacity: .5; }
.tab.term:focus-visible { outline-offset: -2px; }
.tend { font-size: 11px; color: var(--t3); margin-left: 2px; }
.tab.term.ended .tname { color: var(--t3); }
.tx {
  width: 18px; height: 18px; display: grid; place-items: center; border-radius: var(--rt); color: var(--t3);
  transition: background-color 120ms ease-out;
}
.tx:hover { background: var(--press); color: var(--t1); }
.tadd {
  width: 24px; height: 24px; align-self: center; display: grid; place-items: center; border-radius: var(--r); flex: none;
  color: var(--t2); margin-left: -8px; transition: background-color 120ms ease-out, color 120ms ease-out;
}
.tadd:hover, .tadd[data-state=open] { background: var(--hover); color: var(--t1); }
.tadd:disabled { color: var(--t3); cursor: not-allowed; }
.tabs .spacer { min-width: 4px; }
.sw-btn { align-self: center; height: 28px; padding: 0 12px; display: inline-flex; align-items: center; gap: 6px; flex: none; }
.sw-btn:disabled { background: transparent; border-color: var(--bd2); }
.sw-why { align-self: center; font-size: var(--fss); color: var(--t3); white-space: nowrap; flex: none; margin-right: -8px; }
.cur-chip {
  align-self: center; display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: var(--rt); flex: none;
  background: var(--ti-run); color: var(--run); font-size: var(--fss); font-weight: 500;
}
.band {
  display: flex; align-items: center; gap: 12px; padding: 8px var(--pad); background: var(--ti-warn); color: var(--warn);
  font-size: var(--fss); border-bottom: 1px solid var(--bd); grid-row: 2;
}
.band .btn { height: 26px; padding: 0 12px; }
.band.warn { background: var(--ti-warn, var(--ti-neu)); color: var(--warn); user-select: text; }
.band.err { background: var(--ti-err); color: var(--err); user-select: text; }
/* 안내 띠가 없을 때도 항상 마지막(1fr) 줄을 차지해야 높이가 정해진다 */
.panes { grid-row: 3; min-height: 0; overflow: hidden; }
.pane { height: 100%; overflow: auto; padding: 24px var(--pad); min-height: 0; }
.pane.term, .pane.git, .pane.file { padding: 0; overflow: hidden; }
</style>
