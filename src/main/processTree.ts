import { execFile, spawnSync } from 'node:child_process'
import { connect } from 'node:net'

const IS_WINDOWS = process.platform === 'win32'

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** taskkill 출력에서 종료 대상 PID 를 뽑는다(줄마다 처음 나오는 "PID n". 영문·한글 출력 공통) */
export function parseTaskkillPids(output: string): number[] {
  const pids: number[] = []
  for (const line of output.split(/\r?\n/)) {
    const m = /PID (\d+)/.exec(line)
    if (!m) continue
    const pid = Number(m[1])
    if (!pids.includes(pid)) pids.push(pid)
  }
  return pids
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e: unknown) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * 프로세스와 그 자손을 모두 강제 종료한다. 종료를 시도한 PID 목록을 돌려준다(확인용).
 * Windows 는 taskkill /T /F, 그 외는 프로세스 그룹에 SIGKILL(시작할 때 detached 로 띄워야 한다).
 */
export function killTree(pid: number): Promise<number[]> {
  return new Promise((resolve) => {
    if (!IS_WINDOWS) {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch (e: unknown) {
        if ((e as NodeJS.ErrnoException).code !== 'ESRCH') console.error('프로세스 그룹을 종료하지 못했습니다', e)
      }
      resolve([pid])
      return
    }
    try {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 }, (_err, stdout, stderr) => {
        // 이미 끝난 프로세스면 오류로 끝나지만, 그 경우에도 아래 확인 단계에서 사라졌는지 본다
        resolve(parseTaskkillPids(`${String(stdout)}\n${String(stderr)}`))
      })
    } catch (e: unknown) {
      console.error('taskkill 을 실행하지 못했습니다', e)
      resolve([])
    }
  })
}

/** 앱이 끝나는 순간처럼 기다릴 수 없을 때 쓰는 동기 버전 */
export function killTreeSync(pid: number): void {
  try {
    if (IS_WINDOWS) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000, stdio: 'ignore' })
    else process.kill(-pid, 'SIGKILL')
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException).code !== 'ESRCH') console.error('프로세스를 종료하지 못했습니다', e)
  }
}

/** pids 가 모두 사라질 때까지 기다린다. 시간 안에 안 사라진 PID 를 돌려준다. */
export async function waitGone(pids: number[], timeoutMs: number): Promise<number[]> {
  const end = Date.now() + timeoutMs
  let left = pids.filter(isPidAlive)
  while (left.length > 0 && Date.now() < end) {
    await sleep(50)
    left = left.filter(isPidAlive)
  }
  return left
}

/** host:port 에 TCP 연결이 되는지(= 누군가 그 포트를 열고 있는지) */
export function canConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false
    const finish = (ok: boolean): void => {
      if (done) return
      done = true
      socket.destroy()
      resolve(ok)
    }
    // localhost 가 IPv4/IPv6 어느 쪽으로 열려 있어도 찾도록 두 주소를 모두 시도한다
    const socket = connect({ host, port, autoSelectFamily: true })
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

/** 포트가 닫힐 때까지 기다린다. 시간 안에 닫히면 true */
export async function waitPortClosed(host: string, port: number, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs
  for (;;) {
    if (!(await canConnect(host, port, 300))) return true
    if (Date.now() >= end) return false
    await sleep(100)
  }
}

/** netstat -ano 출력에서 그 포트를 듣고 있는(LISTENING) 프로세스의 PID 를 뽑는다. 시스템(0, 4)은 뺀다 */
export function parseNetstatListeners(output: string, port: number): number[] {
  const pids: number[] = []
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/)
    if (cols.length < 5 || cols[0].toUpperCase() !== 'TCP' || cols[3].toUpperCase() !== 'LISTENING') continue
    if (!cols[1].endsWith(`:${port}`)) continue
    const pid = Number(cols[4])
    if (Number.isInteger(pid) && pid > 4 && !pids.includes(pid)) pids.push(pid)
  }
  return pids
}

/** 프로세스 목록의 한 줄: PID 와 부모 PID */
export interface ProcRow { pid: number; ppid: number }

/** "PID 부모PID" 가 한 줄씩 든 출력(PowerShell·ps 공통)을 읽는다. 읽을 수 없는 줄은 건너뛴다 */
export function parseProcessList(output: string): ProcRow[] {
  const rows: ProcRow[] = []
  for (const line of output.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line)
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]) })
  }
  return rows
}

/**
 * root 와 그 자손(자식·손자…)의 PID. root 가 목록에 없어도 root 는 넣는다.
 * Windows 는 부모가 끝난 뒤 PID 가 다시 쓰일 수 있어, 자기 자신을 부모로 가리키는 고리는 끊는다.
 */
export function descendantPids(rows: ProcRow[], root: number): number[] {
  const children = new Map<number, number[]>()
  for (const r of rows) {
    if (r.pid === r.ppid) continue
    const list = children.get(r.ppid) ?? []
    list.push(r.pid)
    children.set(r.ppid, list)
  }
  const out = [root]
  const seen = new Set(out)
  for (let i = 0; i < out.length; i++) {
    for (const c of children.get(out[i]) ?? []) {
      if (seen.has(c)) continue
      seen.add(c)
      out.push(c)
    }
  }
  return out
}

/** netstat -ano 출력에서 pids 중 하나가 듣고 있는(LISTENING) TCP 포트를 뽑는다(작은 순, 중복 없이) */
export function parseListeningPorts(output: string, pids: number[]): number[] {
  const want = new Set(pids)
  const ports = new Set<number>()
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/)
    if (cols.length < 5 || cols[0].toUpperCase() !== 'TCP' || cols[3].toUpperCase() !== 'LISTENING') continue
    if (!want.has(Number(cols[4]))) continue
    const port = Number(cols[1].slice(cols[1].lastIndexOf(':') + 1))
    if (Number.isInteger(port) && port > 0 && port < 65536) ports.add(port)
  }
  return [...ports].sort((a, b) => a - b)
}

function run(file: string, args: string[], timeout: number): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(file, args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
        if (err) console.error(`${file} 을 실행하지 못했습니다`, err.message)
        resolve(err ? null : String(stdout))
      })
    } catch (e: unknown) {
      console.error(`${file} 을 실행하지 못했습니다`, e)
      resolve(null)
    }
  })
}

/** 전체 프로세스 목록(PID, 부모 PID). 한 번의 호출로 받아 트리는 메모리에서 계산한다. 알아내지 못하면 null */
export async function listProcesses(): Promise<ProcRow[] | null> {
  const out = IS_WINDOWS
    ? await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.ParentProcessId }"], 15000)
    : await run('ps', ['-A', '-o', 'pid=,ppid='], 10000)
  return out === null ? null : parseProcessList(out)
}

/**
 * root 의 프로세스 트리(자식·손자 포함) 중 하나가 듣고 있는 TCP 포트. Windows 만 확인할 수 있고, 그 밖이나 확인하지 못하면 null.
 * netstat 을 먼저 보고, 듣는 PID 가 root 자신이 아니면 그때 프로세스 목록으로 트리를 구한다(nodemon 처럼 자식이 바뀌어도 매번 새로 구한다).
 */
export async function treeListeningPorts(root: number): Promise<number[] | null> {
  if (!IS_WINDOWS) return null
  const netstat = await run('netstat', ['-ano', '-p', 'TCP'], 10000)
  if (netstat === null) return null
  const direct = parseListeningPorts(netstat, [root])
  if (direct.length > 0) return direct
  const rows = await listProcesses()
  if (rows === null) return null
  return parseListeningPorts(netstat, descendantPids(rows, root))
}

/** 그 포트를 듣고 있는 프로세스의 PID 목록(Windows 만. 알아내지 못하면 빈 목록) */
export function portListeners(port: number): Promise<number[]> {
  return new Promise((resolve) => {
    if (!IS_WINDOWS) return resolve([])
    try {
      execFile('netstat', ['-ano', '-p', 'TCP'], { windowsHide: true, timeout: 10000, maxBuffer: 8 * 1024 * 1024 }, (_err, stdout) => {
        resolve(parseNetstatListeners(String(stdout), port))
      })
    } catch (e: unknown) {
      console.error('netstat 을 실행하지 못했습니다', e)
      resolve([])
    }
  })
}

/**
 * 그 포트를 쓰고 있는 다른 프로그램을 찾아 종료한다. 포트가 비면 true.
 * 이 앱 자신과 시스템 프로세스는 건드리지 않는다.
 */
export async function freePort(host: string, port: number): Promise<boolean> {
  const pids = (await portListeners(port)).filter((pid) => pid !== process.pid)
  if (pids.length === 0) return false
  for (const pid of pids) await killTree(pid)
  return waitPortClosed(host, port, 5000)
}

/**
 * 서버 출력 한 줄에서 "이미 쓰고 있다"는 포트 번호를 뽑는다(EADDRINUSE, already in use 등).
 * 그런 줄이 아니면 빈 목록.
 */
export function parseBusyPorts(line: string): number[] {
  if (!/EADDRINUSE|already in use|address in use/i.test(line)) return []
  const ports: number[] = []
  const add = (text: string): void => {
    const n = Number(text)
    if (Number.isInteger(n) && n > 0 && n < 65536 && !ports.includes(n)) ports.push(n)
  }
  for (const m of line.matchAll(/port[:\s]+(\d{2,5})\b/gi)) add(m[1])
  for (const m of line.matchAll(/(?:::|0\.0\.0\.0:|127\.0\.0\.1:|localhost:)(\d{2,5})\b/gi)) add(m[1])
  return ports
}
