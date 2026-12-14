import { app, BrowserWindow, nativeTheme, Notification, shell } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { defaultDirsPatch } from './clientData'
import { migrateClientData } from './migrateClientData'
import { SettingsStore } from './settingsStore'
import { StateStore } from './stateStore'
import { registerIpc } from './ipcHandlers'
import { detectTools } from './toolPaths'
import { ServerRunner } from './serverRunner'
import { NO_EXTRA_ENV, backendDbEnv } from './backendDbEnv'
import { decryptSecret } from './secret'
import { TerminalManager } from './terminalManager'
import { IPC } from '@shared/ipc'
import { migrateUserData } from './migrateUserData'
import { registerAppId } from './registerAppId'
import { progressTitle, type SwitchProgress } from '@shared/switch'
import { finishText, type TodoRun } from '@shared/todo'
import type { AppIpc } from './ipcHandlers'

// 개발 실행은 식별자를 따로 쓴다(작업 표시줄이 식별자별로 아이콘을 기억하므로 설치본과 섞이지 않게)
const APP_ID = app.isPackaged ? 'com.kiri.ide' : 'com.kiri.ide.local'

/**
 * 앱과 함께 배포하는 파일. 설치본은 설치 폴더의 resources 아래(electron-builder 의 extraResources: asar 밖이라 윈도우 셸도 읽는다),
 * 개발 실행은 프로젝트 폴더의 원래 자리
 */
function bundledFile(name: string, devPath: string): string {
  return app.isPackaged ? join(process.resourcesPath, name) : join(app.getAppPath(), devPath)
}
const ICON_PATH = bundledFile('icon.ico', join('build', 'icon.ico'))
const STATUSLINE_SCRIPT = bundledFile('claude-statusline.cjs', join('resources', 'claude-statusline.cjs'))


// 앱 이름과 설정 폴더. 테스트용으로 --user-data-dir 을 준 경우에는 그 폴더를 그대로 쓴다.
app.setName('KIRI IDE')
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_ID)
  // 개발 실행에서는 알림이 "Electron" 으로 나오므로 표시 이름을 직접 등록한다(설치본은 바로가기가 대신한다)
  if (!app.isPackaged) registerAppId(APP_ID, 'KIRI IDE', ICON_PATH)
}
if (!app.commandLine.hasSwitch('user-data-dir')) {
  try {
    const appData = app.getPath('appData')
    const userData = join(appData, 'kiri-ide')
    migrateUserData(join(appData, 'si-ide'), userData)
    app.setPath('userData', userData)
  } catch (e: unknown) {
    console.error('설정 폴더를 정하지 못했습니다', e)
  }
}

/** 창 버튼(최소/최대/닫기) 아이콘 색. nativeTheme.themeSource 가 설정값과 맞춰져 있으므로 shouldUseDarkColors 가 화면 테마와 일치한다. */
function overlaySymbolColor(): string {
  return nativeTheme.shouldUseDarkColors ? '#EDEDEF' : '#18181B'
}

let mainWindow: BrowserWindow | null = null

/** 화면이 살아 있을 때만 보낸다 */
function sendToWindow(channel: string, payload: unknown): void {
  try {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send(channel, payload)
  } catch (e: unknown) {
    console.error(`화면으로 보내지 못했습니다(${channel})`, e)
  }
}

/** 설정 저장소. 앱이 준비된 뒤(start) 생긴다 */
let settingsStore: SettingsStore | null = null

const runner = new ServerRunner({
  onStatus: (snapshot) => sendToWindow(IPC.serverStatusChanged, snapshot),
  onLogs: (batch) => sendToWindow(IPC.serverLogBatch, batch),
  // 백엔드를 띄울 때마다 저장된 DB 비밀번호를 그때 복호화해 환경 변수로 넘긴다(평문은 보관하지 않는다)
  backendEnv: () => (settingsStore ? backendDbEnv(settingsStore.load().backendDb, decryptSecret) : NO_EXTRA_ENV)
})

/** 전환이 끝났는데 창을 보고 있지 않으면 윈도우 알림으로 알린다 */
function notifySwitchDone(progress: SwitchProgress): void {
  if (progress.mode !== 'switch' || progress.phase !== 'done') return
  // 할 일 대기열이 스스로 한 전환은 알리지 않는다(대기열이 끝났을 때 한 번만 알린다)
  if (todos?.runner.busy === true) return
  // 본문은 화면의 진행 띠와 같은 문구다: "B업체 세팅 완료 (12초)"
  notify(progressTitle(progress))
}

/** 대기열이 끝났거나 실패로 멈췄는데 창을 보고 있지 않으면 윈도우 알림으로 알린다 */
function notifyTodoDone(run: TodoRun): void {
  // "지금 중단"은 사용자가 화면에서 직접 누른 것이므로 알리지 않는다
  if (run.phase === 'running' || (run.phase === 'stopped' && run.stop === 'now')) return
  notify(finishText(run))
}

function notify(body: string): void {
  try {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFocused() || !Notification.isSupported()) return
    const win = mainWindow
    const note = new Notification({ title: 'KIRI IDE', body })
    note.on('click', () => {
      if (win.isDestroyed()) return
      if (win.isMinimized()) win.restore()
      win.focus()
    })
    note.show()
  } catch (e: unknown) {
    console.error('알림을 띄우지 못했습니다', e)
  }
}

/** 할 일 대기열. 창을 만들 때 생긴다. */
let todos: AppIpc | null = null

/** 터미널 관리자. 4단계의 스위치 지휘자가 killByClient / countByClient / killAll 을 쓴다. */
const terminals = new TerminalManager({
  onData: (chunk) => sendToWindow(IPC.terminalData, chunk),
  onChange: (list) => {
    sendToWindow(IPC.terminalChanged, list)
    // 열려 있는 Claude 탭을 바뀔 때마다 저장한다(앱을 다시 켜면 되살린다)
    todos?.tabs.sync(list)
  }
})

function createWindow(store: SettingsStore, state: StateStore): void {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 680,
    show: false,
    title: 'KIRI IDE',
    icon: ICON_PATH,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0A0A0B' : '#F4F4F5',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: overlaySymbolColor(), height: 44 },
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: true }
  })
  mainWindow = win
  // 작업 표시줄 아이콘: 개발 실행(electron.exe)에서도 Electron 기본 아이콘 대신 앱 아이콘이 나오게 창에 직접 알려 준다
  if (process.platform === 'win32') {
    try {
      const ico = ICON_PATH
      win.setIcon(ico)
      win.setAppDetails({ appId: APP_ID, appIconPath: ico, appIconIndex: 0, relaunchDisplayName: 'KIRI IDE' })
    } catch (e: unknown) {
      console.error('작업 표시줄 아이콘을 지정하지 못했습니다', e)
    }
  }
  win.on('closed', () => { if (mainWindow === win) mainWindow = null })
  todos = registerIpc(
    store, state, runner, terminals, win,
    { send: sendToWindow, onFinish: notifySwitchDone },
    { send: sendToWindow, onFinish: notifyTodoDone, fallbackDir: app.getPath('userData') },
    { send: sendToWindow, userData: app.getPath('userData'), scriptSource: STATUSLINE_SCRIPT }
  )
  // 화면이 새 창을 열거나 다른 주소로 이동하지 못하게 막는다(외부 링크는 IPC openExternal 로만 연다)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault()
  })
  nativeTheme.on('updated', () => {
    if (win.isDestroyed()) return
    try {
      win.setTitleBarOverlay({ symbolColor: overlaySymbolColor() })
    } catch (e: unknown) {
      console.error('창 버튼 색을 바꾸지 못했습니다', e)
    }
  })
  win.once('ready-to-show', () => win.show())
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

/**
 * 데이터 폴더·업체 폴더가 비어 있으면(처음 설치한 사람) 기본 위치를 적어 둔다: 문서\KIRI IDE, 그 아래 clients.
 * 이미 적힌 값은 건드리지 않는다. 업체 폴더는 사이드바가 바로 읽으므로 지금 만들고, 나머지는 쓸 때 만든다.
 */
function fillDefaultDirs(store: SettingsStore): void {
  try {
    const patch = defaultDirsPatch(store.load(), app.getPath('documents'))
    if (!patch) return
    const next = store.update(patch)
    if (patch.obsidianClientsDir !== undefined) mkdirSync(next.obsidianClientsDir, { recursive: true })
  } catch (e: unknown) {
    console.error('기본 데이터 폴더를 정하지 못했습니다(설정에서 직접 지정할 수 있습니다)', e)
  }
}

/** 예전 배치(builds·discarded·claude-context)의 업체 자료를 업체 폴더로 옮긴다. 오래 걸려도 창은 띄운다 */
const MIGRATE_WAIT_MS = 5000
async function moveClientData(store: SettingsStore): Promise<void> {
  try {
    const job = migrateClientData(store.load().dataDir, app.getPath('userData'), { trash: (path) => shell.trashItem(path) })
      .then((r) => {
        if (r.failed.length > 0) console.error(`업체 폴더로 옮기지 못한 항목 ${r.failed.length}개(예전 위치에 그대로 있습니다)`, r.failed)
      })
    await Promise.race([job, new Promise<void>((resolve) => setTimeout(resolve, MIGRATE_WAIT_MS))])
  } catch (e: unknown) {
    console.error('업체 자료를 업체 폴더로 옮기지 못했습니다', e)
  }
}

async function start(): Promise<void> {
  const store = new SettingsStore(join(app.getPath('userData'), 'settings.json'))
  settingsStore = store
  fillDefaultDirs(store)
  await moveClientData(store)
  const settings = store.load()
  nativeTheme.themeSource = settings.theme
  if (settings.tools.git === '') {
    try {
      store.update({ tools: detectTools() })
    } catch (e: unknown) {
      console.error('실행 파일 자동 탐지 결과를 저장하지 못했습니다', e)
    }
  }
  createWindow(store, new StateStore(join(app.getPath('userData'), 'state.json')))
}

app.whenReady().then(start).catch((e: unknown) => { console.error(e); app.quit() })
app.on('window-all-closed', () => app.quit())

// 앱이 끝나기 전에 띄운 서버와 터미널의 프로세스 트리를 모두 정리한다. 고아 프로세스가 남으면 다음 실행 때 포트 충돌이 난다.
const QUIT_TIMEOUT_MS = 12000
let cleaned = false
app.on('before-quit', (e) => {
  if (cleaned) return
  e.preventDefault()
  cleaned = true
  // 이 뒤로 터미널을 정리해도 저장된 Claude 탭 목록은 그대로 둔다(다음에 켤 때 되살린다)
  todos?.tabs.freeze()
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, QUIT_TIMEOUT_MS))
  // 할 일 대기열을 먼저 멈춘다: 실행 중인 Claude 프로세스 트리를 종료하고, 대기열이 걸어 둔 전환이 있으면 끝나기를 기다린다
  const stopTodos = todos ? todos.runner.dispose() : Promise.resolve()
  // 돌고 있는 사용량 확인 실행(화면 없는 Claude)도 프로세스 트리째 끝낸다
  const stopProbes = todos ? todos.claude.stopProbes() : Promise.resolve()
  const stopBuilds = todos ? todos.builds.dispose() : Promise.resolve()
  // 덤프 가져오기를 취소하고 임시 폴더를 지운다(기존 로컬 덤프는 그대로)
  const stopDumps = todos ? todos.dumps.dispose() : Promise.resolve()
  void Promise.race([Promise.all([stopTodos, stopProbes, stopBuilds, stopDumps, runner.dispose(), terminals.dispose()]), timeout])
    .catch((err: unknown) => console.error('서버와 터미널을 정리하지 못했습니다', err))
    .finally(() => {
      todos?.runner.killSync()
      todos?.claude.killSync()
      todos?.builds.killAllSync()
      runner.killAllSync()
      terminals.killAllSync()
      app.quit()
    })
})
// 위 경로를 거치지 못하고 끝나는 경우(예외 종료 등)의 마지막 안전망
process.on('exit', () => {
  todos?.runner.killSync()
  todos?.claude.killSync()
  todos?.builds.killAllSync()
  runner.killAllSync()
  terminals.killAllSync()
})
