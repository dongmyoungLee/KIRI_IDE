import { shell } from 'electron'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { IPC } from '@shared/ipc'
import type { ClientProfile } from '@shared/client'
import { buildCommandOf, type BuildSnapshot, type BuildStatus } from '@shared/build'
import type { OpResult, ServiceId } from '@shared/server'
import { redact } from '@shared/switch'
import type { SettingsStore } from '../settingsStore'
import type { ProfileStore } from '../profileStore'
import type { ServerRunner } from '../serverRunner'
import { BuildRunner } from '../buildRunner'
import { createDbOps } from '../dbService'
import { WORK_META_FILE } from '../dbPaths'
import { handle } from './handle'
import { assertNotSwitching, dbConfigFrom, type SwitchGate } from './switchIpc'

function assertService(id: unknown): asserts id is ServiceId {
  if (id !== 'frontend' && id !== 'backend') throw new Error('알 수 없는 서비스입니다.')
}

export interface BuildDbOptions {
  /** 그 업체의 납품 폴더에 지금 DB 를 내보내면 안 되는 이유(전환·DB 교체·가져오기 중, 현재 업체 아님, 설정 미비). 괜찮으면 '' */
  blocked(client: string): string
}

/**
 * 빌드 실행기를 화면과 잇는다. 화면은 업체 이름만 보내고, 빌드 명령과 폴더는 항상 프로필 파일에서 다시 읽는다.
 * 빌드 출력은 그 서비스의 서버 로그(FE 로그 / BE 로그)에 구분 줄과 함께 남긴다.
 */
export function registerBuildIpc(
  store: SettingsStore, profiles: ProfileStore, servers: ServerRunner, gate: SwitchGate, send: (channel: string, payload: unknown) => void,
  db: BuildDbOptions
): BuildRunner {
  // 전환의 "DB 저장"과 같은 덤프. 비밀번호는 MYSQL_PWD 환경 변수로만 넘기고, 오류 문구에서는 한 번 더 가린다
  const dbOps = createDbOps(() => dbConfigFrom(store))
  const dumpDb = async (dir: string, onProgress: (done: number, total: number) => void): Promise<number> => {
    let count: number
    try {
      count = await dbOps.dump(dir, onProgress)
    } catch (e: unknown) {
      let secret = ''
      try {
        secret = dbConfigFrom(store).conn.password
      } catch (se: unknown) {
        console.error('MySQL 비밀번호를 읽지 못했습니다', se instanceof Error ? se.name : '')
      }
      throw new Error(redact(e instanceof Error ? e.message : String(e), secret))
    }
    // 작업본용 기록 파일은 납품물에 필요 없다(덤프 폴더와 같은 모양으로 .sql 만 남긴다)
    try {
      await rm(join(dir, WORK_META_FILE), { force: true })
    } catch (e: unknown) {
      console.error('작업본 기록 파일을 지우지 못했습니다', e)
    }
    return count
  }

  const builds = new BuildRunner({
    onStatus: (snapshot) => send(IPC.buildStatusChanged, snapshot),
    log: (id, text, level, mark) => servers.appendLog(id, text, level, mark),
    dataDir: () => store.load().dataDir,
    openFolder: (path) => shell.openPath(path),
    reveal: (path) => shell.showItemInFolder(path),
    dumpDb,
    dbBlocked: (client) => db.blocked(client)
  })

  const loadProfile = (client: string): ClientProfile => {
    const found = profiles.list().find((c) => c.name === client)
    if (!found) throw new Error('업체 폴더를 찾지 못했습니다.')
    if (found.status === 'invalid') throw new Error(found.error)
    if (!found.profile) throw new Error('등록된 업체가 아닙니다.')
    return found.profile
  }

  handle(IPC.buildSnapshot, (): BuildSnapshot => builds.snapshot())
  handle(IPC.buildStart, (client: string, id: ServiceId): Promise<BuildStatus> => {
    assertService(id)
    assertNotSwitching(gate)
    const config = loadProfile(String(client))[id]
    if (!config) throw new Error('이 업체의 프로필에 없는 서비스입니다.')
    if (buildCommandOf(config) === '') throw new Error('빌드 명령어가 없습니다. 업체 설정에서 입력해 주세요.')
    if (builds.isBuilding(id)) throw new Error('이미 빌드 중입니다.')
    return builds.build(String(client), id, config)
  })
  handle(IPC.buildStartAll, (client: string, includeDb: boolean): Promise<BuildSnapshot> => {
    assertNotSwitching(gate)
    const name = String(client)
    const withDb = includeDb === true
    // DB 를 포함하라고 했는데 지금 내보낼 수 없으면 시작하지 않는다(빌드가 끝난 뒤에 다시 확인해 그때 막히면 DB 만 건너뛴다)
    if (withDb) {
      const why = db.blocked(name)
      if (why !== '') throw new Error(`DB 를 포함할 수 없습니다: ${why}`)
    }
    return builds.buildAll(name, loadProfile(name), withDb)
  })
  handle(IPC.buildStop, (id: ServiceId): Promise<OpResult> => {
    assertService(id)
    return builds.stop(id)
  })
  handle(IPC.buildOpenFolder, (id: ServiceId): Promise<void> => {
    assertService(id)
    return builds.openDelivery(id)
  })

  return builds
}
