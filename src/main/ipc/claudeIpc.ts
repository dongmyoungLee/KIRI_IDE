import { shell } from 'electron'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { IPC } from '@shared/ipc'
import {
  CLAUDE_AUTH_CLIENT, planAccountSwitch, switchNote,
  type ClaudeAddResult, type ClaudeProbeResult, type ClaudeState, type ClaudeSwitchMode, type ClaudeSwitchPreview, type ClaudeSwitchResult
} from '@shared/claudeAccount'
import { installCommand, installInput } from '@shared/claudeInstall'
import { terminalEnv, type TerminalInfo } from '@shared/terminal'
import type { SettingsStore } from '../settingsStore'
import type { TerminalManager } from '../terminalManager'
import type { ClaudeService } from '../claudeService'
import type { ClaudeContextWriter } from '../claudeContextFile'
import { handle } from './handle'

export interface ClaudeGate {
  /** 계정을 바꿀 수 없는 이유(할 일 실행 중, 업체 전환 중). 바꿀 수 있으면 '' */
  blocked(): string
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Claude 계정(목록, 로그인, 전환)을 화면과 잇는다. 화면은 계정 id 만 보내고 폴더와 명령은 항상 메인이 정한다. */
export function registerClaudeIpc(
  store: SettingsStore, claude: ClaudeService, terminals: TerminalManager, gate: ClaudeGate, clientContext: ClaudeContextWriter
): void {
  function preview(id: string): ClaudeSwitchPreview {
    const state = claude.state()
    const target = state.accounts.find((a) => a.id === id)
    const plan = planAccountSwitch(terminals.list(), id)
    const out: ClaudeSwitchPreview = {
      allowed: false, reason: '', target: id, name: target?.name ?? '', tabs: plan.reopen.length, fixed: plan.fixed.length,
      loggedIn: target?.auth ? (target.auth.state === 'error' ? null : target.auth.state === 'in') : null
    }
    if (!target) return { ...out, reason: '계정을 찾지 못했습니다.' }
    if (state.active === id) return { ...out, reason: '이미 현재 계정입니다.' }
    const blocked = gate.blocked()
    if (blocked !== '') return { ...out, reason: blocked }
    return { ...out, allowed: true }
  }

  /**
   * 현재 계정을 바꾼다. reopen 이면 열려 있는 Claude 탭(모든 업체)의 프로세스를 끝내고,
   * 같은 탭 자리·같은 폴더·같은 --add-dir 로 그 탭의 세션을 새 계정 환경에서 이어 연다. 셸 탭과 세션 ID 를 모르는 탭은 건드리지 않는다.
   */
  async function switchTo(id: string, mode: ClaudeSwitchMode): Promise<ClaudeSwitchResult> {
    const pv = preview(id)
    if (!pv.allowed) throw new Error(pv.reason)
    const plan = planAccountSwitch(terminals.list(), id)
    const account = claude.setActive(id)
    const failed: string[] = []
    let reopened = 0
    if (mode === 'reopen') {
      const t = store.load().terminal
      const context = claude.launchContext(account)
      const all = terminals.list()
      await Promise.all(plan.reopen.map(async (tabId) => {
        const tab = all.find((x) => x.id === tabId)
        if (!tab) return
        try {
          // 이어 열 때도 그 탭이 속한 업체의 작업 환경 글을 새로 써서 넘긴다
          const contextFile = await clientContext(tab.client)
          await terminals.restart(
            tabId,
            { cols: 0, rows: 0, defaultShell: t.defaultShell === 'cmd' ? 'cmd' : 'powershell', claudeCommand: t.claudeCommand, ...context, contextFile, notesDir: clientContext.notesDir(tab.client) },
            { session: claude.resumeMode(account, tab.sessionId), note: switchNote(account.name), keepSize: true }
          )
          reopened++
        } catch (e: unknown) {
          console.error(`Claude 탭을 다시 열지 못했습니다(${tabId})`, e)
          failed.push(`${tab.client} · ${tab.title}: ${message(e)}`)
        }
      }))
    }
    return { state: claude.state(), reopened, failed }
  }

  handle(IPC.claudeState, (): ClaudeState => claude.state())
  handle(IPC.claudeAdd, (name: string): ClaudeAddResult => claude.add(String(name)))
  handle(IPC.claudeRename, (id: string, name: string): ClaudeState => {
    claude.rename(String(id), String(name))
    return claude.state()
  })
  handle(IPC.claudeRemove, (id: string): ClaudeState => {
    claude.remove(String(id))
    return claude.state()
  })
  handle(IPC.claudeRefresh, async (id: string | null): Promise<ClaudeState> => {
    await claude.refresh(typeof id === 'string' ? id : null)
    return claude.state()
  })
  handle(IPC.claudeLoginStart, (id: string, email: string, cols: number, rows: number): Promise<TerminalInfo> => {
    const t = store.load().terminal
    const kind = t.defaultShell === 'cmd' ? 'cmd' : 'powershell'
    const login = claude.loginStartup(String(id), typeof email === 'string' ? email : '', kind)
    // 로그인이 끝난 뒤의 상태 확인에서 로그인돼 있으면 사용량을 바로 확인한다
    claude.expectLogin(login.account)
    // 로그인 화면은 Claude Code 가 띄운다(브라우저). 앱은 그 계정의 환경으로 `claude auth login` 을 입력할 뿐이다.
    const home = homedir()
    return terminals.create({
      client: CLAUDE_AUTH_CLIENT, kind, cwd: existsSync(home) ? home : process.cwd(), cols: Number(cols), rows: Number(rows),
      defaultShell: kind, claudeCommand: '', env: login.env, account: login.account, startup: login.startup
    })
  })
  handle(IPC.claudeLogout, async (id: string): Promise<ClaudeState> => {
    await claude.logout(String(id))
    return claude.state()
  })
  handle(IPC.claudeSwitchPreview, (id: string): ClaudeSwitchPreview => preview(String(id)))
  handle(IPC.claudeSwitch, (id: string, mode: ClaudeSwitchMode): Promise<ClaudeSwitchResult> => {
    if (mode !== 'reopen' && mode !== 'keep') throw new Error('알 수 없는 전환 방식입니다.')
    return switchTo(String(id), mode)
  })
  handle(IPC.claudeOpenFolder, async (id: string): Promise<void> => {
    const account = claude.state().accounts.find((a) => a.id === String(id))
    if (!account) throw new Error('계정을 찾지 못했습니다.')
    if (!existsSync(account.folder)) throw new Error(`폴더를 찾지 못했습니다: ${account.folder}`)
    const failure = await shell.openPath(account.folder)
    if (failure !== '') throw new Error(failure)
  })

  handle(IPC.claudeProbeUsage, async (id: string): Promise<ClaudeProbeResult> => {
    const note = await claude.probeUsage(String(id), 'manual')
    return { state: claude.state(), note }
  })

  handle(IPC.claudeCheckInstall, async (): Promise<ClaudeState> => {
    await claude.checkInstall()
    return claude.state()
  })
  /**
   * 설치 터미널: 공식 설치 명령(테스트에서는 KIRI_CLAUDE_INSTALL_CMD)을 PowerShell 에서 실행하고, 끝나면 셸도 닫는다.
   * 로그인 창과 같은 숨은 업체에 속하므로 탭 줄에는 나오지 않고, 화면의 설치 창이 이 터미널을 보여 준다.
   */
  handle(IPC.claudeInstallStart, (cols: number, rows: number): Promise<TerminalInfo> => {
    const startup = installInput(installCommand(process.env))
    if (startup === '') throw new Error('설치 명령이 비어 있습니다.')
    const home = homedir()
    return terminals.create({
      client: CLAUDE_AUTH_CLIENT, kind: 'powershell', cwd: existsSync(home) ? home : process.cwd(), cols: Number(cols), rows: Number(rows),
      defaultShell: 'powershell', claudeCommand: '', env: terminalEnv(process.env), startup
    })
  })

  claude.watch()
  // 앱을 시작할 때 한 번 Claude Code 설치 여부와 버전을 확인한다
  claude.checkInstall().catch((e: unknown) => console.error('Claude Code 설치 여부를 확인하지 못했습니다', e))
  // 앱을 시작할 때 한 번 로그인 상태를 읽는다(주기적으로 다시 읽지는 않는다)
  setTimeout(() => {
    claude.refresh(null).catch((e: unknown) => console.error('로그인 상태를 확인하지 못했습니다', e))
  }, 1500)
}
