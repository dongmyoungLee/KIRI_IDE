import { shell } from 'electron'
import { join } from 'node:path'
import { IPC } from '@shared/ipc'
import type { ServiceId } from '@shared/server'
import {
  GIT_PROBLEM_TEXT,
  type GitAction, type GitActionResult, type GitCommitDetail, type GitDiffTarget, type GitLogData, type GitRepoView
} from '@shared/git'
import { clientFolderName } from '@shared/clientName'
import { clientSubdir } from '../clientData'
import type { FileDiff } from '@shared/gitDiff'
import type { SettingsStore } from '../settingsStore'
import type { ProfileStore } from '../profileStore'
import { createGitView } from '../gitView'
import { handle } from './handle'
import { assertNotSwitching, type SwitchGate } from './switchIpc'

function assertService(id: unknown): asserts id is ServiceId {
  if (id !== 'frontend' && id !== 'backend') throw new Error('알 수 없는 서비스입니다.')
}

export interface GitIpcOptions {
  /** 데이터 폴더가 설정되지 않았을 때 백업 patch 를 둘 곳(앱 데이터 폴더) */
  fallbackDir: string
}

/** Git 탭을 화면과 잇는다. 화면은 업체 이름과 프론트/백 구분만 보내고, 저장소 폴더는 항상 프로필에서 다시 읽는다. */
export function registerGitIpc(store: SettingsStore, profiles: ProfileStore, gate: SwitchGate, opt: GitIpcOptions): void {
  const view = createGitView(() => store.load().tools.git)

  /** 그 업체의 저장소 폴더. 등록되지 않았으면 '' */
  const repoPath = (client: string, service: ServiceId): string => {
    assertService(service)
    const found = profiles.list().find((c) => c.name === String(client))
    if (!found || found.status !== 'registered' || !found.profile) return ''
    return found.profile[service]?.path.trim() ?? ''
  }
  const mustPath = (client: string, service: ServiceId): string => {
    const path = repoPath(client, service)
    if (path === '') throw new Error(GIT_PROBLEM_TEXT.unregistered)
    return path
  }
  /** 변경 취소 전의 diff 를 백업하는 폴더: {dataDir}\{업체}\discarded. 데이터 폴더가 미설정이면 {앱 데이터 폴더}\discarded\{업체} */
  const backupDir = (client: string): string => {
    const dir = clientSubdir(store.load().dataDir, String(client), 'discarded')
    return dir !== '' ? dir : join(opt.fallbackDir, 'discarded', clientFolderName(String(client)))
  }

  handle(IPC.gitStatus, (client: string, service: ServiceId): Promise<GitRepoView> => view.status(repoPath(client, service)))
  handle(IPC.gitLog, (client: string, service: ServiceId, limit: number): Promise<GitLogData> => view.log(mustPath(client, service), limit))
  handle(IPC.gitCommit, (client: string, service: ServiceId, hash: string): Promise<GitCommitDetail> => view.commit(mustPath(client, service), hash))
  handle(IPC.gitDiff, (client: string, service: ServiceId, target: GitDiffTarget): Promise<FileDiff> => view.diff(mustPath(client, service), target))
  handle(IPC.gitBackupDir, (client: string): string => backupDir(client))
  handle(IPC.gitAction, (client: string, service: ServiceId, action: GitAction): Promise<GitActionResult> => {
    // 전환 중·할 일 실행 중에는 브랜치와 보관분이 바뀌고 있으므로 저장소를 건드리지 않는다
    assertNotSwitching(gate)
    return view.act(mustPath(client, service), action, {
      backupDir: backupDir(client),
      // 새 파일은 영구 삭제하지 않고 휴지통으로 보낸다
      trash: (file) => shell.trashItem(file)
    })
  })
}
