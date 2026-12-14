import { BrowserWindow, shell } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { IPC, type ExplorerTarget } from '@shared/ipc'
import type { ClientProfile, ClientSummary } from '@shared/client'
import type { SettingsStore } from '../settingsStore'
import type { StateStore } from '../stateStore'
import { ProfileStore } from '../profileStore'
import { NoteService } from '../noteService'
import { listBranches } from '../gitService'
import { dumpSourceOf, pathsOverlap, defaultDumpDir, resolveDumpDir } from '../dbPaths'
import { DumpImporter } from '../dumpImport'
import type { ServerRunner } from '../serverRunner'
import type { TerminalManager } from '../terminalManager'
import { handle } from './handle'
import { assertNotSwitching, type SwitchGate } from './switchIpc'

/** 가져오기를 막는 문: 그 업체의 덤프를 전환·DB 교체가 쓰고 있으면 그 이유 */
export interface DumpGate { blocked: (client: string) => string }

export interface ClientIpc {
  profiles: ProfileStore
  /** 원본 폴더 → 로컬 덤프 폴더 가져오기 */
  dumps: DumpImporter
  /** 설정이 바뀐 뒤 호출: 업체 폴더가 달라졌으면 폴더 감시를 다시 건다 */
  syncWatch(): void
  dispose(): void
}

function assertFolderName(name: string): void {
  if (name === '' || name === '.' || /[\\/:]/.test(name) || name.includes('..')) throw new Error('잘못된 파일 경로입니다.')
}

export function registerClientIpc(
  store: SettingsStore, state: StateStore, runner: ServerRunner, terminals: TerminalManager, win: BrowserWindow, gate: SwitchGate, dumpGate: DumpGate
): ClientIpc {
  const profiles = new ProfileStore(() => {
    const s = store.load()
    return { clientsDir: s.obsidianClientsDir, dataDir: s.dataDir }
  }, (path) => shell.trashItem(path))
  const notes = new NoteService(() => store.load().obsidianClientsDir)
  const profileOf = (client: string): ClientProfile | null => {
    const found = profiles.list().find((c) => c.name === client)
    return found && found.status === 'registered' ? found.profile : null
  }
  const dumps = new DumpImporter({
    dataDir: () => store.load().dataDir,
    profileOf,
    clients: () => profiles.list().filter((c) => c.status === 'registered').map((c) => c.name),
    // 교체로 밀려난 이전 로컬 덤프는 영구 삭제하지 않고 휴지통으로
    trash: (path) => shell.trashItem(path),
    onChange: (p) => { if (!win.isDestroyed()) win.webContents.send(IPC.dumpImportChanged, p) },
    blocked: (client) => dumpGate.blocked(client)
  })

  const withViewed = (c: ClientSummary): ClientSummary => ({ ...c, lastViewed: state.get().lastViewed[c.name] ?? 0 })

  /** 저장한 뒤 원본 폴더가 새로 지정·변경됐으면 가져오기를 시작한다(기다리지 않는다. 진행은 화면으로 알린다) */
  const saved = (summary: ClientSummary, prevSource: string): ClientSummary => {
    if (summary.status === 'registered') dumps.afterSave(summary.name, prevSource)
    return withViewed(summary)
  }

  handle(IPC.clientsList, () => profiles.list().map(withViewed))
  handle(IPC.clientsRegister, (name: string, profile: ClientProfile) => {
    const prev = dumpSourceOf(profileOf(name))
    return saved(profiles.register(name, profile), prev)
  })
  handle(IPC.clientsCreate, (name: string, profile: ClientProfile) => saved(profiles.create(name, profile), ''))
  handle(IPC.clientsSetFavorite, (name: string, favorite: boolean) => withViewed(profiles.setFavorite(name, favorite)))
  /** 그 업체의 서버가 떠 있으면 먼저 모두 종료한다. 종료하지 못하면 진행하지 않는다. */
  const stopServersOf = async (name: string): Promise<void> => {
    if (runner.snapshot().active !== name) return
    const r = await runner.stopAll()
    if (!r.ok) {
      const failed = [r.frontend, r.backend].find((x) => x !== null && !x.ok)
      throw new Error(failed && !failed.ok ? failed.error : '서버를 종료하지 못했습니다.')
    }
  }
  handle(IPC.clientsUnregister, async (name: string) => {
    assertFolderName(name)
    assertNotSwitching(gate)
    await stopServersOf(name)
    const summary = await profiles.unregister(name)
    state.forget(name, { keepHistory: true })
    return withViewed(summary)
  })
  handle(IPC.clientsRemove, async (name: string) => {
    assertFolderName(name)
    assertNotSwitching(gate)
    await stopServersOf(name)
    // 삭제된 업체의 터미널은 화면에서 다시 볼 방법이 없으므로 함께 종료한다
    const killed = await terminals.killByClient(name)
    if (!killed.ok) throw new Error(`터미널 프로세스를 종료하지 못했습니다(PID ${killed.left.join(', ')}). 작업 관리자에서 직접 종료해 주세요.`)
    await profiles.remove(name)
    state.forget(name)
  })
  handle(IPC.clientsSelect, (name: string) => {
    assertFolderName(name)
    state.touch(name)
  })
  handle(IPC.clientsGetSelected, () => state.get().selected)

  handle(IPC.clientsDumpInfo, (client: string) => {
    assertFolderName(client)
    return dumps.info(client)
  })
  handle(IPC.dumpImportStart, (client: string) => {
    assertFolderName(client)
    return dumps.start(client)
  })
  handle(IPC.dumpImportCancel, (client: string) => {
    assertFolderName(client)
    return dumps.cancel(client)
  })
  handle(IPC.dumpImportSnapshot, () => dumps.snapshot())

  handle(IPC.noteRead, (client: string, file: string) => notes.read(client, file))
  handle(IPC.noteWrite, (client: string, file: string, text: string, expectedMtimeMs: number | null) =>
    notes.write(client, file, text, expectedMtimeMs))
  handle(IPC.noteToggleCheckbox, (client: string, file: string, line: number, expectedLine: string, checked: boolean) =>
    notes.toggleCheckbox(client, file, line, expectedLine, checked))

  handle(IPC.gitListBranches, (repoPath: string) => listBranches(store.load().tools.git, repoPath))

  handle(IPC.shellOpenInExplorer, async (target: ExplorerTarget, client: string) => {
    assertFolderName(client)
    const s = store.load()
    let path: string
    if (target === 'clientNotes') {
      if (s.obsidianClientsDir === '') throw new Error('옵시디언 업체 폴더가 설정되지 않았습니다. 설정에서 폴더를 지정해 주세요.')
      path = join(s.obsidianClientsDir, client)
    } else if (target === 'clientDb') {
      const profile = profileOf(client)
      path = resolveDumpDir(s.dataDir, client, profile)
      if (path === '') throw new Error('데이터 폴더가 설정되지 않았습니다. 설정에서 폴더를 지정해 주세요.')
      // 로컬 덤프 폴더는 없으면 만들어 준다. 원본과 겹쳐 원본을 그대로 쓰는 경우는 마음대로 만들지 않는다
      if (!pathsOverlap(dumpSourceOf(profile), defaultDumpDir(s.dataDir, client))) mkdirSync(path, { recursive: true })
      else if (!existsSync(path)) throw new Error(`폴더를 찾지 못했습니다: ${path}`)
    } else {
      throw new Error('열 수 없는 위치입니다.')
    }
    const err = await shell.openPath(path)
    if (err !== '') throw new Error(`폴더를 열지 못했습니다: ${err}`)
  })

  handle(IPC.shellOpenExternal, async (url: string) => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new Error('열 수 없는 주소입니다.')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('열 수 없는 주소입니다.')
    await shell.openExternal(parsed.toString())
  })

  let stopWatch: () => void = () => undefined
  let watchedDir: string | null = null
  const startWatch = (): void => {
    stopWatch()
    watchedDir = store.load().obsidianClientsDir
    stopWatch = notes.watch(() => {
      if (!win.isDestroyed()) win.webContents.send(IPC.clientsChanged)
    })
  }
  startWatch()

  win.on('closed', () => stopWatch())

  return {
    profiles,
    dumps,
    syncWatch: () => {
      if (store.load().obsidianClientsDir !== watchedDir) startWatch()
    },
    dispose: () => stopWatch()
  }
}
