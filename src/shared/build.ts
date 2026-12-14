import type { ClientProfile, ServiceConfig } from './client'
import { SERVICE_IDS, elapsedText, type ServiceId } from './server'
import { formatMs } from './switch'

/** idle: 빌드한 적 없음 / building / done: 성공 / failed: 0 이 아닌 코드로 끝났거나 시작하지 못함 / stopped: 사용자가 중지 */
export type BuildState = 'idle' | 'building' | 'done' | 'failed' | 'stopped'

export interface BuildStatus {
  state: BuildState
  /** 이 빌드를 돌린 업체. 빌드한 적 없으면 '' */
  client: string
  /** failed 일 때의 종료 코드. 시작하지 못했거나 알 수 없으면 null */
  exitCode: number | null
  /** 시작하지 못한 이유. 그 외 '' */
  error: string
  startedAt: number
  /** 끝난 시각(ms). 빌드 중이면 0 */
  endedAt: number
  /** 실패했을 때의 마지막 출력 몇 줄 */
  tail: string[]
  /** 성공했을 때 찾은 빌드 결과 폴더(저장소 안). 없으면 '' */
  sourceDir: string
  /** 결과를 복사해 둔 납품 폴더({데이터 폴더}\{업체}\builds\{시각}). 복사하지 않았으면 '' */
  outDir: string
  /** 납품 폴더로 복사하는 중이면 true */
  copying: boolean
  /** 모두 빌드의 "DB 포함"으로 납품 폴더에 DB 를 내보내는 중이면 그 진행(copying 도 true). 그 외 null */
  dbDump: { done: number; total: number } | null
  /** 성공했지만 알려야 할 것(결과 폴더를 찾지 못함 등). 없으면 '' */
  note: string
}

export type BuildSnapshot = Record<ServiceId, BuildStatus>

/** 실패 시 카드에 보여 줄 마지막 출력 줄 수 */
export const BUILD_TAIL = 15

export function idleBuild(): BuildStatus {
  return { state: 'idle', client: '', exitCode: null, error: '', startedAt: 0, endedAt: 0, tail: [], sourceDir: '', outDir: '', copying: false, dbDump: null, note: '' }
}

export function emptyBuildSnapshot(): BuildSnapshot {
  return { frontend: idleBuild(), backend: idleBuild() }
}

export function buildCommandOf(config: ServiceConfig | null): string {
  return (config?.buildCommand ?? '').trim()
}

/** 프로필에서 빌드 명령어가 있는 서비스 */
export function buildTargets(profile: ClientProfile): ServiceId[] {
  return SERVICE_IDS.filter((id) => buildCommandOf(profile[id]) !== '')
}

/** 1초 단위 경과 시간: "0초" / "12초" / "1분 3초" / "1시간 2분" */
export function formatElapsed(ms: number): string {
  return elapsedText(ms)
}

/** 빌드가 돌고 있거나(빌드 중) 결과를 납품 폴더로 복사하고 있는지 */
export function isBuildBusy(s: BuildStatus): boolean {
  return s.state === 'building' || s.copying
}

/**
 * 카드에 보일 한 줄: "빌드 중… · 12초" / "빌드 결과 복사 중…" / "빌드 완료 · 12초" / "빌드 실패 · 코드 1" / "빌드 중지됨". 빌드한 적 없으면 ''.
 * now 를 주면(0 보다 크면) 빌드 중일 때 경과 시간을 붙인다.
 */
export function buildLabel(s: BuildStatus, now = 0): string {
  switch (s.state) {
    case 'building': return now > 0 && s.startedAt > 0 ? `빌드 중… · ${formatElapsed(now - s.startedAt)}` : '빌드 중…'
    case 'done': return s.copying ? (s.dbDump ? 'DB 내보내는 중…' : '빌드 결과 복사 중…') :`빌드 완료 · ${formatMs(Math.max(0, s.endedAt - s.startedAt))}`
    case 'failed': return s.exitCode === null ? '빌드 실패' : `빌드 실패 · 코드 ${s.exitCode}`
    case 'stopped': return '빌드 중지됨'
    default: return ''
  }
}

// ───────── 현황 탭 상단의 빌드 진행 띠 ─────────

/** 진행 띠의 단계. running: 아직 도는 것(또는 시작을 기다리는 것)이 있음 / done: 모두 성공 / failed: 실패가 하나라도 / stopped: 실패 없이 중지가 있음 */
export type BuildBandPhase = 'running' | 'done' | 'failed' | 'stopped'

export interface BuildBand {
  phase: BuildBandPhase
  /** 띠의 글자: "백엔드 완료, 프론트엔드 빌드 중 · 34초" / "빌드 완료 · 52초" / "빌드 실패 — 프론트엔드 실패(코드 1), 백엔드 완료 · 40초" */
  text: string
  /** 끝난 서비스 수와 전체 수("빌드 중 1/2") */
  finished: number
  total: number
  /** 모두 성공했을 때의 납품 폴더. 없으면 '' */
  outDir: string
  /** 함께 알릴 것(납품 폴더로 복사하지 못함, 시작하지 못한 이유 등). 없으면 '' */
  note: string
}

/** 이번 빌드 묶음의 한 서비스. since 보다 먼저 시작한 상태(이전 빌드의 결과)면 아직 시작을 기다리는 것으로 본다 */
export interface BuildBandItem { id: ServiceId; status: BuildStatus }

const SERVICE_NAME: Record<ServiceId, string> = { frontend: '프론트엔드', backend: '백엔드' }

type ItemStage = 'waiting' | 'building' | 'copying' | 'done' | 'failed' | 'stopped'

function stageOf(s: BuildStatus, since: number): ItemStage {
  if (s.state === 'idle' || s.startedAt < since) return 'waiting'
  if (s.state === 'building') return 'building'
  if (s.copying) return 'copying'
  return s.state
}

function stageText(id: ServiceId, stage: ItemStage, s: BuildStatus): string {
  const name = SERVICE_NAME[id]
  switch (stage) {
    case 'waiting': return `${name} 대기 중`
    case 'building': return `${name} 빌드 중`
    case 'copying': return `${name} 빌드 결과 복사 중`
    case 'done': return `${name} 완료`
    case 'failed': return s.exitCode === null ? `${name} 실패` : `${name} 실패(코드 ${s.exitCode})`
    default: return `${name} 중지됨`
  }
}

/**
 * 이번 빌드 묶음(모두 빌드 또는 개별 빌드)의 진행 띠. items 가 비면 null.
 * since 는 묶음을 시작한 시각: 그보다 먼저 시작된 상태는 지난 빌드의 것이므로 "대기 중"으로 본다.
 * now 는 지금 시각(빌드 중의 경과 시간 계산용).
 */
export function buildBand(items: BuildBandItem[], since: number, now: number): BuildBand | null {
  if (items.length === 0) return null
  const rows = items.map((it) => ({ ...it, stage: stageOf(it.status, since) }))
  const running = rows.filter((r) => r.stage === 'waiting' || r.stage === 'building' || r.stage === 'copying')
  const ended = rows.filter((r) => !running.includes(r))
  const starts = rows.map((r) => r.status.startedAt).filter((t) => t >= since && t > 0)
  const first = starts.length > 0 ? Math.min(...starts) : since
  const note = rows.map((r) => (r.stage === 'waiting' ? '' : r.status.error || r.status.note)).find((t) => t !== '') ?? ''
  const base = { finished: ended.length, total: rows.length, note }

  if (running.length > 0) {
    // 납품 폴더에 DB 를 내보내는 중이면(묶음 전체의 일이므로) 서비스별로 나누지 않고 그 진행만 보인다
    const dump = running.find((r) => r.stage === 'copying' && r.status.dbDump !== null)?.status.dbDump
    if (dump) {
      const count = dump.total > 0 ? ` ${dump.done}/${dump.total}` : '…'
      return { ...base, phase: 'running', text: `DB 내보내는 중${count} · ${formatElapsed(now - first)}`, outDir: '', note: '' }
    }
    // 끝난 것을 먼저, 도는 것을 뒤에: "백엔드 완료, 프론트엔드 빌드 중 · 34초"
    const parts = [...ended, ...running].map((r) => stageText(r.id, r.stage, r.status))
    return { ...base, phase: 'running', text: `${parts.join(', ')} · ${formatElapsed(now - first)}`, outDir: '', note: '' }
  }
  const last = Math.max(...rows.map((r) => r.status.endedAt))
  const took = formatElapsed(last - first)
  const parts = rows.map((r) => stageText(r.id, r.stage, r.status)).join(', ')
  if (rows.some((r) => r.stage === 'failed')) return { ...base, phase: 'failed', text: `빌드 실패 — ${parts} · ${took}`, outDir: '' }
  if (rows.some((r) => r.stage === 'stopped')) return { ...base, phase: 'stopped', text: `빌드 중지됨 — ${parts} · ${took}`, outDir: '' }
  const outDir = rows.map((r) => r.status.outDir).find((d) => d !== '') ?? ''
  return { ...base, phase: 'done', text: `빌드 완료 · ${took}`, outDir }
}
