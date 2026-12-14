import { spawn } from 'node:child_process'
import { killTree } from './processTree'

export interface GitRun {
  code: number
  stdout: string
  stderr: string
  /** 출력이 상한을 넘어 중간에 끊었으면 true */
  truncated: boolean
}

export interface GitRunOptions {
  timeoutMs?: number
  /** 표준 출력 상한(바이트) */
  maxBytes?: number
  /** 상한을 넘으면 오류 대신 끊고 받은 데까지 돌려준다 */
  allowTruncate?: boolean
  /** 표준 입력으로 넘길 글(커밋 메시지 등) */
  input?: string
  /** 저장소를 바꾸는 명령이면 true. 읽기 명령은 인덱스 잠금을 잡지 않게 실행한다. */
  write?: boolean
}

/** git 실행 파일이 없을 때 */
export class GitMissingError extends Error {
  constructor(exe: string) {
    super(exe === '' ? 'git 실행 파일 경로가 설정되지 않았습니다. 설정에서 지정해 주세요.' : `git 을 실행하지 못했습니다: ${exe}`)
    this.name = 'GitMissingError'
  }
}

const DEFAULT_TIMEOUT_MS = 20000
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024
const STDERR_MAX_BYTES = 256 * 1024

/**
 * git 을 인자 배열로 실행한다(셸을 거치지 않는다). 종료 코드가 0 이 아니어도 던지지 않는다.
 * 실행 파일이 없거나, 시간 안에 끝나지 않거나, 출력이 상한을 넘으면(allowTruncate 가 아니면) 던진다.
 * 자격 증명을 묻는 프롬프트에서 멈추지 않게 GIT_TERMINAL_PROMPT=0 을 주고 표준 입력을 닫는다.
 */
export function runGit(gitExe: string, cwd: string, args: string[], opt: GitRunOptions = {}): Promise<GitRun> {
  const exe = gitExe.trim()
  if (exe === '') return Promise.reject(new GitMissingError(''))
  const timeoutMs = opt.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = opt.maxBytes ?? DEFAULT_MAX_BYTES
  const full = [
    ...(opt.write === true ? [] : ['--no-optional-locks']),
    '-C', cwd, '-c', 'core.quotepath=false', '-c', 'color.ui=false', ...args
  ]
  // 오류 문구에 쓸 하위 명령 이름(앞의 전역 옵션은 건너뛴다)
  const name = args.find((a) => !a.startsWith('-')) ?? ''
  return new Promise((resolve, reject) => {
    let done = false
    let truncated = false
    let outBytes = 0
    let errBytes = 0
    const out: Buffer[] = []
    const err: Buffer[] = []
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (fn: () => void): void => {
      if (done) return
      done = true
      if (timer !== null) clearTimeout(timer)
      fn()
    }
    try {
      const child = spawn(exe, full, {
        windowsHide: true,
        stdio: [opt.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
      })
      const stop = (): void => {
        // git 이 띄운 하위 프로세스(원격 통신 등)까지 함께 끝낸다
        if (child.pid !== undefined) void killTree(child.pid)
        else child.kill()
      }
      timer = setTimeout(() => {
        stop()
        finish(() => reject(new Error(`git ${name} 이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다.`)))
      }, timeoutMs)
      child.on('error', (e: NodeJS.ErrnoException) => {
        finish(() => reject(e.code === 'ENOENT' ? new GitMissingError(exe) : e))
      })
      child.stdout?.on('data', (chunk: Buffer) => {
        if (truncated) return
        const room = maxBytes - outBytes
        if (chunk.length > room) {
          out.push(chunk.subarray(0, room))
          outBytes = maxBytes
          truncated = true
          stop()
          if (opt.allowTruncate !== true) finish(() => reject(new Error(`git ${name} 의 출력이 너무 큽니다.`)))
          return
        }
        out.push(chunk)
        outBytes += chunk.length
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        if (errBytes >= STDERR_MAX_BYTES) return
        err.push(chunk)
        errBytes += chunk.length
      })
      child.on('close', (code) => {
        finish(() => resolve({
          code: truncated ? 0 : code ?? 1,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8'),
          truncated
        }))
      })
      if (opt.input !== undefined && child.stdin) {
        child.stdin.on('error', (e) => console.error('git 표준 입력에 쓰지 못했습니다', e))
        child.stdin.end(opt.input, 'utf8')
      }
    } catch (e: unknown) {
      finish(() => reject(e instanceof Error ? e : new Error(String(e))))
    }
  })
}
