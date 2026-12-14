import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, writeSync } from 'node:fs'
import { dirname, win32 } from 'node:path'
import { terminalEnv } from '@shared/terminal'
import {
  LOG_NOTE_PREFIX, LOG_STDERR_PREFIX, LineBuffer, parseStreamLine,
  type ExecOutcome, type StreamResult, type TodoLaunch, type TodoOutLine
} from '@shared/todo'
import { parseRateLimitEvent, type RateLimitEvent } from '@shared/claudeAccount'
import { killTree, killTreeSync, waitGone } from './processTree'

/** 실패 사유로 남길 오류 출력의 마지막 줄 수 */
const STDERR_TAIL_LINES = 12

export interface CommandFindOptions {
  pathDirs: string[]
  /** 확장자 없이 적은 이름에 차례로 붙여 볼 확장자(PATHEXT) */
  exts: string[]
  exists: (p: string) => boolean
}

/**
 * 명령어의 첫 낱말이 가리키는 실행 파일을 찾는다(셸이 찾는 순서: 폴더마다 확장자를 차례로). 못 찾으면 ''.
 * 경로가 들어 있으면 PATH 를 뒤지지 않고 그 자리에서만 본다.
 */
export function findCommand(name: string, opt: CommandFindOptions): string {
  if (name === '') return ''
  const hasExt = /\.[A-Za-z0-9]+$/.test(win32.basename(name))
  const variants = hasExt ? [name] : opt.exts.map((ext) => name + ext)
  const dirs = /[\\/]/.test(name) || /^[A-Za-z]:/.test(name) ? [''] : opt.pathDirs
  for (const dir of dirs) {
    for (const v of variants) {
      const candidate = dir === '' ? v : win32.join(dir, v)
      if (opt.exists(candidate)) return candidate
    }
  }
  return ''
}

export function detectCommand(name: string): string {
  const exts = (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.trim()).filter((e) => e !== '')
  return findCommand(name, { pathDirs: (process.env.PATH ?? '').split(';').filter(Boolean), exts, exists: existsSync })
}

export interface TodoProcessRequest {
  /** stdin 으로 넘길 프롬프트. 명령줄에는 넣지 않는다. */
  prompt: string
  cwd: string
  launch: TodoLaunch
  /** 원문을 기록할 로그 파일 */
  logPath: string
  /** 로그 머리말에 적을 줄들(업체, 시각 등) */
  notes: string[]
  /** 프로세스에 넘길 환경(현재 Claude 계정의 환경). 없으면 앱의 환경 */
  env?: Record<string, string>
}

export interface TodoProcessHooks {
  onLines(lines: TodoOutLine[]): void
  /** 출력에 사용량 이벤트(rate_limit_event)가 지나갈 때. 추가 요청 없이 그 계정의 사용량을 갱신하는 데 쓴다 */
  onRateLimit?(event: RateLimitEvent): void
}

export interface TodoProcessHandle {
  /** 프로세스가 끝나면(출력을 다 읽은 뒤) 결과. 던지지 않는다. */
  done: Promise<ExecOutcome>
  /** 프로세스 트리를 종료한다. done 은 그 뒤에 끝난다. */
  kill(): Promise<void>
  /** 앱이 끝나는 순간의 동기 정리 */
  killSync(): void
}

/** 로그 파일에 줄을 덧붙인다. 기록 실패가 실행을 막지 않게 오류는 남기기만 한다. */
class LogFile {
  private fd: number | null = null
  constructor(path: string) {
    try {
      mkdirSync(dirname(path), { recursive: true })
      this.fd = openSync(path, 'w')
    } catch (e: unknown) {
      console.error(`할 일 로그 파일을 만들지 못했습니다: ${path}`, e)
    }
  }
  line(text: string): void {
    if (this.fd === null) return
    try {
      writeSync(this.fd, `${text}\n`)
    } catch (e: unknown) {
      console.error('할 일 로그를 기록하지 못했습니다', e)
      this.close()
    }
  }
  close(): void {
    if (this.fd === null) return
    const fd = this.fd
    this.fd = null
    try {
      closeSync(fd)
    } catch (e: unknown) {
      console.error(e)
    }
  }
}

/**
 * Claude Code 를 화면 없이 한 번 실행한다. 프롬프트는 stdin 으로 넘기고, stdout 의 stream-json 을 줄 단위로 읽어
 * 원문은 로그 파일에, 사람이 읽을 수 있는 줄은 hooks 로 넘긴다.
 */
export function runTodoProcess(req: TodoProcessRequest, hooks: TodoProcessHooks): TodoProcessHandle {
  const log = new LogFile(req.logPath)
  for (const note of [...req.notes, `폴더: ${req.cwd}`, `명령: ${req.launch.display}`, ...req.launch.warnings]) log.line(`${LOG_NOTE_PREFIX}${note}`)
  for (const line of req.prompt.split(/\r?\n/)) log.line(`${LOG_NOTE_PREFIX}> ${line}`)

  let result: StreamResult | null = null
  let lastText = ''
  const stderrTail: string[] = []
  const emit = (lines: TodoOutLine[]): void => {
    if (lines.length === 0) return
    try {
      hooks.onLines(lines)
    } catch (e: unknown) {
      console.error('할 일 출력을 전달하지 못했습니다', e)
    }
  }
  emit(req.launch.warnings.map((text) => ({ kind: 'error' as const, text })))

  const onStdout = (line: string): void => {
    if (line.trim() === '') return
    log.line(line.startsWith(LOG_NOTE_PREFIX) || line.startsWith(LOG_STDERR_PREFIX) ? ` ${line}` : line)
    const usage = hooks.onRateLimit ? parseRateLimitEvent(line, Date.now()) : null
    if (usage) {
      try {
        hooks.onRateLimit?.(usage)
      } catch (e: unknown) {
        console.error('사용량 이벤트를 전달하지 못했습니다', e)
      }
    }
    const parsed = parseStreamLine(line)
    if (parsed.result) result = parsed.result
    if (parsed.assistantText !== '') lastText = parsed.assistantText
    emit(parsed.lines)
  }
  const onStderr = (line: string): void => {
    if (line.trim() === '') return
    log.line(`${LOG_STDERR_PREFIX}${line}`)
    stderrTail.push(line)
    if (stderrTail.length > STDERR_TAIL_LINES) stderrTail.shift()
    emit([{ kind: 'error', text: line }])
  }

  let child: ChildProcess | null = null
  const done = new Promise<ExecOutcome>((resolve) => {
    let settled = false
    const finish = (code: number | null, spawnError: string): void => {
      if (settled) return
      settled = true
      log.line(`${LOG_NOTE_PREFIX}${spawnError !== '' ? `실행 실패: ${spawnError}` : `종료 코드 ${code ?? '알 수 없음'}`}`)
      log.close()
      resolve({ code, spawnError, result, stderrTail: stderrTail.join('\n'), lastText })
    }
    try {
      const options = { cwd: req.cwd, windowsHide: true, env: req.env ?? terminalEnv(process.env), stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'] }
      // .cmd 는 셸을 거쳐야 실행된다. 그 경우에도 프롬프트는 명령줄이 아니라 stdin 으로만 간다.
      const proc = req.launch.shell
        ? spawn(req.launch.commandLine, [], { ...options, shell: true, detached: process.platform !== 'win32' })
        : spawn(req.launch.file, req.launch.args, { ...options, detached: process.platform !== 'win32' })
      child = proc
      const out = new LineBuffer()
      const err = new LineBuffer()
      proc.stdout.setEncoding('utf8')
      proc.stderr.setEncoding('utf8')
      proc.stdout.on('data', (chunk: string) => { for (const line of out.push(chunk)) onStdout(line) })
      proc.stderr.on('data', (chunk: string) => { for (const line of err.push(chunk)) onStderr(line) })
      proc.once('error', (e: Error) => finish(null, e.message))
      proc.once('close', (code) => {
        for (const line of out.flush()) onStdout(line)
        for (const line of err.flush()) onStderr(line)
        finish(code, '')
      })
      // 프로세스가 입력을 읽기 전에 끝나면 EPIPE 가 난다. 결과는 종료 코드로 판단하므로 기록만 한다.
      proc.stdin.on('error', (e: Error) => console.error('할 일 프롬프트를 넘기지 못했습니다', e.message))
      proc.stdin.end(req.prompt, 'utf8')
    } catch (e: unknown) {
      finish(null, e instanceof Error ? e.message : String(e))
    }
  })

  const pidOf = (): number | null => (child && child.pid !== undefined && child.exitCode === null && child.signalCode === null ? child.pid : null)
  return {
    done,
    async kill(): Promise<void> {
      const pid = pidOf()
      if (pid === null) return
      try {
        const killed = await killTree(pid)
        const left = await waitGone([...new Set([pid, ...killed])], 4000)
        if (left.length > 0) {
          await Promise.all(left.map((p) => killTree(p)))
          await waitGone(left, 3000)
        }
      } catch (e: unknown) {
        console.error('할 일 프로세스를 종료하지 못했습니다', e)
      }
    },
    killSync(): void {
      const pid = pidOf()
      if (pid !== null) killTreeSync(pid)
    }
  }
}
