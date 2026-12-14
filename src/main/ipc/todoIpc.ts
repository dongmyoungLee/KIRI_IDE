import { shell } from 'electron'
import { existsSync, statSync } from 'node:fs'
import { IPC } from '@shared/ipc'
import { isServerFailure, type SwitchOptions } from '@shared/switch'
import { CLAUDE_WHERE, launchProblemText, planLaunch } from '@shared/terminal'
import {
  baseCommand, clientRoute, countSwitches, hasOption, isTodoId, parseStreamLine, pickRunnable, planTodoLaunch, skipsPermissions, splitCommand,
  type TodoItem, type TodoOutLine, type TodoRun, type TodoRunPreview, type TodoSnapshot, type TodoStop
} from '@shared/todo'
import { CONTEXT_FILE_OPTION, SYSTEM_PROMPT_OPTIONS } from '@shared/claudeContext'
import type { ClaudeContextWriter } from '../claudeContextFile'
import type { RateLimitEvent } from '@shared/claudeAccount'
import type { SettingsStore } from '../settingsStore'
import type { ProfileStore } from '../profileStore'
import type { TerminalManager } from '../terminalManager'
import { workCopyInfo } from '../dbPaths'
import { TodoFileStore } from '../todoStore'
import { TodoRunner } from '../todoRunner'
import { detectCommand, runTodoProcess } from '../todoExec'
import { handle } from './handle'
import type { SwitchControl } from './switchIpc'

export interface TodoIpcOptions {
  send(channel: string, payload: unknown): void
  /** 대기열이 끝났을 때(알림 등) */
  onFinish(run: TodoRun): void
  /** 데이터 폴더가 설정되지 않았을 때 목록을 둘 폴더(앱 설정 폴더) */
  fallbackDir: string
  /** 현재 Claude 계정의 환경과 이름(로그에 적는다). 없으면 앱의 환경으로 실행한다 */
  claude?: () => { env: Record<string, string>; name: string; id: string }
  /** 실행 출력에 사용량 이벤트가 지나갔을 때(그 실행을 띄운 계정의 id 와 함께) */
  onRateLimit?: (account: string, event: RateLimitEvent) => void
  /** 실행기가 사용량 한도를 만났을 때 */
  onLimit?: () => void
  /** 그 업체의 작업 환경 글 파일을 쓰고 경로를 돌려준다(Claude 탭과 같은 것). 없으면 붙이지 않는다 */
  context?: ClaudeContextWriter
}

export interface TodoIpc {
  runner: TodoRunner
  /** 설정이 바뀐 뒤 호출: 데이터 폴더가 달라졌으면 목록을 그쪽으로 옮겨 읽는다 */
  syncLocation(): void
}

/** 화면에 다시 보여 줄 로그 줄 수(끝에서부터) */
const LOG_VIEW_LINES = 4000

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function stamp(ms: number): string {
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/**
 * 할 일 대기열을 화면과 잇는다. 화면은 업체 이름과 프롬프트만 보내고,
 * 작업 폴더·실행 명령·전환 방식은 항상 프로필과 설정에서 다시 읽는다.
 */
export function registerTodoIpc(
  store: SettingsStore, profiles: ProfileStore, terminals: TerminalManager, sw: SwitchControl, opt: TodoIpcOptions
): TodoIpc {
  const dataDir = (): string => {
    const dir = store.load().dataDir.trim()
    return dir !== '' ? dir : opt.fallbackDir
  }
  const files = new TodoFileStore(dataDir)
  let lastDir = dataDir()

  /** 그 업체로 실행할 수 없는 이유. 실행할 수 있으면 '' */
  const check = (client: string): string => {
    const found = profiles.list().find((c) => c.name === client)
    if (!found) return `업체 폴더를 찾지 못했습니다: ${client}`
    if (found.status === 'unregistered') return `등록되지 않은 업체입니다: ${client}`
    if (found.status === 'invalid' || !found.profile) return found.error !== '' ? found.error : `개발환경.md 를 읽지 못했습니다: ${client}`
    return ''
  }

  /**
   * 대기열이 업체를 바꿀 때의 전환 방식. 기본은 가벼운 전환(DB 교체와 서버 시작을 건너뛴다).
   * DB 교체는 설정에서 직접 켠 경우(값이 정확히 true)에만 한다.
   */
  const switchOptions = (target: string): SwitchOptions => {
    const s = store.load()
    const switchDb = s.todo.switchDb === true
    if (!switchDb) return { saveWork: false, skipDb: true, dbSource: 'original', skipStart: s.todo.startServers !== true, allowAllIps: false }
    return {
      saveWork: sw.active() !== '',
      skipDb: false,
      dbSource: workCopyInfo(s.dataDir, target).sqlCount > 0 ? 'work' : 'original',
      skipStart: s.todo.startServers !== true,
      // 할 일 대기열의 전환에는 IP 모두 허용을 적용하지 않는다
      allowAllIps: false
    }
  }

  const command = (): string => {
    const s = store.load()
    return baseCommand(s.terminal.claudeCommand, s.todo.command)
  }

  const runner = new TodoRunner({
    store: files,
    switcher: {
      active: () => sw.active(),
      busy: () => sw.busy(),
      check,
      cancel: () => { sw.cancel() },
      async switchTo(client) {
        try {
          const p = await sw.switchAndWait(client, switchOptions(client))
          // 서버만 실패한 전환은 코드·DB 가 넘어간 상태이므로 할 일은 그대로 이어 간다(예전에는 경고였다)
          if (p.phase === 'done' || isServerFailure(p)) return { ok: true, message: '' }
          if (p.phase === 'cancelled') return { ok: false, message: '전환이 취소돼 원래대로 되돌렸습니다.' }
          return { ok: false, message: p.failure ? p.failure.message : '전환을 끝내지 못했습니다.' }
        } catch (e: unknown) {
          console.error('할 일 대기열의 업체 전환 실패', e)
          return { ok: false, message: message(e) }
        }
      }
    },
    async exec(req, onLines) {
      const found = profiles.list().find((c) => c.name === req.item.client)
      // Claude 탭과 같은 규칙: 백엔드 폴더에서 시작하고(없으면 프론트엔드) 다른 쪽은 --add-dir 로 붙인다
      const plan = planLaunch(found?.profile ?? null, CLAUDE_WHERE, isDirectory)
      if (plan.where === null) throw new Error(`실행할 폴더가 없습니다. ${launchProblemText(plan)}`)
      const base = command()
      // Claude 탭과 같은 업체 정보 글을 같은 옵션으로 넘긴다(쓰지 못했으면 '' 이라 옵션 없이 실행한다).
      // 할 일용 글에는 "먼저 환경을 알리고 기다린다"는 지시가 없다(맡긴 일을 바로 해야 한다)
      const contextFile = opt.context ? await opt.context(req.item.client, 'todo') : ''
      // 업체 노트 폴더(작업기록 포함)도 Claude 탭처럼 함께 붙인다
      const launch = planTodoLaunch(base, [plan.other, opt.context ? opt.context.notesDir(req.item.client) : ''], detectCommand(splitCommand(base)[0] ?? ''), contextFile)
      if ('error' in launch) throw new Error(launch.error)
      // 할 일도 Claude 탭과 같은 계정(현재 계정)의 환경으로 실행한다
      const account = opt.claude?.()
      const notes = [`업체: ${req.item.client}`, `시작: ${stamp(Date.now())}`, ...(account ? [`계정: ${account.name}`] : [])]
      return runTodoProcess(
        { prompt: req.item.prompt, cwd: plan.cwd, launch, logPath: req.logPath, notes, env: account?.env },
        // 사용량 이벤트는 이 실행을 띄운 계정의 것이다(실행 중에는 계정을 바꿀 수 없다)
        { onLines, onRateLimit: account ? (event) => opt.onRateLimit?.(account.id, event) : undefined }
      )
    },
    policy: () => {
      const t = store.load().todo
      const minutes = Number(t.timeoutMin)
      return { onFailure: t.onFailure === 'skip' ? 'skip' : 'stop', timeoutMin: Number.isFinite(minutes) && minutes > 0 ? minutes : 0 }
    },
    onChange: (snapshot) => opt.send(IPC.todoChanged, snapshot),
    onOutput: (batch) => opt.send(IPC.todoOutputBatch, batch),
    onFinish: (run) => opt.onFinish(run),
    onLimit: () => opt.onLimit?.()
  })
  files.pruneLogs(runner.snapshot().items.map((t) => t.id))

  function preview(ids: string[] | null): TodoRunPreview {
    const s = store.load()
    const snap = runner.snapshot()
    const targets = pickRunnable(snap.items, ids === null ? null : ids.filter(isTodoId))
    const clients = targets.map((t) => t.client)
    const active = sw.active()
    const base = command()
    const tokens = splitCommand(base)
    const launch = planTodoLaunch(base, '', detectCommand(tokens[0] ?? ''))
    const out: TodoRunPreview = {
      allowed: false, reason: '', count: targets.length, route: clientRoute(clients), active,
      switches: countSwitches(clients, active), switchDb: s.todo.switchDb === true, startServers: s.todo.startServers === true,
      // 실제 실행과 같은 순서로 보인다: --add-dir 뒤에 업체 정보 파일(명령어에 시스템 프롬프트 옵션이 있으면 붙지 않는다)
      command: 'error' in launch ? base
        : `${launch.display} --add-dir <다른 쪽 폴더>${opt.context && !hasOption(tokens, SYSTEM_PROMPT_OPTIONS) ? ` ${CONTEXT_FILE_OPTION} <업체 정보 파일>` : ''}`,
      skipsPermissions: skipsPermissions(base), terminals: 0,
      onFailure: s.todo.onFailure === 'skip' ? 'skip' : 'stop', timeoutMin: Number(s.todo.timeoutMin) > 0 ? Number(s.todo.timeoutMin) : 0,
      warnings: []
    }
    const deny = (reason: string): TodoRunPreview => ({ ...out, reason })
    if (runner.busy) return deny('할 일이 이미 실행 중입니다.')
    if (sw.busy()) return deny('업체 전환이 진행 중입니다. 끝난 뒤에 다시 시도해 주세요.')
    if (targets.length === 0) return deny('실행할 대기 항목이 없습니다.')
    if ('error' in launch) return deny(launch.error)
    if (out.switches > 0 && s.tools.git.trim() === '') return deny('git 실행 파일 경로가 설정되지 않아 업체를 전환할 수 없습니다. 설정에서 지정해 주세요.')

    // 전환으로 종료될 터미널: 전환을 떠나는 쪽 업체의 실행 중인 터미널
    let current = active
    const left = new Set<string>()
    for (const c of clients) {
      if (c === current) continue
      if (current !== '') left.add(current)
      current = c
    }
    for (const c of left) out.terminals += terminals.countByClient(c)

    for (const c of new Set(clients)) {
      const why = check(c)
      if (why !== '') out.warnings.push(why)
    }
    if (detectCommand(tokens[0] ?? '') === '') out.warnings.push(`"${tokens[0]}" 실행 파일을 PATH 에서 찾지 못했습니다. 명령어를 확인해 주세요.`)
    if (out.switchDb && s.tools.mysql.trim() === '') out.warnings.push('DB 교체가 켜져 있지만 mysql 실행 파일 경로가 설정되지 않았습니다. 전환이 실패합니다.')
    return { ...out, allowed: true }
  }

  /** 그 항목의 출력: 실행 중이면 들고 있는 것, 끝났으면 로그 파일을 다시 읽어 같은 방식으로 풀어 낸다 */
  function output(id: string): TodoOutLine[] {
    if (!isTodoId(id)) throw new Error('잘못된 할 일 번호입니다.')
    const live = runner.liveOutput(id)
    if (live !== null) return live
    const lines: TodoOutLine[] = []
    for (const raw of files.readLog(id).split('\n')) lines.push(...parseStreamLine(raw).lines)
    return lines.length > LOG_VIEW_LINES ? lines.slice(-LOG_VIEW_LINES) : lines
  }

  function assertStop(mode: unknown): asserts mode is Exclude<TodoStop, 'none'> {
    if (mode !== 'afterItem' && mode !== 'now') throw new Error('알 수 없는 중단 방식입니다.')
  }
  function readIds(ids: unknown): string[] | null {
    return Array.isArray(ids) ? ids.filter(isTodoId) : null
  }

  handle(IPC.todoSnapshot, (): TodoSnapshot => runner.snapshot())
  handle(IPC.todoAdd, (client: string, prompt: string): TodoSnapshot => runner.add(client, prompt))
  handle(IPC.todoUpdate, (id: string, patch: { client?: string; prompt?: string }): TodoSnapshot => {
    const p = typeof patch === 'object' && patch !== null ? patch : {}
    return runner.update(String(id), { client: p.client, prompt: p.prompt })
  })
  handle(IPC.todoRemove, (id: string): TodoSnapshot => runner.remove(String(id)))
  handle(IPC.todoRestore, (item: TodoItem, index: number): TodoSnapshot => runner.restore(item, Number(index)))
  handle(IPC.todoReorder, (id: string, toIndex: number): TodoSnapshot => runner.reorder(String(id), Number(toIndex)))
  handle(IPC.todoRequeue, (id: string): TodoSnapshot => runner.requeue(String(id)))
  handle(IPC.todoClearDone, (): TodoSnapshot => runner.clearDone())
  handle(IPC.todoPreview, (ids: string[] | null): TodoRunPreview => preview(readIds(ids)))
  handle(IPC.todoStart, (ids: string[] | null): TodoSnapshot => {
    const pv = preview(readIds(ids))
    if (!pv.allowed) throw new Error(pv.reason)
    return runner.start(readIds(ids))
  })
  handle(IPC.todoStop, (mode: Exclude<TodoStop, 'none'>): TodoSnapshot => {
    assertStop(mode)
    return runner.stop(mode)
  })
  handle(IPC.todoOutput, (id: string): TodoOutLine[] => output(String(id)))
  handle(IPC.todoRevealLog, (id: string): void => {
    const path = files.logPath(String(id))
    if (!existsSync(path)) throw new Error('아직 로그 파일이 없습니다.')
    shell.showItemInFolder(path)
  })

  return {
    runner,
    syncLocation(): void {
      const dir = dataDir()
      if (dir === lastDir) return
      lastDir = dir
      try {
        runner.relocate()
      } catch (e: unknown) {
        console.error('할 일 목록의 저장 위치를 바꾸지 못했습니다', e)
      }
    }
  }
}
