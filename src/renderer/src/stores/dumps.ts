import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { DumpImportProgress } from '@shared/dumpImport'
import { errorText } from '@shared/errorText'

/** 원본 폴더 → 로컬 덤프 폴더 가져오기의 업체별 진행. 현황 탭의 진행 띠와 전환 확인 창이 쓴다 */
export const useDumps = defineStore('dumps', () => {
  const byClient = ref<Record<string, DumpImportProgress>>({})
  /** 사용자가 닫은 끝난 진행(업체 → 그 진행의 시작 시각) */
  const dismissed = ref<Record<string, number>>({})
  const error = ref('')
  /** 가져오기가 끝날 때마다 1씩 늘어난다(덤프 상태 다시 읽기의 신호) */
  const finishedTick = ref(0)

  let started = false

  function put(p: DumpImportProgress): void {
    const prev = byClient.value[p.client]
    byClient.value = { ...byClient.value, [p.client]: p }
    if (p.phase !== 'running' && (!prev || prev.phase === 'running' || prev.startedAt !== p.startedAt)) finishedTick.value++
  }

  async function init(): Promise<void> {
    if (started) return
    started = true
    try {
      window.api.onDumpImport(put)
      for (const p of await window.api.dumpImportSnapshot()) if (!byClient.value[p.client]) byClient.value = { ...byClient.value, [p.client]: p }
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  /** 진행 중이거나 닫지 않은 끝난 가져오기. 없으면 null */
  function bandFor(client: string): DumpImportProgress | null {
    const p = byClient.value[client]
    if (!p) return null
    return p.phase !== 'running' && dismissed.value[client] === p.startedAt ? null : p
  }
  function running(client: string): boolean {
    return byClient.value[client]?.phase === 'running'
  }

  async function start(client: string): Promise<void> {
    error.value = ''
    try {
      put(await window.api.startDumpImport(client))
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }
  async function cancel(client: string): Promise<void> {
    try {
      await window.api.cancelDumpImport(client)
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }
  function dismiss(client: string): void {
    const p = byClient.value[client]
    if (p && p.phase !== 'running') dismissed.value = { ...dismissed.value, [client]: p.startedAt }
  }

  return { byClient, error, finishedTick, init, bandFor, running, start, cancel, dismiss }
})
