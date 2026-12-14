import { spawn, type ChildProcess } from 'node:child_process'
import { PROBE_PROMPT, parseRateLimitEvent, type AuthLaunch, type RateLimitEvent } from '@shared/claudeAccount'
import { LineBuffer } from '@shared/todo'
import { killTree, killTreeSync, waitGone } from './processTree'

/** 실패 사유로 쓸 출력의 마지막 줄 수 */
const TAIL_LINES = 6
const MAX_REASON = 300
/** 보관할 표준 출력의 최대 길이(`/usage` 의 글 출력을 통째로 읽는다) */
const MAX_STDOUT = 64000

export interface ProbeRun {
  /** 종료 코드. 실행하지 못했거나 시간 안에 끝나지 않았으면 null */
  code: number | null
  /** 실행 자체의 실패 사유(실행 불가, 시간 초과). 없으면 '' */
  error: string
  /** 받은 사용량 이벤트 수 */
  events: number
  /** 결과가 오류였는지(result 이벤트의 is_error) */
  failed: boolean
  /** 사유로 쓸 글: 오류 결과의 글, 없으면 오류 출력·JSON 이 아닌 출력의 마지막 몇 줄 */
  text: string
  /** 표준 출력 원문(길면 앞부분만). `/usage` 의 글 출력을 읽을 때 쓴다 */
  stdout: string
}

export interface ProbeHandle {
  /** 프로세스가 끝나면(출력을 다 읽은 뒤) 결과. 던지지 않는다. */
  done: Promise<ProbeRun>
  /** 프로세스 트리를 종료한다 */
  kill(): Promise<void>
  /** 앱이 끝나는 순간의 동기 정리 */
  killSync(): void
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * 사용량 확인 실행: Claude Code 를 화면 없이 한 번 띄워 입력(prompt: `/usage` 또는 아주 짧은 프롬프트)을 stdin 으로 넘긴다.
 * stdout 이 stream-json 이면 사용량 이벤트(rate_limit_event)를 골라 onEvent 로 넘기고, 글 출력이면 원문을 stdout 에 담아 돌려준다.
 * 시간 안에 끝나지 않으면 프로세스 트리를 종료한다.
 */
export function runUsageProbe(
  launch: AuthLaunch, env: Record<string, string>, cwd: string, timeoutMs: number, now: () => number, onEvent: (event: RateLimitEvent) => void,
  prompt: string = PROBE_PROMPT
): ProbeHandle {
  let child: ChildProcess | null = null
  let events = 0
  let failed = false
  let resultText = ''
  let stdout = ''
  const tail: string[] = []
  const keep = (line: string): void => {
    tail.push(line)
    if (tail.length > TAIL_LINES) tail.shift()
  }
  const onStdout = (line: string): void => {
    if (line.trim() === '') return
    const event = parseRateLimitEvent(line, now())
    if (event) {
      events++
      try {
        onEvent(event)
      } catch (e: unknown) {
        console.error('사용량 이벤트를 반영하지 못했습니다', e)
      }
      return
    }
    let data: unknown
    try {
      data = JSON.parse(line)
    } catch {
      // JSON 이 아닌 출력(로그인 안내 등)은 실패 사유로 쓸 수 있게 남긴다
      keep(line)
      return
    }
    if (isRecord(data) && data.type === 'result') {
      failed = data.is_error === true || (typeof data.subtype === 'string' && data.subtype !== '' && data.subtype !== 'success')
      if (failed) resultText = typeof data.result === 'string' && data.result !== '' ? data.result : typeof data.error === 'string' ? data.error : ''
    }
  }

  const done = new Promise<ProbeRun>((resolve) => {
    let settled = false
    let timer: NodeJS.Timeout | null = null
    const finish = (code: number | null, error: string): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      const text = (resultText !== '' ? resultText : tail.join('\n')).trim()
      resolve({ code, error, events, failed, text: text.length > MAX_REASON ? `${text.slice(0, MAX_REASON)}…` : text, stdout })
    }
    try {
      const options = { cwd, windowsHide: true, env, stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' }
      // .cmd 는 셸을 거쳐야 실행된다. 그 경우에도 프롬프트는 명령줄이 아니라 stdin 으로만 간다.
      const proc = launch.shell ? spawn(launch.commandLine, [], { ...options, shell: true }) : spawn(launch.file, launch.args, options)
      child = proc
      const out = new LineBuffer()
      const err = new LineBuffer()
      proc.stdout.setEncoding('utf8')
      proc.stderr.setEncoding('utf8')
      proc.stdout.on('data', (chunk: string) => {
        if (stdout.length < MAX_STDOUT) stdout += chunk.slice(0, MAX_STDOUT - stdout.length)
        for (const line of out.push(chunk)) onStdout(line)
      })
      proc.stderr.on('data', (chunk: string) => { for (const line of err.push(chunk)) if (line.trim() !== '') keep(line) })
      proc.once('error', (e: Error) => finish(null, e.message))
      proc.once('close', (code) => {
        for (const line of out.flush()) onStdout(line)
        for (const line of err.flush()) if (line.trim() !== '') keep(line)
        finish(code, '')
      })
      // 프로세스가 입력을 읽기 전에 끝나면 EPIPE 가 난다. 결과는 출력으로 판단하므로 기록만 한다.
      proc.stdin.on('error', (e: Error) => console.error('사용량 확인 프롬프트를 넘기지 못했습니다', e.message))
      proc.stdin.end(prompt, 'utf8')
      timer = setTimeout(() => {
        const pid = proc.pid
        if (pid !== undefined) void killTree(pid).catch((e: unknown) => console.error('사용량 확인 실행을 종료하지 못했습니다', e))
        finish(null, `${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다.`)
      }, timeoutMs)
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
        await waitGone([...new Set([pid, ...killed])], 4000)
      } catch (e: unknown) {
        console.error('사용량 확인 실행을 종료하지 못했습니다', e)
      }
    },
    killSync(): void {
      const pid = pidOf()
      if (pid !== null) killTreeSync(pid)
    }
  }
}
