import { BrowserWindow, dialog, nativeTheme } from 'electron'
import { IPC, type SettingsPatch } from '@shared/ipc'
import type { SettingsStore } from './settingsStore'
import { encryptSecret } from './secret'
import { cleanBackendDbPatch, toPublic } from './backendDbEnv'
import { detectTools } from './toolPaths'
import type { StateStore } from './stateStore'
import { handle } from './ipc/handle'
import { registerClientIpc } from './ipc/clientIpc'
import { registerServerIpc } from './ipc/serverIpc'
import { registerBuildIpc } from './ipc/buildIpc'
import type { BuildRunner } from './buildRunner'
import type { ServerRunner } from './serverRunner'
import { registerTerminalIpc } from './ipc/terminalIpc'
import type { TerminalManager } from './terminalManager'
import { registerGitIpc } from './ipc/gitIpc'
import { registerFileIpc } from './ipc/fileIpc'
import { SWITCH_BUSY_TEXT, TODO_BUSY_TEXT, registerSwitchIpc, type SwitchGate, type SwitchIpcOptions } from './ipc/switchIpc'
import { registerTodoIpc, type TodoIpc, type TodoIpcOptions } from './ipc/todoIpc'
import { registerClaudeIpc } from './ipc/claudeIpc'
import { ClaudeService } from './claudeService'
import { ClaudeTabKeeper } from './claudeTabKeeper'
import { createClaudeContextWriter } from './claudeContextFile'
import { currentBranch } from './gitService'
import { resolveDumpDir } from './dbPaths'
import type { DumpImporter } from './dumpImport'
import { listClientNotes } from './clientNotes'
import { dbSettingsBlocked } from '@shared/switch'

export interface ClaudeIpcOptions {
  send(channel: string, payload: unknown): void
  /** 앱 설정 폴더 */
  userData: string
  /** 앱 자원에 든 상태 표시줄 스크립트 */
  scriptSource: string
}

/** 창이 닫힐 때 정리할 것들: 할 일 대기열, Claude 계정(사용량 확인 실행), 돌고 있는 빌드 */
export interface AppIpc extends TodoIpc {
  claude: ClaudeService
  builds: BuildRunner
  /** 열려 있는 Claude 탭의 저장·복원 */
  tabs: ClaudeTabKeeper
  /** 원본 → 로컬 덤프 가져오기(끝낼 때 취소하고 임시 폴더를 정리한다) */
  dumps: DumpImporter
}

/** 앱이 뜬 뒤 기존 업체 이행(덤프 가져오기)을 시작하기까지 기다리는 시간 */
const DUMP_MIGRATE_DELAY_MS = 3000

/** 비밀번호 IPC 의 인자를 확인한다(원문은 오류 문구에 담지 않는다) */
function assertSecret(plain: unknown): asserts plain is string {
  if (typeof plain !== 'string') throw new Error('비밀번호 값이 올바르지 않습니다.')
  if (plain.length > 1024) throw new Error('비밀번호가 너무 깁니다(1024자 이하).')
}

export function registerIpc(
  store: SettingsStore, state: StateStore, runner: ServerRunner, terminals: TerminalManager, win: BrowserWindow,
  switchOptions: Omit<SwitchIpcOptions, 'dumps' | 'todoBusy'>, todoOptions: TodoIpcOptions, claudeOptions: ClaudeIpcOptions
): AppIpc {
  // 전환 중에는 서버 시작과 업체 삭제를 막는다. 지휘자는 프로필 저장소가 만들어진 뒤에 생기므로 문을 먼저 만들어 둔다.
  const gate: SwitchGate = { busy: () => false }
  // 할 일 대기열은 지휘자 뒤에 생기므로 같은 방식으로 문을 먼저 만든다
  const todoGate = { busy: (): boolean => false }
  const claude = new ClaudeService({
    store, userData: claudeOptions.userData, scriptSource: claudeOptions.scriptSource,
    onChange: (s) => claudeOptions.send(IPC.claudeChanged, s)
  })
  // 가져오기를 막는 문도 지휘자보다 먼저 만들어 둔다
  const dumpGate = { blocked: (_client: string): string => '' }
  const clients = registerClientIpc(store, state, runner, terminals, win, gate, dumpGate)
  registerServerIpc(store, clients.profiles, runner, gate)
  // 모두 빌드의 "DB 포함": 전환·DB 교체·할 일 실행·덤프 가져오기 중이거나, 지금 DB 가 그 업체의 것이 아니거나, 설정이 모자라면 내보내지 않는다
  const builds = registerBuildIpc(store, clients.profiles, runner, gate, switchOptions.send, {
    blocked: (client) => {
      if (gate.busy()) return gate.reason?.() ?? SWITCH_BUSY_TEXT
      if (clients.dumps.anyBusy()) return '원본에서 덤프를 가져오는 중입니다. 끝난 뒤에 다시 시도해 주세요.'
      if (state.get().active !== client) return '현재 업체가 아닙니다(지금 DB 에는 다른 업체의 데이터가 들어 있습니다). 먼저 이 업체로 전환해 주세요.'
      return dbSettingsBlocked(store.load(), true)
    }
  })
  // 반대로 빌드가 DB 를 내보내는 동안에는 전환·DB 교체를 시작하지 않는다
  const sw = registerSwitchIpc(store, state, clients.profiles, runner, terminals, {
    ...switchOptions, todoBusy: () => todoGate.busy(), dumps: clients.dumps,
    dbBusy: () => (builds.dumping ? '모두 빌드가 납품 폴더에 DB 를 내보내는 중입니다. 끝난 뒤에 다시 시도해 주세요.' : '')
  })
  dumpGate.blocked = (client) => sw.dumpBlocked(client)
  // 기존 업체 이행: 원본 폴더를 지정했는데 로컬 덤프를 가져온 적이 없는 업체는 앱이 뜬 뒤 하나씩 가져온다
  const migrateTimer = setTimeout(() => { void clients.dumps.migrate() }, DUMP_MIGRATE_DELAY_MS)
  win.on('closed', () => clearTimeout(migrateTimer))
  // Claude 를 띄울 때마다(탭, 할 일) 지금 업체의 작업 환경 글을 써서 넘긴다. 실제 브랜치는 현황 탭과 같은 조회를 쓴다.
  const clientContext = createClaudeContextWriter({
    userData: claudeOptions.userData,
    dataDir: () => store.load().dataDir,
    profileOf: (client) => clients.profiles.list().find((c) => c.name === client)?.profile ?? null,
    currentBranch: (repoPath) => currentBranch(store.load().tools.git, repoPath),
    dumpDir: (client, profile) => resolveDumpDir(store.load().dataDir, client, profile),
    // 옵시디언 업체 폴더에 노트가 있는 업체만 그 폴더를 함께 읽게 한다(앱은 목록만 읽는다)
    notesOf: (client) => listClientNotes(store.load().obsidianClientsDir, client)
  })
  const todos = registerTodoIpc(store, clients.profiles, terminals, sw, {
    ...todoOptions,
    context: clientContext,
    claude: () => ({ env: claude.launchContext().env, name: claude.active().name, id: claude.active().id }),
    onRateLimit: (account, event) => claude.applyRateLimit(account, event),
    onLimit: () => claude.markLimit()
  })
  todoGate.busy = () => todos.runner.busy
  // 할 일 실행 중에도 전환 중과 같은 수준으로 막는다(서버 시작, git 동작, 파일 저장, 업체 삭제)
  gate.busy = () => sw.busy() || todoGate.busy()
  gate.reason = () => (sw.busy() ? SWITCH_BUSY_TEXT : TODO_BUSY_TEXT)
  registerTerminalIpc(store, clients.profiles, terminals, claude, clientContext)
  // 지난번에 열려 있던 Claude 탭을 "이어 열기 대기" 탭으로 되살린다(프로세스는 그 탭이 화면에 보일 때 띄운다)
  const tabs = new ClaudeTabKeeper({
    state, terminals,
    hasClient: (client) => clients.profiles.list().some((c) => c.name === client),
    clientsReady: () => clients.profiles.list().length > 0
  })
  tabs.restore()
  // 할 일 실행 중이거나 업체 전환 중에는 계정을 바꾸지 못한다(실행 중인 작업의 계정이 도중에 달라지지 않게)
  registerClaudeIpc(store, claude, terminals, {
    blocked: () => (todoGate.busy() ? '할 일 실행 중에는 계정을 바꿀 수 없습니다. 끝나거나 중단한 뒤에 다시 시도해 주세요.'
      : sw.busy() ? '업체 전환 중에는 계정을 바꿀 수 없습니다. 끝난 뒤에 다시 시도해 주세요.' : '')
  }, clientContext)
  registerGitIpc(store, clients.profiles, gate, { fallbackDir: todoOptions.fallbackDir })
  registerFileIpc(clients.profiles, gate)

  handle(IPC.settingsGet, () => toPublic(store.load()))

  handle(IPC.settingsUpdate, (patch: SettingsPatch) => {
    // 계정 목록과 현재 계정은 계정 IPC 로만 바꾼다(화면이 보낸 값으로 폴더가 정해지지 않게)
    // 백엔드 DB 비밀번호의 암호문은 전용 IPC 로만 바꾸고, 변수 이름은 검증한다
    const checked = cleanBackendDbPatch(patch)
    const safe: SettingsPatch = typeof checked === 'object' && checked !== null && checked.claude !== undefined
      ? { ...checked, claude: typeof checked.claude.collectUsage === 'boolean' ? { collectUsage: checked.claude.collectUsage } : {} }
      : checked
    const prevDataDir = store.load().dataDir
    const next = store.update(safe)
    nativeTheme.themeSource = next.theme
    // 데이터 폴더를 새로 정하면 그제야 복사할 곳이 생긴다: 이행이 필요한 업체를 가져온다
    if (next.dataDir !== prevDataDir && next.dataDir.trim() !== '') void clients.dumps.migrate()
    clients.syncWatch()
    todos.syncLocation()
    // Claude 실행 명령어가 바뀌었을 수 있다: 실행 파일이 있는지 파일만 다시 본다
    claude.relocate()
    claude.emit()
    return toPublic(next)
  })

  handle(IPC.mysqlPasswordSet, (plain: string) =>
    toPublic(store.update({ mysql: { passwordEnc: encryptSecret(plain) } }))
  )

  // 평문은 여기서 바로 암호화하고, 디스크에는 암호문만, 화면에는 저장 여부만 돌려준다. 백엔드를 다음에 시작할 때부터 적용된다
  handle(IPC.backendDbPasswordSet, (plain: string) => {
    assertSecret(plain)
    return toPublic(store.update({ backendDb: { passwordEnc: encryptSecret(plain) } }))
  })

  handle(IPC.toolsDetect, () => detectTools())

  handle(IPC.pickFolder, async (current: string) => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
      defaultPath: current || undefined
    })
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
  })

  handle(IPC.systemDark, () => nativeTheme.shouldUseDarkColors)

  nativeTheme.on('updated', () => {
    if (!win.isDestroyed()) win.webContents.send(IPC.systemDarkChanged, nativeTheme.shouldUseDarkColors)
  })

  return { runner: todos.runner, syncLocation: () => todos.syncLocation(), claude, builds, tabs, dumps: clients.dumps }
}
