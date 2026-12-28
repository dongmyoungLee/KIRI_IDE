<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { useSettings } from '@/stores/settings'
import { useClients } from '@/stores/clients'
import { useServers } from '@/stores/servers'
import { useBuilds } from '@/stores/builds'
import { useTerminals } from '@/stores/terminals'
import { useSwitch } from '@/stores/switch'
import { STEP_IDS, modeTitle, stepLabel } from '@shared/switch'
import TopBar from '@/components/TopBar.vue'
import ClientSidebar from '@/components/ClientSidebar.vue'
import MainTabs from '@/components/MainTabs.vue'
import BottomPanel from '@/components/BottomPanel.vue'
import Splitter from '@/components/Splitter.vue'
import SettingsView from '@/components/SettingsView.vue'
import ClientDialog from '@/components/ClientDialog.vue'
import ClientPalette from '@/components/ClientPalette.vue'
import WelcomeView from '@/components/WelcomeView.vue'
import SwitchBand from '@/components/SwitchBand.vue'
import SwitchPanel from '@/components/SwitchPanel.vue'
import SwitchDialog from '@/components/SwitchDialog.vue'
import TodoPanel from '@/components/TodoPanel.vue'
import TodoRunDialog from '@/components/TodoRunDialog.vue'
import { useTodos } from '@/stores/todos'
import { useClaude } from '@/stores/claude'
import { useDumps } from '@/stores/dumps'
import ClaudeLoginDialog from '@/components/ClaudeLoginDialog.vue'
import ClaudeInstallDialog from '@/components/ClaudeInstallDialog.vue'
import StatusLine from '@/components/StatusLine.vue'
import ClaudeSwitchDialog from '@/components/ClaudeSwitchDialog.vue'
import { logRevealCount } from '@/logPanel'
import { PanelLeftOpen } from 'lucide-vue-next'

const SIDEBAR_RANGE = { min: 200, max: 420 }
const BOTTOM_RANGE = { min: 120, max: 560 }

const settings = useSettings()
const clients = useClients()
const servers = useServers()
const builds = useBuilds()
const terminals = useTerminals()
const sw = useSwitch()
const todos = useTodos()
const claude = useClaude()
const dumps = useDumps()

// 드래그 중에는 화면 상태만 바꾸고, 드래그가 끝났을 때 한 번만 저장한다.
const sidebarWidth = ref(264)
const bottomHeight = ref(240)
/** 업체 목록 접기: 껐다 켜도 기억한다 */
const sidebarOpen = computed(() => !(settings.data?.layout.sidebarCollapsed ?? false))
function toggleSidebar(): void {
  void settings.update({ layout: { sidebarCollapsed: sidebarOpen.value } })
}
const showSettings = ref(false)
const paletteOpen = ref(false)
/** 업체 목록을 읽은 뒤에도 선택된 업체가 없으면 시작 화면을 보여 준다 */
const showWelcome = computed(() => clients.loaded && clients.selectedClient === null)
/** 시작 화면의 "새 업체 등록": 업체 폴더가 아직 없으면 먼저 설정으로 보낸다 */
function welcomeRegister(): void {
  if (clients.clientsDir) clients.openDialog('create')
  else showSettings.value = true
}
/** 전환의 단계 목록 패널은 가운데 영역을 차지한다 */
const showSwitchPanel = computed(() => sw.progress !== null && sw.panelOpen)
const bottomCollapsed = computed(() => settings.data?.layout.bottomCollapsed ?? false)

let layoutLoaded = false
watch(
  () => settings.data,
  (d) => {
    if (!d || layoutLoaded) return
    layoutLoaded = true
    sidebarWidth.value = clamp(d.layout.sidebarWidth, SIDEBAR_RANGE)
    bottomHeight.value = clamp(d.layout.bottomHeight, BOTTOM_RANGE)
  },
  { immediate: true }
)

function clamp(v: number, r: { min: number; max: number }): number {
  return Math.min(r.max, Math.max(r.min, v))
}

let startValue = 0
function sidebarStart(): void { startValue = sidebarWidth.value }
function sidebarDrag(delta: number): void { sidebarWidth.value = clamp(startValue + delta, SIDEBAR_RANGE) }
function sidebarEnd(): void { void settings.update({ layout: { sidebarWidth: sidebarWidth.value } }) }

function bottomStart(): void { startValue = bottomHeight.value }
function bottomDrag(delta: number): void { bottomHeight.value = clamp(startValue - delta, BOTTOM_RANGE) }
function bottomEnd(): void { void settings.update({ layout: { bottomHeight: bottomHeight.value } }) }

const bodyStyle = computed(() => ({
  gridTemplateColumns: sidebarOpen.value ? `${sidebarWidth.value}px 4px 1fr` : '40px 1fr'
}))
const mainStyle = computed(() => ({
  gridTemplateRows: bottomCollapsed.value ? '1fr var(--bth)' : `1fr 4px ${bottomHeight.value}px`
}))

function onKey(e: KeyboardEvent): void {
  // Ctrl+Shift+R: 활성 업체 서버 재시작(화면 새로 고침 대신)
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === 'KeyR') {
    e.preventDefault()
    if (!e.repeat && servers.active !== '') void servers.restartActive()
    return
  }
  if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return
  if (e.code === 'KeyB') {
    e.preventDefault()
    if (!e.repeat) toggleSidebar()
  } else if (e.code === 'KeyK') {
    e.preventDefault()
    openPalette()
  } else if (e.code === 'Backquote') {
    e.preventDefault()
    toggleBottom()
  } else if (e.code === 'KeyJ') {
    // Ctrl+J: 할 일 서랍. 터미널에 포커스가 있을 때는 터미널이 먼저 가져간다(Claude Code 의 줄바꿈 키).
    e.preventDefault()
    if (!e.repeat && !document.querySelector('.dlg')) todos.open = !todos.open
  } else if (e.code === 'Enter' || e.code === 'NumpadEnter') {
    // Ctrl+Enter: 선택된 업체로 전환(확인 창을 거친다). 다른 창이 떠 있으면 그 창의 입력을 방해하지 않는다.
    if (clients.dialog || sw.dialog || paletteOpen.value || document.querySelector('.dlg')) return
    e.preventDefault()
    if (!e.repeat && clients.selected !== '') sw.request('switch', clients.selected)
  }
}

/** 지난 실행에서 전환이 도중에 끊겼으면 어디서 멈췄는지 알려 준다 */
const interruptedText = computed(() => {
  const it = sw.status.interrupted
  if (!it) return ''
  // 예전 기록에는 하나로 뭉친 "서버 시작" 단계(start)가 남아 있을 수 있다: 서버 단계 자리로 읽는다
  const found = STEP_IDS.indexOf(it.step)
  const idx = (found < 0 ? STEP_IDS.indexOf('startBackend') : found) + 1
  const what = it.mode === 'switch' ? `지난 ${it.to} 세팅이` : `지난 ${it.to} ${modeTitle(it.mode)}이(가)`
  const where = it.mode === 'switch' ? `${idx}/${STEP_IDS.length} ${stepLabel(it.step)}` : stepLabel(it.step)
  return `${what} ${where}에서 중단됐습니다. 브랜치와 DB 상태를 확인해 주세요.`
})

// 다른 창(업체 등록 등)이 떠 있을 때는 겹쳐 열지 않는다
function openPalette(): void {
  if (!clients.dialog && !sw.dialog) paletteOpen.value = true
}

// 업체를 고르면 설정 화면 대신 그 업체의 화면을 보여 준다
watch(() => clients.selected, () => { showSettings.value = false })
// 전환이 끝나면 설정 화면을 닫고 대상 업체의 화면을 보여 준다
watch(() => sw.doneTick, () => { showSettings.value = false })

// 현황 카드의 "로그 확인": 하단 패널이 접혀 있으면 펼친다
watch(logRevealCount, () => {
  if (bottomCollapsed.value) toggleBottom()
})

function toggleBottom(): void {
  void settings.update({ layout: { bottomCollapsed: !bottomCollapsed.value } })
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  void settings.init()
  void clients.init()
  void servers.init()
  void builds.init()
  void terminals.init()
  void sw.init()
  void todos.init()
  void claude.init()
  void dumps.init()
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
watchEffect(() => { document.documentElement.dataset.theme = settings.resolvedTheme })
</script>

<template>
  <div class="app">
    <TopBar :settings-open="showSettings" @open-settings="showSettings = true" @open-palette="openPalette" />
    <div class="notices">
      <SwitchBand />
      <div v-if="interruptedText" class="notice" role="alert">
        <span>{{ interruptedText }}</span>
        <button class="btn" type="button" @click="sw.dismissInterrupted()">닫기</button>
      </div>
      <div v-if="sw.error && !sw.panelOpen" class="notice err" role="alert">
        <span>{{ sw.error }}</span>
        <button class="btn" type="button" @click="sw.clearError()">닫기</button>
      </div>
      <!-- 설정 화면에서는 Claude 계정 구역이 같은 문구를 보여 준다 -->
      <div v-if="claude.error && !showSettings" class="notice err" role="alert">
        <span>{{ claude.error }}</span>
        <button class="btn" type="button" @click="claude.clearError()">닫기</button>
      </div>
    </div>
    <div class="body" :style="bodyStyle">
      <template v-if="sidebarOpen">
        <ClientSidebar @open-settings="showSettings = true" @collapse="toggleSidebar" />
        <Splitter direction="vertical" label="업체 목록 너비 조절" @start="sidebarStart" @drag="sidebarDrag" @end="sidebarEnd" />
      </template>
      <div v-else class="rail">
        <button class="rail-btn" type="button" aria-label="업체 목록 펼치기" title="업체 목록 펼치기 (Ctrl+B)" :aria-expanded="false" @click="toggleSidebar">
          <PanelLeftOpen :size="16" aria-hidden="true" />
        </button>
        <span class="rail-cur" :title="sw.active ? `현재 업체: ${sw.active}` : ''">{{ sw.active }}</span>
      </div>
      <div class="main" :style="mainStyle">
        <div class="work">
          <SwitchPanel v-if="showSwitchPanel" />
          <SettingsView v-else-if="showSettings" @close="showSettings = false" />
          <WelcomeView
            v-else-if="showWelcome"
            :has-clients="clients.list.length > 0"
            @palette="openPalette"
            @register="welcomeRegister"
          />
          <MainTabs v-show="!showSwitchPanel && !showSettings && !showWelcome" @select="showSettings = false" @open-settings="showSettings = true" />
        </div>
        <Splitter v-if="!bottomCollapsed" direction="horizontal" label="하단 패널 높이 조절" @start="bottomStart" @drag="bottomDrag" @end="bottomEnd" />
        <BottomPanel :collapsed="bottomCollapsed" @toggle="toggleBottom" />
      </div>
      <!-- 할 일 서랍: 진행 띠 아래 영역의 오른쪽을 덮는다(띠와 겹치지 않는다) -->
      <TodoPanel v-if="todos.open" @close="todos.open = false" />
    </div>
    <StatusLine @manage="showSettings = true" />
    <TodoRunDialog
      v-if="todos.runDialog"
      :ids="todos.runDialog.ids"
      @close="todos.closeRunDialog()"
    />
    <ClaudeSwitchDialog v-if="claude.switchDialog" :key="claude.switchDialog.target" :preview="claude.switchDialog" />
    <ClaudeInstallDialog v-if="claude.installOpen" />
    <ClaudeLoginDialog v-if="claude.login" :id="claude.login.id" :key="claude.login.id" :email="claude.login.email" />
    <ClientPalette v-if="paletteOpen" @close="paletteOpen = false" />
    <SwitchDialog
      v-if="sw.dialog"
      :key="`${sw.dialog.mode}:${sw.dialog.target}`"
      :mode="sw.dialog.mode"
      :target="sw.dialog.target"
      @close="sw.closeDialog()"
    />
    <ClientDialog
      v-if="clients.dialog"
      :key="`${clients.dialog.mode}:${clients.dialog.name}`"
      :mode="clients.dialog.mode"
      :name="clients.dialog.name"
      @close="clients.closeDialog()"
    />
  </div>
</template>

<style scoped>
.app { height: 100%; display: grid; grid-template-rows: var(--top) auto 1fr auto; min-height: 0; }
.notices { min-width: 0; }
.notice {
  display: flex; align-items: center; gap: 12px; padding: 8px 20px; background: var(--ti-warn); color: var(--warn);
  font-size: var(--fss); border-bottom: 1px solid var(--bd); user-select: text;
}
.notice.err { background: var(--ti-err); color: var(--err); }
.notice .btn { height: 26px; padding: 0 12px; margin-left: auto; flex: none; }
.body { display: grid; min-height: 0; position: relative; }
.rail {
  display: flex; flex-direction: column; align-items: center; gap: 10px; padding-top: 8px;
  border-right: 1px solid var(--bd); min-height: 0; overflow: hidden;
}
.rail-btn {
  width: 28px; height: 28px; display: grid; place-items: center; border-radius: var(--r); color: var(--t2);
  transition: background-color 120ms ease-out, color 120ms ease-out;
}
.rail-btn:hover { background: var(--hover); color: var(--t1); }
.rail-cur {
  writing-mode: vertical-rl; text-orientation: upright; font-size: 12.5px; font-weight: 600; color: var(--run);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-height: 60%;
}
.main { display: grid; background: var(--panel); min-height: 0; min-width: 0; }
.work { min-height: 0; min-width: 0; display: grid; }
</style>
