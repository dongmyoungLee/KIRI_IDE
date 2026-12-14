import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LineSplitter, stripAnsi } from '@shared/serverLog'
import { PACKAGE_FILES, summarizeStderr, type PackageSnapshot } from '@shared/switch'
import { killTree } from './processTree'

/** npm install 에 허용하는 시간 */
export const INSTALL_TIMEOUT_MS = 15 * 60 * 1000
/** 실패 사유로 보여 줄 마지막 출력 줄 수 */
const TAIL_LINES = 12

/** 폴더의 package.json 과 lock 파일의 내용 해시. 없는 파일은 null */
export function packageSnapshot(dir: string): PackageSnapshot {
  const out: PackageSnapshot = {}
  for (const name of PACKAGE_FILES) {
    try {
      out[name] = createHash('sha1').update(readFileSync(join(dir, name))).digest('hex')
    } catch (e: unknown) {
      const code = (e as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') console.error(`${name} 을 읽지 못했습니다: ${dir}`, e)
      out[name] = null
    }
  }
  return out
}

/**
 * 그 폴더에서 npm install 을 돌리고 출력을 한 줄씩 넘긴다. 실패하면 마지막 출력을 담아 던진다.
 * npm 은 Windows 에서 npm.cmd 라서 셸을 거쳐야 실행된다. 명령은 고정 문자열이고 사용자 입력을 붙이지 않는다.
 */
export function npmInstall(dir: string, onLine: (line: string) => void, timeoutMs = INSTALL_TIMEOUT_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    const tail: string[] = []
    const emit = (raw: string): void => {
      const line = stripAnsi(raw)
      if (line.trim() === '') return
      tail.push(line)
      if (tail.length > TAIL_LINES) tail.shift()
      try {
        onLine(line)
      } catch (e: unknown) {
        console.error('npm install 출력을 전달하지 못했습니다', e)
      }
    }
    let settled = false
    let timer: NodeJS.Timeout | undefined
    const finish = (error: string | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error === null) resolve()
      else reject(new Error(error))
    }
    try {
      const child = spawn('npm install', [], { cwd: dir, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const splitters = [new LineSplitter(), new LineSplitter()]
      ;[child.stdout, child.stderr].forEach((stream, i) => {
        stream.setEncoding('utf8')
        stream.on('data', (chunk: string) => { for (const line of splitters[i].push(chunk)) emit(line) })
      })
      timer = setTimeout(() => {
        if (child.pid !== undefined) void killTree(child.pid)
        finish(`npm install 이 ${Math.round(timeoutMs / 60000)}분 안에 끝나지 않아 중단했습니다.`)
      }, timeoutMs)
      child.once('error', (e: Error) => finish(`npm 을 실행하지 못했습니다: ${e.message}`))
      child.once('close', (code) => {
        for (const s of splitters) for (const line of s.flush()) emit(line)
        finish(code === 0 ? null : summarizeStderr(tail.join('\n'), TAIL_LINES) || `npm install 이 코드 ${code ?? '?'} 로 끝났습니다.`)
      })
    } catch (e: unknown) {
      finish(`npm 을 실행하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
    }
  })
}
