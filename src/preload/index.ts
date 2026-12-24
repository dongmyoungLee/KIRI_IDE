import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type Api } from '@shared/ipc'
import type { LogBatch, ServerSnapshot } from '@shared/server'
import type { BuildSnapshot } from '@shared/build'
import type { DumpImportProgress } from '@shared/dumpImport'
import type { TerminalChunk, TerminalInfo } from '@shared/terminal'
import type { SwitchProgress, SwitchStatus } from '@shared/switch'
import type { TodoOutputBatch, TodoSnapshot } from '@shared/todo'
import type { ClaudeState } from '@shared/claudeAccount'

/** "10.0.22631" 같은 시스템 버전에서 빌드 번호만 뽑는다 */
function osBuild(): number {
  try {
    const build = Number(process.getSystemVersion().split('.')[2])
    return Number.isInteger(build) && build > 0 ? build : 0
  } catch (e: unknown) {
    console.error('Windows 빌드 번호를 읽지 못했습니다', e)
    return 0
  }
}

const api: Api = {
  getSettings: () => ipcRenderer.invoke(IPC.settingsGet),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.settingsUpdate, patch),
  setMysqlPassword: (plain) => ipcRenderer.invoke(IPC.mysqlPasswordSet, plain),
  setBackendDbPassword: (plain) => ipcRenderer.invoke(IPC.backendDbPasswordSet, plain),
  detectTools: () => ipcRenderer.invoke(IPC.toolsDetect),
  pickFolder: (current) => ipcRenderer.invoke(IPC.pickFolder, current),
  isSystemDark: () => ipcRenderer.invoke(IPC.systemDark),
  onSystemDarkChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, dark: boolean): void => cb(dark)
    ipcRenderer.on(IPC.systemDarkChanged, listener)
    return () => ipcRenderer.removeListener(IPC.systemDarkChanged, listener)
  },
  listClients: () => ipcRenderer.invoke(IPC.clientsList),
  registerClient: (name, profile) => ipcRenderer.invoke(IPC.clientsRegister, name, profile),
  createClient: (name, profile) => ipcRenderer.invoke(IPC.clientsCreate, name, profile),
  setFavorite: (name, favorite) => ipcRenderer.invoke(IPC.clientsSetFavorite, name, favorite),
  unregisterClient: (name) => ipcRenderer.invoke(IPC.clientsUnregister, name),
  removeClient: (name) => ipcRenderer.invoke(IPC.clientsRemove, name),
  selectClient: (name) => ipcRenderer.invoke(IPC.clientsSelect, name),
  getSelectedClient: () => ipcRenderer.invoke(IPC.clientsGetSelected),
  dumpFolderInfo: (client) => ipcRenderer.invoke(IPC.clientsDumpInfo, client),
  startDumpImport: (client) => ipcRenderer.invoke(IPC.dumpImportStart, client),
  cancelDumpImport: (client) => ipcRenderer.invoke(IPC.dumpImportCancel, client),
  dumpImportSnapshot: () => ipcRenderer.invoke(IPC.dumpImportSnapshot),
  onDumpImport: (cb) => {
    const listener = (_e: IpcRendererEvent, progress: DumpImportProgress): void => cb(progress)
    ipcRenderer.on(IPC.dumpImportChanged, listener)
    return () => ipcRenderer.removeListener(IPC.dumpImportChanged, listener)
  },
  readNote: (client, file) => ipcRenderer.invoke(IPC.noteRead, client, file),
  writeNote: (client, file, text, expectedMtimeMs) => ipcRenderer.invoke(IPC.noteWrite, client, file, text, expectedMtimeMs),
  toggleCheckbox: (client, file, line, expectedLine, checked) =>
    ipcRenderer.invoke(IPC.noteToggleCheckbox, client, file, line, expectedLine, checked),
  listBranches: (repoPath) => ipcRenderer.invoke(IPC.gitListBranches, repoPath),
  openInExplorer: (target, client) => ipcRenderer.invoke(IPC.shellOpenInExplorer, target, client),
  openExternal: (url) => ipcRenderer.invoke(IPC.shellOpenExternal, url),
  onClientsChanged: (cb) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.clientsChanged, listener)
    return () => ipcRenderer.removeListener(IPC.clientsChanged, listener)
  },
  currentBranch: (repoPath) => ipcRenderer.invoke(IPC.gitCurrentBranch, repoPath),
  serverSnapshot: () => ipcRenderer.invoke(IPC.serverSnapshot),
  serverLogs: (service) => ipcRenderer.invoke(IPC.serverLogs, service),
  clearServerLogs: (service) => ipcRenderer.invoke(IPC.serverClearLogs, service),
  startServer: (client, service) => ipcRenderer.invoke(IPC.serverStart, client, service),
  stopServer: (service) => ipcRenderer.invoke(IPC.serverStop, service),
  startAllServers: (client) => ipcRenderer.invoke(IPC.serverStartAll, client),
  stopAllServers: () => ipcRenderer.invoke(IPC.serverStopAll),
  restartActiveServers: () => ipcRenderer.invoke(IPC.serverRestartActive),
  onServerStatus: (cb) => {
    const listener = (_e: IpcRendererEvent, snapshot: ServerSnapshot): void => cb(snapshot)
    ipcRenderer.on(IPC.serverStatusChanged, listener)
    return () => ipcRenderer.removeListener(IPC.serverStatusChanged, listener)
  },
  onServerLogs: (cb) => {
    const listener = (_e: IpcRendererEvent, batch: LogBatch): void => cb(batch)
    ipcRenderer.on(IPC.serverLogBatch, listener)
    return () => ipcRenderer.removeListener(IPC.serverLogBatch, listener)
  },
  buildSnapshot: () => ipcRenderer.invoke(IPC.buildSnapshot),
  startBuild: (client, service) => ipcRenderer.invoke(IPC.buildStart, client, service),
  startAllBuilds: (client, includeDb) => ipcRenderer.invoke(IPC.buildStartAll, client, includeDb),
  stopBuild: (service) => ipcRenderer.invoke(IPC.buildStop, service),
  openBuildFolder: (service) => ipcRenderer.invoke(IPC.buildOpenFolder, service),
  onBuildStatus: (cb) => {
    const listener = (_e: IpcRendererEvent, snapshot: BuildSnapshot): void => cb(snapshot)
    ipcRenderer.on(IPC.buildStatusChanged, listener)
    return () => ipcRenderer.removeListener(IPC.buildStatusChanged, listener)
  },
  listTerminals: () => ipcRenderer.invoke(IPC.terminalList),
  terminalPlan: (client, where) => ipcRenderer.invoke(IPC.terminalPlan, client, where),
  openTerminal: (client, kind, where, cols, rows, sub) => ipcRenderer.invoke(IPC.terminalOpen, client, kind, where, cols, rows, sub ?? ''),
  writeTerminal: (id, data) => ipcRenderer.send(IPC.terminalWrite, id, data),
  resizeTerminal: (id, cols, rows) => ipcRenderer.send(IPC.terminalResize, id, cols, rows),
  closeTerminal: (id) => ipcRenderer.invoke(IPC.terminalClose, id),
  restartTerminal: (id, cols, rows) => ipcRenderer.invoke(IPC.terminalRestart, id, cols, rows),
  wakeTerminal: (id, cols, rows) => ipcRenderer.invoke(IPC.terminalWake, id, cols, rows),
  terminalReplay: (id) => ipcRenderer.invoke(IPC.terminalReplay, id),
  onTerminalData: (cb) => {
    const listener = (_e: IpcRendererEvent, chunk: TerminalChunk): void => cb(chunk)
    ipcRenderer.on(IPC.terminalData, listener)
    return () => ipcRenderer.removeListener(IPC.terminalData, listener)
  },
  onTerminalsChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, list: TerminalInfo[]): void => cb(list)
    ipcRenderer.on(IPC.terminalChanged, listener)
    return () => ipcRenderer.removeListener(IPC.terminalChanged, listener)
  },
  readClipboard: () => ipcRenderer.invoke(IPC.clipboardRead),
  writeClipboard: (text) => ipcRenderer.invoke(IPC.clipboardWrite, text),
  saveClipboardImage: () => ipcRenderer.invoke(IPC.clipboardSaveImage),
  switchStatus: () => ipcRenderer.invoke(IPC.switchStatus),
  switchProgress: () => ipcRenderer.invoke(IPC.switchProgress),
  switchPreview: (mode, target) => ipcRenderer.invoke(IPC.switchPreview, mode, target),
  startSwitch: (req) => ipcRenderer.invoke(IPC.switchStart, req),
  cancelSwitch: () => ipcRenderer.invoke(IPC.switchCancel),
  dismissSwitch: () => ipcRenderer.invoke(IPC.switchDismiss),
  dismissInterrupted: () => ipcRenderer.invoke(IPC.switchDismissInterrupted),
  workCopyInfo: (client) => ipcRenderer.invoke(IPC.switchWorkInfo, client),
  onSwitchProgress: (cb) => {
    const listener = (_e: IpcRendererEvent, progress: SwitchProgress): void => cb(progress)
    ipcRenderer.on(IPC.switchProgressChanged, listener)
    return () => ipcRenderer.removeListener(IPC.switchProgressChanged, listener)
  },
  onSwitchStatus: (cb) => {
    const listener = (_e: IpcRendererEvent, status: SwitchStatus): void => cb(status)
    ipcRenderer.on(IPC.switchStatusChanged, listener)
    return () => ipcRenderer.removeListener(IPC.switchStatusChanged, listener)
  },
  gitStatus: (client, service) => ipcRenderer.invoke(IPC.gitStatus, client, service),
  gitLog: (client, service, limit) => ipcRenderer.invoke(IPC.gitLog, client, service, limit),
  gitCommit: (client, service, hash) => ipcRenderer.invoke(IPC.gitCommit, client, service, hash),
  gitDiff: (client, service, target) => ipcRenderer.invoke(IPC.gitDiff, client, service, target),
  gitAction: (client, service, action) => ipcRenderer.invoke(IPC.gitAction, client, service, action),
  gitBackupDir: (client) => ipcRenderer.invoke(IPC.gitBackupDir, client),
  fileRoots: (client) => ipcRenderer.invoke(IPC.fileRoots, client),
  fileList: (client, root, dir) => ipcRenderer.invoke(IPC.fileList, client, root, dir),
  fileSearch: (client, query) => ipcRenderer.invoke(IPC.fileSearch, client, query),
  fileRead: (client, root, path) => ipcRenderer.invoke(IPC.fileRead, client, root, path),
  fileSave: (client, root, path, req) => ipcRenderer.invoke(IPC.fileSave, client, root, path, req),
  fileStat: (client, root, paths) => ipcRenderer.invoke(IPC.fileStat, client, root, paths),
  fileReveal: (client, root, path) => ipcRenderer.invoke(IPC.fileReveal, client, root, path),
  todoSnapshot: () => ipcRenderer.invoke(IPC.todoSnapshot),
  todoAdd: (client, prompt) => ipcRenderer.invoke(IPC.todoAdd, client, prompt),
  todoUpdate: (id, patch) => ipcRenderer.invoke(IPC.todoUpdate, id, patch),
  todoRemove: (id) => ipcRenderer.invoke(IPC.todoRemove, id),
  todoRestore: (item, index) => ipcRenderer.invoke(IPC.todoRestore, item, index),
  todoReorder: (id, toIndex) => ipcRenderer.invoke(IPC.todoReorder, id, toIndex),
  todoRequeue: (id) => ipcRenderer.invoke(IPC.todoRequeue, id),
  todoClearDone: () => ipcRenderer.invoke(IPC.todoClearDone),
  todoPreview: (ids) => ipcRenderer.invoke(IPC.todoPreview, ids),
  todoStart: (ids) => ipcRenderer.invoke(IPC.todoStart, ids),
  todoStop: (mode) => ipcRenderer.invoke(IPC.todoStop, mode),
  todoOutput: (id) => ipcRenderer.invoke(IPC.todoOutput, id),
  todoRevealLog: (id) => ipcRenderer.invoke(IPC.todoRevealLog, id),
  onTodoChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, snapshot: TodoSnapshot): void => cb(snapshot)
    ipcRenderer.on(IPC.todoChanged, listener)
    return () => ipcRenderer.removeListener(IPC.todoChanged, listener)
  },
  onTodoOutput: (cb) => {
    const listener = (_e: IpcRendererEvent, batch: TodoOutputBatch): void => cb(batch)
    ipcRenderer.on(IPC.todoOutputBatch, listener)
    return () => ipcRenderer.removeListener(IPC.todoOutputBatch, listener)
  },
  claudeState: () => ipcRenderer.invoke(IPC.claudeState),
  claudeAddAccount: (name) => ipcRenderer.invoke(IPC.claudeAdd, name),
  claudeRenameAccount: (id, name) => ipcRenderer.invoke(IPC.claudeRename, id, name),
  claudeRemoveAccount: (id) => ipcRenderer.invoke(IPC.claudeRemove, id),
  claudeRefresh: (id) => ipcRenderer.invoke(IPC.claudeRefresh, id),
  claudeLoginStart: (id, email, cols, rows) => ipcRenderer.invoke(IPC.claudeLoginStart, id, email, cols, rows),
  claudeLogout: (id) => ipcRenderer.invoke(IPC.claudeLogout, id),
  claudeSwitchPreview: (id) => ipcRenderer.invoke(IPC.claudeSwitchPreview, id),
  claudeSwitch: (id, mode) => ipcRenderer.invoke(IPC.claudeSwitch, id, mode),
  claudeOpenFolder: (id) => ipcRenderer.invoke(IPC.claudeOpenFolder, id),
  claudeProbeUsage: (id) => ipcRenderer.invoke(IPC.claudeProbeUsage, id),
  claudeCheckInstall: () => ipcRenderer.invoke(IPC.claudeCheckInstall),
  claudeInstallStart: (cols, rows) => ipcRenderer.invoke(IPC.claudeInstallStart, cols, rows),
  onClaudeChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, state: ClaudeState): void => cb(state)
    ipcRenderer.on(IPC.claudeChanged, listener)
    return () => ipcRenderer.removeListener(IPC.claudeChanged, listener)
  },
  osBuild: osBuild()
}
contextBridge.exposeInMainWorld('api', api)
