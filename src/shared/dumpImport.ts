/** 원본 덤프 폴더에서 로컬 덤프 폴더({dataDir}\{업체}\db)로 가져오기(복사) */

/** 덤프 파일 하나의 이름·크기·수정 시각. 원본이 바뀌었는지 가볍게 비교하는 데 쓴다 */
export interface DumpFileStamp { name: string; size: number; mtimeMs: number }

/** 로컬 덤프 폴더의 가져온 기록(kiri-import.json) */
export interface DumpImportRecord {
  /** 가져온 원본 폴더 */
  source: string
  importedAt: number
  fileCount: number
  totalBytes: number
  files: DumpFileStamp[]
}

/**
 * 원본 폴더의 상태.
 * none: 원본 미지정 / same: 원본이 로컬 덤프 폴더와 겹쳐 그대로 씀 / ok: 가져온 기록과 같음(또는 아직 가져오지 않음)
 * changed: 가져온 기록과 다름 / unreachable: 원본에 연결할 수 없음(USB 뽑힘, 경로 없음)
 */
export type DumpSourceState = 'none' | 'same' | 'ok' | 'changed' | 'unreachable'

export type DumpImportPhase = 'running' | 'done' | 'failed' | 'cancelled'

export interface DumpImportProgress {
  client: string
  source: string
  /** 로컬 덤프 폴더 */
  target: string
  phase: DumpImportPhase
  /** 다 복사한 파일 수 */
  filesDone: number
  fileCount: number
  bytesDone: number
  bytesTotal: number
  /** 지금 복사하는 파일 이름. 없으면 '' */
  currentFile: string
  /** failed 일 때의 사유 */
  error: string
  /** 함께 알릴 것(이전 덤프를 휴지통으로 옮기지 못함 등). 없으면 '' */
  note: string
  startedAt: number
  /** 아직 안 끝났으면 0 */
  endedAt: number
}

/** 대소문자를 가리지 않는 이름 비교 키(Windows 파일 이름) */
const key = (name: string): string => name.toLowerCase()

/** 두 파일 목록이 같은지(이름·크기·수정 시각). 수정 시각은 밀리초 미만을 버리고 비교한다 */
export function sameStamps(a: DumpFileStamp[], b: DumpFileStamp[]): boolean {
  if (a.length !== b.length) return false
  const map = new Map(a.map((f) => [key(f.name), f]))
  return b.every((f) => {
    const o = map.get(key(f.name))
    return o !== undefined && o.size === f.size && Math.floor(o.mtimeMs) === Math.floor(f.mtimeMs)
  })
}

/** 바이트를 읽기 쉬운 단위로 */
export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

/** 진행률 0~1. 크기를 모르면 파일 수로 */
export function importRatio(p: DumpImportProgress): number {
  if (p.bytesTotal > 0) return Math.min(1, p.bytesDone / p.bytesTotal)
  return p.fileCount > 0 ? Math.min(1, p.filesDone / p.fileCount) : 0
}

/** 진행 띠 글자: "원본에서 가져오는 중 3/40 · 1.2 GB / 4.0 GB" / "가져오기 완료 · .sql 40개" */
export function importBandText(p: DumpImportProgress): string {
  if (p.phase === 'running') {
    const n = Math.min(p.filesDone + 1, p.fileCount)
    return `원본에서 덤프를 가져오는 중 ${p.fileCount > 0 ? `${n}/${p.fileCount}` : ''} · ${fmtBytes(p.bytesDone)} / ${fmtBytes(p.bytesTotal)}`
  }
  if (p.phase === 'done') return `가져오기 완료 · .sql ${p.fileCount}개 · ${fmtBytes(p.bytesTotal)}`
  if (p.phase === 'cancelled') return '가져오기 취소됨 · 기존 로컬 덤프는 그대로입니다'
  return '가져오기 실패 · 기존 로컬 덤프는 그대로입니다'
}

/** 전환·DB 교체를 막을 때의 문구 */
export function importBusyText(p: DumpImportProgress): string {
  return `원본에서 DB 덤프를 가져오는 중입니다(${Math.round(importRatio(p) * 100)}%). 끝난 뒤에 다시 시도해 주세요.`
}
