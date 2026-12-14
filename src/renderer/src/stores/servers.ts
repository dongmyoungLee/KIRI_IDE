import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import {
  LOG_CAPACITY, SERVICE_IDS, emptySnapshot, isAlive, mergeLogs, stoppedStatus,
  type LogLine, type ServerSnapshot, type ServiceId, type ServiceStatus
} from '@shared/server'
import { errorText } from '@shared/errorText'

export const useServers = defineStore('servers', () => {
  const snapshot = ref<ServerSnapshot>(emptySnapshot())
  // 줄이 많아 깊은 반응성을 걸지 않고 배열을 통째로 바꾼다
  const frontendLogs = shallowRef<LogLine[]>([])
  const backendLogs = shallowRef<LogLine[]>([])
  const busy = ref<Record<ServiceId, boolean>>({ frontend: false, backend: false })
  /** 서버 상태로는 드러나지 않는 실패(프로필을 못 읽음 등)의 문구 */
  const error = ref('')

  const active = computed(() => snapshot.value.active)
  const anyAlive = computed(() => SERVICE_IDS.some((id) => isAlive(snapshot.value.services[id])))

  let started = false

  function logsRef(id: ServiceId): typeof frontendLogs {
    return id === 'frontend' ? frontendLogs : backendLogs
  }
  function logsOf(id: ServiceId): LogLine[] {
    return logsRef(id).value
  }

  /** 그 업체에서 본 서비스 상태. 활성 업체가 아니면 중지로 본다. */
  function statusFor(client: string, id: ServiceId): ServiceStatus {
    return client !== '' && client === snapshot.value.active ? snapshot.value.services[id] : stoppedStatus()
  }

  async function init(): Promise<void> {
    if (started) return
    started = true
    try {
      window.api.onServerStatus((next) => { snapshot.value = next })
      window.api.onServerLogs((batch) => {
        const target = logsRef(batch.service)
        target.value = mergeLogs(target.value, batch.lines, LOG_CAPACITY)
      })
      snapshot.value = await window.api.serverSnapshot()
      for (const id of SERVICE_IDS) {
        const kept = await window.api.serverLogs(id)
        const target = logsRef(id)
        // 불러오는 사이에 먼저 도착한 줄과 겹치지 않게 번호로 잇는다
        target.value = mergeLogs(kept, target.value, LOG_CAPACITY)
      }
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  async function run(ids: readonly ServiceId[], fn: () => Promise<unknown>): Promise<void> {
    for (const id of ids) busy.value[id] = true
    try {
      await fn()
      error.value = ''
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    } finally {
      for (const id of ids) busy.value[id] = false
    }
  }

  // 시작·종료의 실패 사유는 서버 상태(error)와 로그에 남으므로 결과값은 따로 쓰지 않는다
  const start = (client: string, id: ServiceId): Promise<void> => run([id], () => window.api.startServer(client, id))
  const stop = (id: ServiceId): Promise<void> => run([id], () => window.api.stopServer(id))
  const startAll = (client: string): Promise<void> => run(SERVICE_IDS, () => window.api.startAllServers(client))
  const stopAll = (): Promise<void> => run(SERVICE_IDS, () => window.api.stopAllServers())
  const restartActive = (): Promise<void> => run(SERVICE_IDS, () => window.api.restartActiveServers())

  async function clearLogs(id: ServiceId): Promise<void> {
    logsRef(id).value = []
    try {
      await window.api.clearServerLogs(id)
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  return {
    snapshot, frontendLogs, backendLogs, busy, error, active, anyAlive,
    init, logsOf, statusFor, start, stop, startAll, stopAll, restartActive, clearLogs
  }
})
