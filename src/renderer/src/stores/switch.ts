import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { ClientSummary } from '@shared/client'
import {
  isCancellable,
  type SwitchMode, type SwitchOptions, type SwitchProgress, type SwitchStatus
} from '@shared/switch'
import { errorText } from '@shared/errorText'
import { useClients } from '@/stores/clients'

export interface SwitchDialogRequest { mode: SwitchMode; target: string }

/** 경고 없이 끝난 전환의 완료 표시를 자동으로 지우기까지의 시간 */
const DONE_HIDE_MS = 6000

export const useSwitch = defineStore('switch', () => {
  const clients = useClients()

  const status = ref<SwitchStatus>({ active: '', db: null, interrupted: null })
  /** 진행 중이거나 방금 끝난 전환. 표시를 닫으면 null */
  const progress = ref<SwitchProgress | null>(null)
  /** 확인 창 요청 */
  const dialog = ref<SwitchDialogRequest | null>(null)
  /** 가운데 영역에 단계 목록 패널을 보여 줄지 */
  const panelOpen = ref(false)
  const error = ref('')
  /** 전환이 끝날 때마다 1씩 늘어난다(노트 탭 열기, 현황 다시 읽기의 신호) */
  const doneTick = ref(0)
  const finishedTick = ref(0)

  /** 코드와 DB 가 맞춰져 있는 업체(마지막으로 전환을 마친 업체). 없으면 '' */
  const active = computed(() => status.value.active)
  const busy = computed(() => progress.value !== null && (progress.value.phase === 'running' || progress.value.phase === 'rollingBack'))
  const cancellable = computed(() => progress.value !== null && isCancellable(progress.value))
  const warningCount = computed(() => (progress.value ? progress.value.steps.reduce((n, s) => n + s.warnings.length, 0) : 0))
  /** 할 일 대기열이 실행 중인지(할 일 저장소가 알려 준다). 실행 중에는 대기열이 스스로 전환하므로 수동 전환을 막는다. */
  const todoRunning = ref(false)
  /** 전환 중이거나 할 일 실행 중이라 서버 시작·git 동작·파일 저장을 막아야 하는지 */
  const locked = computed(() => busy.value || todoRunning.value)
  const lockReason = computed(() => (busy.value ? '업체 전환이 진행 중입니다.' : todoRunning.value ? '할 일 실행 중입니다.' : ''))

  let started = false
  let lastRun = 0
  let lastPhase = ''
  let hideTimer: ReturnType<typeof setTimeout> | null = null

  function clearHideTimer(): void {
    if (hideTimer !== null) clearTimeout(hideTimer)
    hideTimer = null
  }

  function onProgress(next: SwitchProgress, live: boolean): void {
    const isNewRun = next.runId !== lastRun
    const phaseChanged = isNewRun || next.phase !== lastPhase
    lastRun = next.runId
    lastPhase = next.phase
    progress.value = next
    if (isNewRun) {
      clearHideTimer()
      // 할 일 대기열이 스스로 하는 전환은 가운데 화면을 차지하지 않는다(띠만 보인다). 실패하면 아래에서 연다.
      panelOpen.value = !todoRunning.value
    }
    if (!phaseChanged || next.phase === 'running' || next.phase === 'rollingBack') return
    finishedTick.value++
    if (next.phase !== 'done') {
      panelOpen.value = true
      return
    }
    const warned = next.steps.some((s) => s.warnings.length > 0)
    // 대기열이 한 전환은 보고 있던 업체 화면을 바꾸지 않는다
    if (next.mode === 'switch' && live && !todoRunning.value) {
      // 전환이 끝나면 대상 업체의 노트 탭을 연다
      void clients.select(next.to).then(() => { doneTick.value++ })
    }
    if (warned) {
      panelOpen.value = true
      return
    }
    panelOpen.value = false
    const runId = next.runId
    clearHideTimer()
    hideTimer = setTimeout(() => {
      hideTimer = null
      if (progress.value?.runId === runId && progress.value.phase === 'done') void dismiss()
    }, DONE_HIDE_MS)
  }

  async function init(): Promise<void> {
    if (started) return
    started = true
    try {
      window.api.onSwitchStatus((next) => { status.value = next })
      window.api.onSwitchProgress((next) => onProgress(next, true))
      status.value = await window.api.switchStatus()
      const current = await window.api.switchProgress()
      // 화면을 다시 불러온 경우: 진행 중이거나 끝난 전환을 이어서 보여 준다
      if (current && progress.value === null) onProgress(current, false)
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  /** 그 업체로 전환할 수 없는 이유. 전환할 수 있으면 '' */
  function blockedReason(client: ClientSummary | null): string {
    if (!client) return '업체를 선택해 주세요.'
    if (client.status === 'unregistered') return '등록되지 않은 업체입니다. 먼저 등록해 주세요.'
    if (client.status === 'invalid') return `설정 오류: ${client.error}`
    if (busy.value) return '전환이 진행 중입니다.'
    if (todoRunning.value) return '할 일 실행 중입니다.'
    if (client.name === active.value) return '이미 현재 업체입니다.'
    return ''
  }

  /** 확인 창을 연다. 전환할 수 없는 업체면 이유를 error 에 남기고 열지 않는다. */
  function request(mode: SwitchMode, target: string): void {
    if (target === '' || dialog.value !== null) return
    if (busy.value) {
      error.value = '전환이 진행 중입니다. 끝난 뒤에 다시 시도해 주세요.'
      return
    }
    if (todoRunning.value) {
      error.value = '할 일 실행 중입니다. 끝나거나 중단한 뒤에 다시 시도해 주세요.'
      return
    }
    if (mode === 'switch') {
      const reason = blockedReason(clients.list.find((c) => c.name === target) ?? null)
      if (reason !== '') {
        // 이미 현재 업체면 조용히 넘어간다
        error.value = target === active.value ? '' : reason
        return
      }
    }
    error.value = ''
    dialog.value = { mode, target }
  }

  function closeDialog(): void {
    dialog.value = null
  }

  /** 확인 창에서 시작. 실패하면 던진다(창이 문구를 보여 준다). */
  async function start(mode: SwitchMode, target: string, options: SwitchOptions): Promise<void> {
    const first = await window.api.startSwitch({ mode, target, options })
    dialog.value = null
    error.value = ''
    if (progress.value === null || progress.value.runId !== first.runId) onProgress(first, true)
  }

  /** 실패한 전환을 다시 시도한다. 이어서 할 수 있으면 실패한 단계부터, 아니면 같은 선택으로 처음부터. */
  async function retry(): Promise<void> {
    const p = progress.value
    if (!p || p.phase !== 'failed') return
    try {
      // 반응형 객체는 IPC 로 보낼 수 없으므로 값만 옮겨 담는다
      const options: SwitchOptions = {
        saveWork: p.options.saveWork, skipDb: p.options.skipDb, dbSource: p.options.dbSource, allowAllIps: p.options.allowAllIps === true
      }
      const first = p.resumeFrom !== null
        ? await window.api.startSwitch({ mode: p.mode, target: p.to, options, resume: true })
        : await window.api.startSwitch({ mode: p.mode, target: p.to, options })
      error.value = ''
      if (progress.value === null || progress.value.runId !== first.runId) onProgress(first, true)
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  async function cancel(): Promise<void> {
    try {
      await window.api.cancelSwitch()
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  /** 끝난 전환의 표시(띠와 패널)를 닫는다 */
  async function dismiss(): Promise<void> {
    if (busy.value) return
    clearHideTimer()
    progress.value = null
    panelOpen.value = false
    error.value = ''
    try {
      await window.api.dismissSwitch()
    } catch (e: unknown) {
      console.error(e)
    }
  }

  async function dismissInterrupted(): Promise<void> {
    try {
      status.value = await window.api.dismissInterrupted()
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  function clearError(): void {
    error.value = ''
  }

  /** 현황 탭을 열라는 신호(가운데 탭이 듣는다) */
  const statusTick = ref(0)
  /** 그 업체를 고르고 패널을 닫은 뒤 현황 탭을 연다(서버 시작 실패를 확인할 때) */
  function showStatus(client: string): void {
    panelOpen.value = false
    void clients.select(client).then(() => { statusTick.value++ })
  }

  return {
    status, progress, dialog, panelOpen, error, doneTick, finishedTick, active, busy, cancellable, warningCount, todoRunning, locked, lockReason,
    init, blockedReason, request, closeDialog, start, retry, cancel, dismiss, dismissInterrupted, clearError, statusTick, showStatus
  }
})
