import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  DEFAULT_TERMINAL_SIZE, launchProblemText, launchWhere, neighborAfterClose, runningCounts, terminalsOf,
  type TerminalChunk, type TerminalInfo, type TerminalKind, type TerminalSize, type TerminalWhere
} from '@shared/terminal'
import { errorText } from '@shared/errorText'

export type ChunkSink = (chunk: TerminalChunk) => void

export const useTerminals = defineStore('terminals', () => {
  /** 열려 있는 터미널 전체(모든 업체). 프로세스는 메인이 갖고 있고 화면은 목록만 따라간다. */
  const list = ref<TerminalInfo[]>([])
  /** 업체별로 지금 보여 주는 터미널 탭. 없거나 '' 이면 고정 탭(노트·현황 등)을 보고 있다. */
  const activeByClient = ref<Record<string, string>>({})
  const error = ref('')
  /** 열 폴더가 없어 터미널을 열지 못한 업체와 그 이유 */
  const noFolder = ref<{ client: string; message: string } | null>(null)

  /** 업체별 실행 중인 터미널 수(사이드바 배지) */
  const counts = computed(() => runningCounts(list.value))

  // 출력은 양이 많아 반응형 상태에 담지 않고, 터미널 화면이 등록한 함수로 바로 넘긴다
  const sinks = new Map<string, ChunkSink>()
  /** 가장 최근에 맞춘 터미널 크기. 새 터미널을 처음부터 이 크기로 띄운다. */
  let lastSize: TerminalSize = { ...DEFAULT_TERMINAL_SIZE }
  /** 닫는 중인 탭. 종료를 기다리는 사이에 온 목록에 다시 나타나지 않게 한다. */
  const closing = new Set<string>()
  let started = false

  function forClient(client: string): TerminalInfo[] {
    return terminalsOf(list.value, client)
  }

  /** 그 업체에서 보여 줄 터미널 탭의 id. 고정 탭을 보고 있으면 '' */
  function activeOf(client: string): string {
    const id = activeByClient.value[client] ?? ''
    return id !== '' && list.value.some((t) => t.id === id && t.client === client) ? id : ''
  }

  function activate(client: string, id: string): void {
    activeByClient.value = { ...activeByClient.value, [client]: id }
  }

  /** 고정 탭으로 돌아간다 */
  function deactivate(client: string): void {
    if ((activeByClient.value[client] ?? '') !== '') activate(client, '')
  }

  function setList(next: TerminalInfo[]): void {
    list.value = closing.size === 0 ? next : next.filter((t) => !closing.has(t.id))
  }

  function upsert(info: TerminalInfo): void {
    const idx = list.value.findIndex((t) => t.id === info.id)
    list.value = idx < 0 ? [...list.value, info] : list.value.map((t, i) => (i === idx ? info : t))
  }

  async function init(): Promise<void> {
    if (started) return
    started = true
    try {
      window.api.onTerminalsChanged(setList)
      window.api.onTerminalData((chunk) => sinks.get(chunk.id)?.(chunk))
      setList(await window.api.listTerminals())
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  /** 터미널 화면이 출력을 받기 시작한다. 돌려준 함수를 부르면 그만 받는다. */
  function attach(id: string, sink: ChunkSink): () => void {
    sinks.set(id, sink)
    return () => {
      if (sinks.get(id) === sink) sinks.delete(id)
    }
  }

  function rememberSize(size: TerminalSize): void {
    lastSize = { ...size }
  }

  /** 새 터미널을 열고 그 탭으로 전환한다. 열지 못하면 null */
  async function open(client: string, kind: TerminalKind): Promise<TerminalInfo | null> {
    if (client === '') return null
    try {
      // 열 폴더가 없으면 홈 폴더에서 조용히 열지 않고, 어느 경로가 없는지 알리며 업체 등록 창을 열 수 있게 한다
      const plan = await window.api.terminalPlan(client, launchWhere(kind))
      if (plan.where === null) {
        noFolder.value = { client, message: `터미널을 열 폴더가 없습니다. ${launchProblemText(plan)}` }
        error.value = ''
        return null
      }
      const info = await window.api.openTerminal(client, kind, launchWhere(kind), lastSize.cols, lastSize.rows)
      upsert(info)
      activate(client, info.id)
      error.value = ''
      noFolder.value = null
      return info
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
      return null
    }
  }

  /** 저장소 안의 폴더(저장소 기준 상대 경로, '' 이면 저장소 폴더)에서 셸 탭을 열고 그 탭으로 전환한다. 열지 못하면 null */
  async function openAt(client: string, kind: TerminalKind, at: TerminalWhere, sub: string): Promise<TerminalInfo | null> {
    if (client === '') return null
    try {
      const info = await window.api.openTerminal(client, kind, at, lastSize.cols, lastSize.rows, sub)
      upsert(info)
      activate(client, info.id)
      error.value = ''
      return info
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
      return null
    }
  }

  /** 탭을 닫는다. 프로세스 트리는 메인이 종료한다. 보고 있던 탭이면 옆 탭으로 넘어간다. */
  async function close(id: string): Promise<void> {
    const target = list.value.find((t) => t.id === id)
    if (!target) return
    if (activeOf(target.client) === id) {
      activate(target.client, neighborAfterClose(forClient(target.client).map((t) => t.id), id))
    }
    closing.add(id)
    list.value = list.value.filter((t) => t.id !== id)
    try {
      const r = await window.api.closeTerminal(id)
      error.value = r.ok ? '' : `프로세스를 종료하지 못했습니다(PID ${r.left.join(', ')}). 작업 관리자에서 직접 종료해 주세요.`
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    } finally {
      closing.delete(id)
    }
  }

  async function restart(id: string, size: TerminalSize): Promise<void> {
    try {
      upsert(await window.api.restartTerminal(id, size.cols, size.rows))
      error.value = ''
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  /** 앱을 켤 때 되살린 "이어 열기 대기" 탭을 띄운다(그 탭이 처음 화면에 보일 때). 띄웠으면 true */
  async function wake(id: string, size: TerminalSize): Promise<boolean> {
    try {
      upsert(await window.api.wakeTerminal(id, size.cols, size.rows))
      error.value = ''
      return true
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
      return false
    }
  }

  function clearError(): void {
    error.value = ''
  }

  return {
    list, error, noFolder, counts,
    init, forClient, activeOf, activate, deactivate, attach, rememberSize, open, openAt, close, restart, wake, clearError
  }
})
