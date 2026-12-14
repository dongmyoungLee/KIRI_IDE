export type ServiceId = 'frontend' | 'backend'
export const SERVICE_IDS: readonly ServiceId[] = ['frontend', 'backend']

/**
 * stopped: 중지 / starting: 프로세스는 떴지만 아직 요청을 받을 준비가 안 됨(포트가 안 열림)
 * running: 준비됨(접속 주소의 포트가 열렸거나, 주소가 없으면 프로세스 트리가 포트를 듣기 시작함) / exited: 스스로 끝남 / error: 시작하지 못함
 */
export type ServerState = 'stopped' | 'starting' | 'running' | 'exited' | 'error'

export interface ServiceStatus {
  state: ServerState
  /** exited 일 때의 종료 코드. 알 수 없으면 null */
  exitCode: number | null
  /** error 일 때 사용자에게 보일 문구, 그 외 '' */
  error: string
  /** 시작은 했지만 사용자에게 알릴 것(예: DB 비밀번호를 읽지 못해 넘기지 않음). 없으면 '' */
  notice: string
  /** 준비됐다고 본 근거가 된, 서비스가 듣고 있는 포트(작은 순). 아직 모르면 [] */
  ports: number[]
  /** 제한 시간 동안 듣는 포트를 찾지 못해(워커 등) 프로세스가 살아 있는 것만 보고 running 으로 넘겼으면 true */
  noPort: boolean
  pid: number | null
  /** 마지막으로 시작한 시각(ms). 시작한 적 없으면 0 */
  startedAt: number
}

export interface ServerSnapshot {
  /** 서버 칸을 차지하고 있는 업체(활성 업체). 없으면 '' */
  active: string
  services: Record<ServiceId, ServiceStatus>
}

export type LogLevel = 'info' | 'warn' | 'error'
export interface LogLine {
  /** 서비스별로 1씩 늘어나는 번호 */
  seq: number
  time: number
  level: LogLevel
  text: string
  /** 시작·종료 구분 줄이면 true */
  mark: boolean
}
export interface LogBatch { service: ServiceId; lines: LogLine[] }

export type OpResult = { ok: true } | { ok: false; error: string }
/** 서비스별 결과. 프로필에 없는 서비스는 null */
export interface AllResult { ok: boolean; frontend: OpResult | null; backend: OpResult | null }

export const LOG_CAPACITY = 5000
export const DEFAULT_PORT_HOST = '127.0.0.1'

export function stoppedStatus(): ServiceStatus {
  return { state: 'stopped', exitCode: null, error: '', notice: '', ports: [], noPort: false, pid: null, startedAt: 0 }
}

export function emptySnapshot(): ServerSnapshot {
  return { active: '', services: { frontend: stoppedStatus(), backend: stoppedStatus() } }
}

export function isAlive(s: ServiceStatus): boolean {
  return s.state === 'starting' || s.state === 'running'
}

export function statusLabel(s: ServiceStatus): string {
  switch (s.state) {
    case 'running': return '실행 중'
    case 'starting': return '시작 중'
    case 'exited': return s.exitCode === null ? '종료됨' : `종료됨(코드 ${s.exitCode})`
    case 'error': return '오류'
    default: return '중지'
  }
}

export function serviceLabel(id: ServiceId): string {
  return id === 'frontend' ? '프론트엔드' : '백엔드'
}

/** 접속 주소의 호스트 이름. 읽을 수 없으면 127.0.0.1 */
export function hostFromUrl(url: string): string {
  try {
    const host = new URL(url.trim()).hostname.replace(/^\[|\]$/g, '')
    return host === '' ? DEFAULT_PORT_HOST : host
  } catch {
    return DEFAULT_PORT_HOST
  }
}

export type StatusShape = 'running' | 'starting' | 'stopped' | 'error'

/** 상태 표시 모양. 0 이 아닌 코드로 스스로 끝난 서버는 오류 모양으로 보여 준다. */
export function statusShape(s: ServiceStatus): StatusShape {
  if (s.state === 'running' || s.state === 'starting' || s.state === 'stopped') return s.state
  if (s.state === 'exited' && s.exitCode === 0) return 'stopped'
  return 'error'
}

/** 준비된 서비스의 포트 글자: "포트 81, 8082" / "포트 확인 못 함". 모르면 '' */
export function portsText(s: Pick<ServiceStatus, 'ports' | 'noPort'>): string {
  if (s.ports.length > 0) return `포트 ${s.ports.join(', ')}`
  return s.noPort ? '포트 확인 못 함' : ''
}

/** 1초 단위 경과 시간: "0초" / "42초" / "1분 3초" / "1시간 2분" */
export function elapsedText(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  if (sec < 60) return `${sec}초`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}분 ${sec % 60}초`
  return `${Math.floor(min / 60)}시간 ${min % 60}분`
}

/** 시작 중인 서비스가 무엇을 기다리는지 한 줄: "포트가 열리기를 기다리는 중 · 42초". 시작 중이 아니면 '' */
export function waitingText(s: Pick<ServiceStatus, 'state' | 'startedAt'>, now: number): string {
  if (s.state !== 'starting') return ''
  return s.startedAt > 0 ? `포트가 열리기를 기다리는 중 · ${elapsedText(now - s.startedAt)}` : '포트가 열리기를 기다리는 중'
}

/** 화면이 가진 로그 뒤에 새 줄을 붙인다. 이미 받은 번호는 건너뛰고 최근 capacity 줄만 남긴다. */
export function mergeLogs(current: LogLine[], incoming: LogLine[], capacity: number): LogLine[] {
  const last = current.length > 0 ? current[current.length - 1].seq : 0
  const fresh = incoming.filter((l) => l.seq > last)
  if (fresh.length === 0) return current
  const merged = current.concat(fresh)
  return merged.length > capacity ? merged.slice(merged.length - capacity) : merged
}
