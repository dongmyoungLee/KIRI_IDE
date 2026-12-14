import { IPC } from '@shared/ipc'
import type { ClientProfile } from '@shared/client'
import { SERVICE_IDS, type AllResult, type OpResult, type ServiceId } from '@shared/server'
import type { SettingsStore } from '../settingsStore'
import type { ProfileStore } from '../profileStore'
import type { ServerRunner } from '../serverRunner'
import { currentBranch } from '../gitService'
import { handle } from './handle'
import { assertNotSwitching, type SwitchGate } from './switchIpc'

function assertService(id: unknown): asserts id is ServiceId {
  if (id !== 'frontend' && id !== 'backend') throw new Error('알 수 없는 서비스입니다.')
}

/** 서버 실행기를 화면과 잇는다. 화면은 업체 이름만 보내고, 실행할 명령은 항상 프로필 파일에서 다시 읽는다. */
export function registerServerIpc(store: SettingsStore, profiles: ProfileStore, runner: ServerRunner, gate: SwitchGate): void {
  const loadProfile = (client: string): ClientProfile => {
    const found = profiles.list().find((c) => c.name === client)
    if (!found) throw new Error('업체 폴더를 찾지 못했습니다.')
    if (found.status === 'invalid') throw new Error(found.error)
    if (!found.profile) throw new Error('등록된 업체가 아닙니다.')
    return found.profile
  }

  handle(IPC.serverSnapshot, () => runner.snapshot())
  handle(IPC.serverLogs, (id: ServiceId) => {
    assertService(id)
    return runner.getLogs(id)
  })
  handle(IPC.serverClearLogs, (id: ServiceId) => {
    assertService(id)
    runner.clearLogs(id)
  })

  handle(IPC.serverStart, (client: string, id: ServiceId): Promise<OpResult> => {
    assertService(id)
    assertNotSwitching(gate)
    const config = loadProfile(client)[id]
    if (!config) throw new Error('이 업체의 프로필에 없는 서비스입니다.')
    return runner.start(client, id, config)
  })
  handle(IPC.serverStop, (id: ServiceId): Promise<OpResult> => {
    assertService(id)
    return runner.stop(id)
  })
  handle(IPC.serverStartAll, (client: string): Promise<AllResult> => {
    assertNotSwitching(gate)
    return runner.startAll(client, loadProfile(client))
  })
  handle(IPC.serverStopAll, (): Promise<AllResult> => runner.stopAll())

  /** 활성 업체의 서버 중 중지 상태가 아닌 것(실행 중·시작 중·종료됨·오류)을 다시 띄운다. 활성 업체가 없으면 null */
  handle(IPC.serverRestartActive, async (): Promise<AllResult | null> => {
    assertNotSwitching(gate)
    const snap = runner.snapshot()
    if (snap.active === '') return null
    const profile = loadProfile(snap.active)
    const result: AllResult = { ok: true, frontend: null, backend: null }
    for (const id of SERVICE_IDS) {
      const config = profile[id]
      if (!config || snap.services[id].state === 'stopped') continue
      const r = await runner.start(snap.active, id, config)
      result[id] = r
      if (!r.ok) result.ok = false
    }
    return result
  })

  handle(IPC.gitCurrentBranch, (repoPath: string) => currentBranch(store.load().tools.git, repoPath))
}
