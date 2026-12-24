import { app, clipboard } from 'electron'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { IPC, type PastedImage } from '@shared/ipc'
import {
  TERMINAL_KINDS, TERMINAL_WHERES, launchProblemText, launchWhere, planLaunch,
  type KillResult, type LaunchPlan, type TerminalInfo, type TerminalKind, type TerminalReplay, type TerminalWhere
} from '@shared/terminal'
import type { SettingsStore } from '../settingsStore'
import type { ProfileStore } from '../profileStore'
import type { LaunchOptions, TerminalManager } from '../terminalManager'
import type { ClaudeService } from '../claudeService'
import type { ClaudeContextWriter } from '../claudeContextFile'
import { resolveInRoot } from '../filePaths'
import { handle, listen } from './handle'
import { saveClipboardImage } from '../clipboardImage'

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** 터미널 관리자를 화면과 잇는다. 화면은 업체 이름과 위치만 보내고, 작업 폴더와 실행 명령어는 항상 프로필·설정에서 다시 읽는다. */
export function registerTerminalIpc(
  store: SettingsStore, profiles: ProfileStore, terminals: TerminalManager, claude: ClaudeService, context: ClaudeContextWriter
): void {
  const launchOptions = (cols: number, rows: number): LaunchOptions => {
    const t = store.load().terminal
    // 새로 띄우는 탭은 모두 현재 Claude 계정의 환경을 받는다(셸 탭 안에서 claude 를 쳐도 현재 계정이 된다)
    return { cols, rows, defaultShell: t.defaultShell === 'cmd' ? 'cmd' : 'powershell', claudeCommand: t.claudeCommand, ...claude.launchContext() }
  }

  /** 그 업체의 터미널을 어디서 열지: 프로필의 저장소 폴더 가운데 실제로 있는 곳 */
  const plan = (client: string, where: TerminalWhere): LaunchPlan => {
    if (!TERMINAL_WHERES.includes(where)) throw new Error('알 수 없는 위치입니다.')
    const found = profiles.list().find((c) => c.name === client)
    if (!found) throw new Error('업체 폴더를 찾지 못했습니다.')
    return planLaunch(found.profile, where, isDirectory)
  }

  handle(IPC.terminalList, (): TerminalInfo[] => terminals.list())

  handle(IPC.terminalPlan, (client: string, where: TerminalWhere): LaunchPlan => plan(String(client), where))

  handle(IPC.terminalOpen, async (client: string, kind: TerminalKind, where: TerminalWhere, cols: number, rows: number, sub?: string): Promise<TerminalInfo> => {
    if (!TERMINAL_KINDS.includes(kind)) throw new Error('알 수 없는 터미널 종류입니다.')
    if (typeof sub === 'string' && sub !== '') {
      // 파일 탭의 "이 폴더에서 터미널 열기": 고른 쪽 저장소 안의 폴더에서만 연다(다른 쪽으로 넘어가지 않는다)
      if (kind === 'claude') throw new Error('Claude 탭은 저장소 폴더에서만 엽니다.')
      const p = plan(String(client), where)
      if (p.where !== where) throw new Error(`터미널을 열 폴더가 없습니다. ${launchProblemText(p)}`)
      const cwd = resolveInRoot(p.cwd, sub)
      if (!isDirectory(cwd)) throw new Error(`폴더를 찾지 못했습니다: ${cwd}`)
      return terminals.create({ client, kind, cwd, where, addDir: '', ...launchOptions(cols, rows) })
    }
    // 화면이 보낸 위치는 쓰지 않는다(예전의 위치 선택은 없어졌다). Claude 도 셸도 백엔드에서 시작하고, 한쪽만 있으면 있는 쪽에서 연다.
    // Claude 는 다른 쪽(프론트엔드)을 --add-dir 로 붙인다.
    const p = plan(String(client), launchWhere(kind))
    // 열 폴더가 없으면 홈 폴더에서 조용히 열지 않고 어느 경로가 없는지 알린다
    if (p.where === null) throw new Error(`터미널을 열 폴더가 없습니다. ${launchProblemText(p)}`)
    const addDir = kind === 'claude' ? p.other : ''
    // Claude 탭: 지금 업체의 작업 환경 글을 새로 써서 넘긴다(폴더 메모리에 남은 다른 업체의 짝 저장소가 섞이지 않게)
    const contextFile = kind === 'claude' ? await context(String(client)) : ''
    // 그 업체의 옵시디언 노트 폴더(작업기록 포함)도 함께 붙인다
    const notesDir = kind === 'claude' ? context.notesDir(String(client)) : ''
    return terminals.create({ client, kind, cwd: p.cwd, where: p.where, addDir, ...launchOptions(cols, rows), contextFile, notesDir })
  })

  handle(IPC.terminalClose, (id: string): Promise<KillResult> => terminals.close(String(id)))
  handle(IPC.terminalRestart, async (id: string, cols: number, rows: number): Promise<TerminalInfo> => {
    // 다시 시작할 때도 글을 새로 쓴다(그 사이 프로필이나 브랜치가 달라졌을 수 있다)
    const tab = terminals.list().find((t) => t.id === String(id))
    const contextFile = tab && tab.kind === 'claude' ? await context(tab.client) : ''
    const notesDir = tab && tab.kind === 'claude' ? context.notesDir(tab.client) : ''
    return terminals.restart(String(id), { ...launchOptions(cols, rows), contextFile, notesDir })
  })
  handle(IPC.terminalWake, async (id: string, cols: number, rows: number): Promise<TerminalInfo> => {
    // 되살린 탭이 처음 화면에 보일 때: 저장된 계정이 아니라 지금의 현재 계정 환경으로, 업체 정보 글을 새로 써서 이어 연다
    const tab = terminals.list().find((t) => t.id === String(id))
    if (!tab) throw new Error('터미널을 찾지 못했습니다.')
    if (tab.state !== 'waiting') return tab
    const contextFile = await context(tab.client)
    return terminals.wake(tab.id, { ...launchOptions(cols, rows), contextFile, notesDir: context.notesDir(tab.client) })
  })
  handle(IPC.terminalReplay,(id: string): TerminalReplay => terminals.replay(String(id)))

  listen(IPC.terminalWrite, (id: string, data: string) => {
    if (typeof id === 'string' && typeof data === 'string') terminals.write(id, data)
  })
  listen(IPC.terminalResize, (id: string, cols: number, rows: number) => {
    if (typeof id === 'string') terminals.resize(id, Number(cols), Number(rows))
  })

  handle(IPC.clipboardRead, (): Promise<string> => clipboard.readText())
  handle(IPC.clipboardWrite, (text: string): Promise<void> => clipboard.writeText(String(text)))
  handle(IPC.clipboardSaveImage, (): Promise<PastedImage | null> => saveClipboardImage(join(app.getPath('temp'), 'kiri-ide-paste')))
}
