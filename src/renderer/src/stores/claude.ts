import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { errorText } from '@shared/errorText'
import {
  pillText,
  type ClaudeAccountView, type ClaudeState, type ClaudeSwitchMode, type ClaudeSwitchPreview
} from '@shared/claudeAccount'
import { EMPTY_INSTALL, afterInstallStep } from '@shared/claudeInstall'

/** 남은 시간·"n분 전" 문구를 다시 그리는 간격 */
const TICK_MS = 30000
/** "방금 확인했습니다" 같은 안내를 보여 두는 시간 */
const HINT_MS = 5000

/** Claude 계정. 목록·로그인 상태·사용량은 메인이 갖고 있고 화면은 따라간다. */
export const useClaude = defineStore('claude', () => {
  const state = ref<ClaudeState>({ accounts: [], active: 'default', envOverrides: [], collectUsage: true, usageNote: '', install: { ...EMPTY_INSTALL } })
  const loaded = ref(false)
  const error = ref('')
  /** 계정을 추가한 뒤 알릴 것(대화 기록을 공유하지 못함 등) */
  const notes = ref<string[]>([])
  /** 지금 시각(문구 계산용). 30초마다 갱신한다 */
  const now = ref(Date.now())
  /** 로그인 창을 띄울 계정과 미리 채울 이메일 */
  const login = ref<{ id: string; email: string } | null>(null)
  /** 계정 전환 확인 창 */
  const switchDialog = ref<ClaudeSwitchPreview | null>(null)
  const switching = ref(false)
  /** 사용량 새로 고침을 실행하지 않았을 때의 안내("방금 확인했습니다" 등). 잠시 뒤 사라진다 */
  const usageHint = ref<{ id: string; text: string } | null>(null)
  let hintTimer: ReturnType<typeof setTimeout> | null = null
  /** 설정 화면의 Claude 계정 구역으로 가 달라는 신호 */
  const focusTick = ref(0)

  /**
   * 화면에 보일 계정. 기본 계정(이 PC 의 Claude Code 에 원래 있는 로그인)은 로그인돼 있을 때만 보여 준다.
   * 아무것도 연결하지 않은 상태에서 빈 "기본" 카드가 남지 않게 하기 위해서다.
   */
  const accounts = computed<ClaudeAccountView[]>(() => state.value.accounts.filter((a) => a.kind !== 'default' || a.auth?.state === 'in'))
  const active = computed<ClaudeAccountView | null>(() => state.value.accounts.find((a) => a.id === state.value.active) ?? state.value.accounts[0] ?? null)
  /** 현재 계정이 화면에 안 보이는 기본 계정인지(= 쓸 수 있는 계정이 아직 없음) */
  const activeHidden = computed(() => active.value !== null && !accounts.value.some((a) => a.id === active.value?.id))
  /** Claude Code 가 없다고 확인됐는지(아직 확인 전이면 false) */
  const missing = computed(() => loaded.value && state.value.install.checkedAt !== null && !state.value.install.installed)
  /** 상단 알약: "기본 · 5h 42% · 주 18%" */
  const pill = computed(() => {
    if (missing.value) return 'Claude Code 없음'
    return activeHidden.value ? '계정 없음' : active.value ? pillText(active.value.name, active.value.usage, now.value) : ''
  })
  /** Claude Code 설치 창을 띄울지 */
  const installOpen = ref(false)

  let started = false

  function apply(next: ClaudeState): void {
    // 새 값이 왔으면 "n분 전" 문구도 지금 시각으로 다시 계산한다
    now.value = Date.now()
    state.value = next
    loaded.value = true
  }

  async function init(): Promise<void> {
    if (started) return
    started = true
    try {
      window.api.onClaudeChanged(apply)
      apply(await window.api.claudeState())
      setInterval(() => { now.value = Date.now() }, TICK_MS)
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  /** 메인에 요청하고 돌아온 상태를 반영한다. 실패하면 문구를 남기고 false */
  async function call(fn: () => Promise<ClaudeState>): Promise<boolean> {
    try {
      apply(await fn())
      now.value = Date.now()
      error.value = ''
      return true
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
      return false
    }
  }

  async function add(name: string): Promise<string | null> {
    try {
      const r = await window.api.claudeAddAccount(name)
      apply(r.state)
      notes.value = r.notes
      error.value = ''
      return r.id
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
      return null
    }
  }

  function rename(id: string, name: string): Promise<boolean> {
    return call(() => window.api.claudeRenameAccount(id, name))
  }

  function remove(id: string): Promise<boolean> {
    return call(() => window.api.claudeRemoveAccount(id))
  }

  /** 로그인 상태를 다시 읽는다(id 가 null 이면 모든 계정) */
  function refresh(id: string | null): Promise<boolean> {
    return call(() => window.api.claudeRefresh(id))
  }

  function logout(id: string): Promise<boolean> {
    return call(() => window.api.claudeLogout(id))
  }

  /**
   * 그 계정의 사용량을 지금 확인한다(메인이 Claude Code 를 화면 없이 한 번 실행한다). 진행 상황은 상태(probing)로 따라온다.
   * 최소 간격 안이면 실행하지 않고 안내만 잠깐 보인다. 실패 사유는 계정의 usageError 에 남는다.
   */
  async function probe(id: string): Promise<void> {
    try {
      const r = await window.api.claudeProbeUsage(id)
      apply(r.state)
      now.value = Date.now()
      if (hintTimer) clearTimeout(hintTimer)
      usageHint.value = r.note === '' ? null : { id, text: r.note }
      if (r.note !== '') hintTimer = setTimeout(() => { usageHint.value = null }, HINT_MS)
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  async function openFolder(id: string): Promise<void> {
    try {
      await window.api.claudeOpenFolder(id)
      error.value = ''
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  function nextAccountName(): string {
    const used = new Set(accounts.value.map((x) => x.name))
    for (let n = accounts.value.length + 1; ; n++) {
      const name = `계정 ${n}`
      if (!used.has(name)) return name
    }
  }

  /** 계정 추가: 이름을 묻지 않고 계정을 만든 뒤 바로 로그인 창을 띄운다(이름은 나중에 바꿀 수 있다). 만들었으면 true */
  async function addAndLogin(): Promise<boolean> {
    const id = await add(nextAccountName())
    if (id === null) return false
    openLogin(id)
    return true
  }

  function openInstall(): void {
    installOpen.value = true
  }

  function closeInstall(): void {
    installOpen.value = false
  }

  /** Claude Code 설치 여부를 다시 확인한다 */
  function checkInstall(): Promise<boolean> {
    return call(() => window.api.claudeCheckInstall())
  }

  /**
   * 설치를 마친 뒤 바로 로그인으로 이어 간다: 로그인 상태를 읽고,
   * 계정이 없으면 계정 추가와 같은 흐름을, 현재 계정이 로그인돼 있지 않으면 그 계정의 로그인 창을 띄운다.
   */
  async function continueAfterInstall(): Promise<void> {
    await refresh(null)
    const step = afterInstallStep({ visible: accounts.value, active: state.value.active })
    if (step.kind === 'add') await addAndLogin()
    else if (step.kind === 'login') openLogin(step.id, accounts.value.find((a) => a.id === step.id)?.auth?.email ?? '')
  }

  function openLogin(id: string, email = ''): void {
    switchDialog.value = null
    login.value = { id, email }
  }

  function closeLogin(): void {
    login.value = null
  }

  /**
   * 계정 전환을 요청한다. 다시 열 Claude 탭이 있거나 대상 계정이 로그인돼 있지 않으면 확인 창을 띄우고, 아니면 바로 바꾼다.
   * 전환할 수 없으면(할 일 실행 중 등) 사유를 남긴다.
   */
  async function requestSwitch(id: string): Promise<void> {
    if (switching.value || id === state.value.active) return
    try {
      const pv = await window.api.claudeSwitchPreview(id)
      if (!pv.allowed) {
        error.value = pv.reason
        return
      }
      error.value = ''
      if (pv.tabs > 0 || pv.loggedIn === false) switchDialog.value = pv
      else await doSwitch(id, 'keep')
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  async function doSwitch(id: string, mode: ClaudeSwitchMode): Promise<void> {
    if (switching.value) return
    switching.value = true
    try {
      const r = await window.api.claudeSwitch(id, mode)
      apply(r.state)
      switchDialog.value = null
      error.value = r.failed.length > 0 ? `다시 열지 못한 Claude 탭이 있습니다. ${r.failed.join(' / ')}` : ''
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
      switchDialog.value = null
    } finally {
      switching.value = false
    }
  }

  function closeSwitchDialog(): void {
    if (!switching.value) switchDialog.value = null
  }

  /** 설정 화면의 Claude 계정 구역을 보여 달라고 알린다 */
  function focusSettings(): void {
    focusTick.value++
  }

  function clearError(): void {
    error.value = ''
  }

  return {
    state, loaded, error, notes, now, login, switchDialog, switching, focusTick, usageHint, accounts, active, activeHidden, pill, missing, installOpen,
    init, add, addAndLogin, rename, remove, refresh, probe, logout, openFolder, openLogin, closeLogin, requestSwitch, doSwitch, closeSwitchDialog, focusSettings, clearError,
    openInstall, closeInstall, checkInstall, continueAfterInstall
  }
})
