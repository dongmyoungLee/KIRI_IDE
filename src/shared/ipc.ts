import type { DeepPartial, Settings } from './settings'
import type { BranchOption } from './branchList'
import type { ClientProfile, ClientSummary, DumpFolderInfo, NoteContent } from './client'
import type { BuildSnapshot, BuildStatus } from './build'
import type { DumpImportProgress } from './dumpImport'
import type { AllResult, LogBatch, LogLine, OpResult, ServerSnapshot, ServiceId } from './server'
import type { SwitchMode, SwitchPreview, SwitchProgress, SwitchRequest, SwitchStatus, WorkCopyInfo } from './switch'
import type { GitApi } from './git'
import type { FilesApi } from './files'
import type { TodoApi } from './todo'
import type { ClaudeApi } from './claudeAccount'
import type { KillResult, LaunchPlan, TerminalChunk, TerminalInfo, TerminalKind, TerminalReplay, TerminalWhere } from './terminal'

/** 터미널에 붙여 넣은 이미지: 저장한 파일 경로와 미리보기용 data URL */
export interface PastedImage {
  path: string
  dataUrl: string
}

export const IPC = {
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  mysqlPasswordSet: 'settings:mysqlPasswordSet',
  backendDbPasswordSet: 'settings:backendDbPasswordSet',
  toolsDetect: 'tools:detect',
  pickFolder: 'dialog:pickFolder',
  systemDark: 'theme:systemDark',
  systemDarkChanged: 'theme:systemDarkChanged',
  clientsList: 'clients:list',
  clientsRegister: 'clients:register',
  clientsCreate: 'clients:create',
  clientsSetFavorite: 'clients:setFavorite',
  clientsSelect: 'clients:select',
  clientsGetSelected: 'clients:getSelected',
  clientsChanged: 'clients:changed',
  clientsDumpInfo: 'clients:dumpInfo',
  dumpImportStart: 'dump:importStart',
  dumpImportCancel: 'dump:importCancel',
  dumpImportSnapshot: 'dump:importSnapshot',
  dumpImportChanged: 'dump:importChanged',
  clientsUnregister: 'clients:unregister',
  clientsRemove: 'clients:remove',
  noteRead: 'note:read',
  noteWrite: 'note:write',
  noteToggleCheckbox: 'note:toggleCheckbox',
  gitListBranches: 'git:listBranches',
  shellOpenInExplorer: 'shell:openInExplorer',
  shellOpenExternal: 'shell:openExternal',
  gitCurrentBranch: 'git:currentBranch',
  serverSnapshot: 'server:snapshot',
  serverLogs: 'server:logs',
  serverClearLogs: 'server:clearLogs',
  serverStart: 'server:start',
  serverStop: 'server:stop',
  serverStartAll: 'server:startAll',
  serverStopAll: 'server:stopAll',
  serverRestartActive: 'server:restartActive',
  serverStatusChanged: 'server:statusChanged',
  serverLogBatch: 'server:logBatch',
  buildSnapshot: 'build:snapshot',
  buildStart: 'build:start',
  buildStartAll: 'build:startAll',
  buildStop: 'build:stop',
  buildOpenFolder: 'build:openFolder',
  buildStatusChanged: 'build:statusChanged',
  terminalList: 'terminal:list',
  terminalOpen: 'terminal:open',
  terminalPlan: 'terminal:plan',
  terminalWrite: 'terminal:write',
  terminalResize: 'terminal:resize',
  terminalClose: 'terminal:close',
  terminalRestart: 'terminal:restart',
  terminalWake: 'terminal:wake',
  terminalReplay: 'terminal:replay',
  terminalData: 'terminal:data',
  terminalChanged: 'terminal:changed',
  clipboardRead: 'clipboard:readText',
  clipboardWrite: 'clipboard:writeText',
  clipboardSaveImage: 'clipboard:saveImage',
  switchStatus: 'switch:status',
  switchProgress: 'switch:progress',
  switchPreview: 'switch:preview',
  switchStart: 'switch:start',
  switchCancel: 'switch:cancel',
  switchDismiss: 'switch:dismiss',
  switchDismissInterrupted: 'switch:dismissInterrupted',
  switchWorkInfo: 'switch:workInfo',
  switchProgressChanged: 'switch:progressChanged',
  switchStatusChanged: 'switch:statusChanged',
  gitStatus: 'git:status',
  gitLog: 'git:log',
  gitCommit: 'git:commit',
  gitDiff: 'git:diff',
  gitAction: 'git:action',
  gitBackupDir: 'git:backupDir',
  fileRoots: 'file:roots',
  fileList: 'file:list',
  fileSearch: 'file:search',
  fileRead: 'file:read',
  fileSave: 'file:save',
  fileStat: 'file:stat',
  fileReveal: 'file:reveal',
  todoSnapshot: 'todo:snapshot',
  todoAdd: 'todo:add',
  todoUpdate: 'todo:update',
  todoRemove: 'todo:remove',
  todoRestore: 'todo:restore',
  todoReorder: 'todo:reorder',
  todoRequeue: 'todo:requeue',
  todoClearDone: 'todo:clearDone',
  todoPreview: 'todo:preview',
  todoStart: 'todo:start',
  todoStop: 'todo:stop',
  todoOutput: 'todo:output',
  todoRevealLog: 'todo:revealLog',
  todoChanged: 'todo:changed',
  todoOutputBatch: 'todo:outputBatch',
  claudeState: 'claude:state',
  claudeAdd: 'claude:add',
  claudeRename: 'claude:rename',
  claudeRemove: 'claude:remove',
  claudeRefresh: 'claude:refresh',
  claudeLoginStart: 'claude:loginStart',
  claudeLogout: 'claude:logout',
  claudeSwitchPreview: 'claude:switchPreview',
  claudeSwitch: 'claude:switch',
  claudeOpenFolder: 'claude:openFolder',
  claudeProbeUsage: 'claude:probeUsage',
  claudeCheckInstall: 'claude:checkInstall',
  claudeInstallStart: 'claude:installStart',
  claudeChanged: 'claude:changed'
} as const

/** 화면으로 보내는 설정. 비밀번호는 암호문도 빼고 "저장됨" 여부만 담는다 */
export type PublicSettings = Omit<Settings, 'mysql' | 'backendDb'> & {
  mysql: Omit<Settings['mysql'], 'passwordEnc'> & { hasPassword: boolean }
  backendDb: Omit<Settings['backendDb'], 'passwordEnc'> & { hasPassword: boolean }
}
/** 화면이 바꿀 수 있는 설정. 비밀번호는 전용 IPC(setMysqlPassword, setBackendDbPassword)로만 바꾼다 */
export type SettingsPatch = DeepPartial<Omit<Settings, 'mysql' | 'backendDb'>> & {
  mysql?: Partial<Omit<Settings['mysql'], 'passwordEnc'>>
  backendDb?: Partial<Omit<Settings['backendDb'], 'passwordEnc'>>
}

export type ExplorerTarget = 'clientNotes' | 'clientDb'

export interface Api extends GitApi, FilesApi, TodoApi, ClaudeApi {
  getSettings(): Promise<PublicSettings>
  updateSettings(patch: SettingsPatch): Promise<PublicSettings>
  setMysqlPassword(plain: string): Promise<PublicSettings>
  /** 백엔드 DB 비밀번호를 암호화해 저장한다. '' 이면 지운다(프로젝트 기본값을 쓰게 된다). 다음에 백엔드를 시작할 때부터 적용된다 */
  setBackendDbPassword(plain: string): Promise<PublicSettings>
  detectTools(): Promise<Settings['tools']>
  pickFolder(current: string): Promise<string | null>
  isSystemDark(): Promise<boolean>
  onSystemDarkChanged(cb: (dark: boolean) => void): () => void
  listClients(): Promise<ClientSummary[]>
  registerClient(name: string, profile: ClientProfile): Promise<ClientSummary>
  createClient(name: string, profile: ClientProfile): Promise<ClientSummary>
  setFavorite(name: string, favorite: boolean): Promise<ClientSummary>
  /** 등록 해제: 개발환경.md 만 휴지통으로. 그 업체의 서버가 떠 있으면 먼저 종료한다. */
  unregisterClient(name: string): Promise<ClientSummary>
  /** 업체 삭제: 옵시디언의 업체 폴더를 휴지통으로. DB 덤프 폴더는 그대로 둔다. */
  removeClient(name: string): Promise<void>
  selectClient(name: string): Promise<void>
  getSelectedClient(): Promise<string>
  /** 그 업체가 실제로 쓸 로컬 DB 덤프 폴더와 .sql 파일 수, 원본 폴더의 연결·변경 상태, 가져오기 진행 */
  dumpFolderInfo(client: string): Promise<DumpFolderInfo>
  /** 원본 폴더의 .sql 을 로컬 덤프 폴더로 가져오기 시작한다(끝나기를 기다리지 않는다). 시작할 수 없으면 던진다 */
  startDumpImport(client: string): Promise<DumpImportProgress>
  /** 진행 중인 가져오기를 취소한다. 진행 중이 아니면 false */
  cancelDumpImport(client: string): Promise<boolean>
  /** 업체별 진행 중이거나 마지막으로 끝난 가져오기 */
  dumpImportSnapshot(): Promise<DumpImportProgress[]>
  onDumpImport(cb: (progress: DumpImportProgress) => void): () => void
  readNote(client: string, file: string): Promise<NoteContent>
  writeNote(client: string, file: string, text: string, expectedMtimeMs: number | null): Promise<NoteContent>
  toggleCheckbox(client: string, file: string, line: number, expectedLine: string, checked: boolean): Promise<NoteContent>
  /** 그 폴더(git 저장소)의 브랜치 후보. 로컬에 있는 정보만 읽는다. 저장소가 아니면 던진다. */
  listBranches(repoPath: string): Promise<BranchOption[]>
  openInExplorer(target: ExplorerTarget, client: string): Promise<void>
  openExternal(url: string): Promise<void>
  onClientsChanged(cb: () => void): () => void
  /** 저장소의 실제 현재 브랜치. 분리된 HEAD 면 '', 읽을 수 없으면 null */
  currentBranch(repoPath: string): Promise<string | null>
  serverSnapshot(): Promise<ServerSnapshot>
  serverLogs(service: ServiceId): Promise<LogLine[]>
  clearServerLogs(service: ServiceId): Promise<void>
  startServer(client: string, service: ServiceId): Promise<OpResult>
  stopServer(service: ServiceId): Promise<OpResult>
  startAllServers(client: string): Promise<AllResult>
  stopAllServers(): Promise<AllResult>
  /** 활성 업체의 서버를 다시 띄운다. 활성 업체가 없으면 null */
  restartActiveServers(): Promise<AllResult | null>
  onServerStatus(cb: (snapshot: ServerSnapshot) => void): () => void
  onServerLogs(cb: (batch: LogBatch) => void): () => void
  buildSnapshot(): Promise<BuildSnapshot>
  /** 한 서비스를 빌드한다. 빌드가 끝나면(성공·실패·중지) 그때의 상태로 끝난다. 성공하면 결과를 납품 폴더에 복사하고 그 폴더를 연다 */
  startBuild(client: string, service: ServiceId): Promise<BuildStatus>
  /**
   * 빌드 명령어가 있는 서비스를 동시에 빌드한다. 모두 끝나면 성공한 것들을 납품 폴더 하나에 모아 연다.
   * includeDb 면 zip 을 만들기 전에 현재 DB 를 납품 폴더의 db 폴더에 테이블별 .sql 로 내보낸다
   */
  startAllBuilds(client: string, includeDb: boolean): Promise<BuildSnapshot>
  stopBuild(service: ServiceId): Promise<OpResult>
  /** 그 서비스의 마지막 납품 폴더를 탐색기로 연다 */
  openBuildFolder(service: ServiceId): Promise<void>
  onBuildStatus(cb: (snapshot: BuildSnapshot) => void): () => void
  /** 열려 있는 터미널 전체(모든 업체) */
  listTerminals(): Promise<TerminalInfo[]>
  /** 새 터미널이 열릴 곳: where 쪽 저장소 폴더, 없으면 다른 쪽. 둘 다 못 쓰면 where 가 null 이고 이유가 problems 에 담긴다 */
  terminalPlan(client: string, where: TerminalWhere): Promise<LaunchPlan>
  /**
   * 그 업체의 저장소 폴더에서 새 터미널을 연다. 열 폴더가 없으면 어느 경로가 없는지 담아 던진다.
   * sub 를 주면 where 쪽 저장소의 그 하위 폴더(저장소 기준 상대 경로)에서 연다.
   */
  openTerminal(client: string, kind: TerminalKind, where: TerminalWhere, cols: number, rows: number, sub?: string): Promise<TerminalInfo>
  writeTerminal(id: string, data: string): void
  resizeTerminal(id: string, cols: number, rows: number): void
  /** 탭 닫기: 프로세스 트리를 종료하고 목록에서 뺀다 */
  closeTerminal(id: string): Promise<KillResult>
  /** 끝난(또는 떠 있는) 터미널을 같은 탭에서 다시 띄운다 */
  restartTerminal(id: string, cols: number, rows: number): Promise<TerminalInfo>
  /** 앱을 켤 때 되살린 "이어 열기 대기" 탭을 띄운다(저장된 대화를 --resume 으로 이어 연다). 이미 띄운 탭이면 그대로 돌려준다 */
  wakeTerminal(id: string, cols: number, rows: number): Promise<TerminalInfo>
  /** 보관 중인 최근 출력(화면이 터미널을 붙일 때) */
  terminalReplay(id: string): Promise<TerminalReplay>
  onTerminalData(cb: (chunk: TerminalChunk) => void): () => void
  onTerminalsChanged(cb: (list: TerminalInfo[]) => void): () => void
  readClipboard(): Promise<string>
  /** Windows 빌드 번호(예: 22631). 알 수 없으면 0. xterm 이 ConPTY 의 줄바꿈 방식에 맞추는 데 쓴다. */
  osBuild: number
  writeClipboard(text: string): Promise<void>
  /** 클립보드의 이미지를 임시 파일로 저장하고 경로와 미리보기를 돌려준다. 이미지가 없으면 null */
  saveClipboardImage(): Promise<PastedImage | null>
  /** 활성 업체, DB 에 넣은 덤프, 지난 실행에서 중단된 전환 */
  switchStatus(): Promise<SwitchStatus>
  /** 진행 중이거나 마지막으로 끝난 전환. 없으면 null */
  switchProgress(): Promise<SwitchProgress | null>
  /** 확인 창에 보여 줄 내용(브랜치, 수정 파일 수, 덤프, 종료될 터미널 수). 전환할 수 없으면 allowed 가 false */
  switchPreview(mode: SwitchMode, target: string): Promise<SwitchPreview>
  /** 전환(또는 DB 만 다시 넣기, 작업본 저장)을 시작한다. 끝나기를 기다리지 않는다. */
  startSwitch(req: SwitchRequest): Promise<SwitchProgress>
  /** 취소 요청. 지금 단계가 끝난 뒤 멈추고 되돌린다. 취소할 수 없는 구간이면 false */
  cancelSwitch(): Promise<boolean>
  /** 끝난 전환의 표시를 지운다 */
  dismissSwitch(): Promise<void>
  dismissInterrupted(): Promise<SwitchStatus>
  workCopyInfo(client: string): Promise<WorkCopyInfo>
  onSwitchProgress(cb: (progress: SwitchProgress) => void): () => void
  onSwitchStatus(cb: (status: SwitchStatus) => void): () => void
}
