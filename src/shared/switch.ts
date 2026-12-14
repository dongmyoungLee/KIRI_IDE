import type { ClientProfile, DumpFolderInfo } from './client'
import { SERVICE_IDS, type ServiceId } from './server'

/** 업체 전환의 단계(design.md 6장). 서버 시작은 서비스별로 나눠, 그 서비스가 실제로 준비될 때까지 진행 중으로 둔다 */
export type StepId =
  'stop' | 'stash' | 'checkout' | 'dbSave' | 'dbImport' | 'allowIps' | 'install' | 'restore' | 'startBackend' | 'startFrontend'
/** 전체 단계 순서. allowIps(IP 모두 허용)는 고른 경우에만 계획에 들어간다 */
export const STEP_IDS: readonly StepId[] = ['stop', 'stash', 'checkout', 'dbSave', 'dbImport', 'allowIps', 'install', 'restore', 'startBackend', 'startFrontend']
export const STEP_LABELS: Record<StepId, string> = {
  stop: '서버 종료', stash: '수정사항 보관', checkout: '브랜치 전환', dbSave: 'DB 저장', dbImport: 'DB 교체', allowIps: 'IP 모두 허용',
  install: '패키지 설치', restore: '수정사항 복원', startBackend: '백엔드 서버 시작', startFrontend: '프론트엔드 서버 시작'
}

/** 서버 시작 단계와 그 서비스 */
export const SERVER_STEPS: Readonly<Partial<Record<StepId, ServiceId>>> = { startBackend: 'backend', startFrontend: 'frontend' }
/** 서버 시작 단계면 그 서비스, 아니면 null */
export function serverOfStep(id: StepId): ServiceId | null {
  return SERVER_STEPS[id] ?? null
}
/** 단계 이름. 예전 기록(state.json)에 남은 알 수 없는 단계 이름도 그대로 보여 주지 않고 "서버 시작"으로 읽는다 */
export function stepLabel(id: string): string {
  return (STEP_LABELS as Record<string, string>)[id] ?? '서버 시작'
}

export type StepState = 'pending' | 'running' | 'done' | 'skipped' | 'failed'
export const STEP_STATE_LABELS: Record<StepState, string> = {
  pending: '대기', running: '진행 중', done: '완료', skipped: '건너뜀', failed: '실패'
}

/** 단계 안의 세부 진행(예: 23 / 140 파일) */
export interface StepCount { done: number; total: number; unit: string }

export interface StepProgress {
  id: StepId
  state: StepState
  /** 건너뛴 이유나 한 일의 요약 */
  note: string
  /** 실패는 아니지만 사용자가 알아야 할 것(충돌, 서버가 안 뜸 등) */
  warnings: string[]
  /** failed 일 때의 사유 */
  error: string
  startedAt: number
  /** 걸린 시간. 아직 안 끝났으면 null */
  ms: number | null
  count: StepCount | null
}

/** switch: 업체 전환 / dbOnly: DB 만 다시 넣기 / dbSave: 현재 DB 를 작업본으로 저장 */
export type SwitchMode = 'switch' | 'dbOnly' | 'dbSave'
export type SwitchPhase = 'running' | 'rollingBack' | 'done' | 'failed' | 'cancelled'
/** original: 덤프 폴더 / work: 작업본(db-work) */
export type DbSource = 'original' | 'work'

export interface SwitchOptions {
  /** 현재 DB 를 현재 업체의 작업본으로 저장하고 넘어가기 */
  saveWork: boolean
  /** DB 교체 건너뛰기 */
  skipDb: boolean
  dbSource: DbSource
  /** 서버 시작 건너뛰기(할 일 대기열의 가벼운 전환). 없으면 시작한다. */
  skipStart?: boolean
  /**
   * IP 모두 허용: DB 를 넣은 뒤 whitelist.deviceIds 의 ip 배열에 "*" 를 더한다(로컬 개발용). 없으면 false.
   * 작업본으로 저장하고 넘어가기(saveWork)를 하면 "*" 가 더해진 상태가 그대로 작업본에 저장될 수 있다 — 의도된 동작이다.
   */
  allowAllIps?: boolean
}
export const DEFAULT_SWITCH_OPTIONS: SwitchOptions = { saveWork: false, skipDb: false, dbSource: 'original' }

export interface RollbackItem { label: string; ok: boolean; message: string }
export interface SwitchFailure { step: StepId; message: string; detail: string }

export interface SwitchProgress {
  runId: number
  mode: SwitchMode
  /** 전환을 시작할 때의 현재 업체. 없으면 '' */
  from: string
  to: string
  options: SwitchOptions
  phase: SwitchPhase
  steps: StepProgress[]
  startedAt: number
  endedAt: number | null
  cancelRequested: boolean
  failure: SwitchFailure | null
  /** 되돌리기 결과. 되돌리지 않았으면 null */
  rollback: RollbackItem[] | null
  /** DB 를 비운 뒤 다 채우지 못했으면 true */
  dbPartial: boolean
  /** 실패한 뒤 이 단계부터 이어서 다시 시도할 수 있다. 처음부터 다시 해야 하면 null */
  resumeFrom: StepId | null
}

/** DB 에 마지막으로 넣은 덤프 */
export interface DbState { client: string; kind: DbSource; at: number; partial: boolean }
/** 앱이 전환 도중 꺼졌을 때 남는 기록 */
export interface InterruptedSwitch { mode: SwitchMode; from: string; to: string; step: StepId; at: number }
export interface SwitchStatus { active: string; db: DbState | null; interrupted: InterruptedSwitch | null }

export interface WorkCopyInfo { path: string; exists: boolean; sqlCount: number; savedAt: number }

export interface RepoPreview {
  path: string
  services: ServiceId[]
  /** 전환할 브랜치 */
  branch: string
  /** 지금 브랜치. 분리된 HEAD 면 '', 읽을 수 없으면 null */
  current: string | null
  /** 커밋 안 된 변경(새 파일 포함) 수 */
  dirty: number
  /** 변경을 보관할 때 붙일 업체 이름. 현재 업체를 모르면 '' */
  stashAs: string
  /** 대상 업체 이름표로 보관된 수정사항이 있다(전환 뒤 복원된다) */
  hasStash: boolean
}

export interface SwitchPreview {
  mode: SwitchMode
  from: string
  to: string
  /** false 면 전환할 수 없고 reason 에 이유가 있다 */
  allowed: boolean
  reason: string
  repos: RepoPreview[]
  commands: { service: ServiceId; command: string }[]
  /** 종료될 터미널(현재 업체의 실행 중인 터미널) 수 */
  terminals: number
  database: string
  dump: DumpFolderInfo
  /** 대상 업체의 작업본 */
  work: WorkCopyInfo
  /** DB 를 건너뛸 수밖에 없는 이유(덤프 없음, 도구 미설정 등). 없으면 '' */
  dbBlocked: string
}

export interface SwitchRequest {
  mode: SwitchMode
  target: string
  options: SwitchOptions
  /** 직전에 실패한 전환을 그 단계부터 이어서 한다 */
  resume?: boolean
}

// ───────── 단계 계획과 진행률 ─────────

const MODE_STEPS: Record<SwitchMode, readonly StepId[]> = {
  switch: STEP_IDS,
  dbOnly: ['stop', 'dbImport', 'allowIps', 'startBackend', 'startFrontend'],
  dbSave: ['dbSave']
}

function newStep(id: StepId): StepProgress {
  return { id, state: 'pending', note: '', warnings: [], error: '', startedAt: 0, ms: null, count: null }
}

/**
 * 실행할 단계 목록. 시작 전에 이미 알 수 있는 건너뜀을 표시해 둔다. resumeFrom 을 주면 그 앞 단계는 끝난 것으로 둔다.
 * services 는 대상 업체에 등록된 서비스: 등록되지 않은 서비스의 서버 시작 단계는 넣지 않는다.
 */
export function planSteps(
  mode: SwitchMode, options: SwitchOptions, from: string, resumeFrom: StepId | null = null, services: readonly ServiceId[] = SERVICE_IDS
): StepProgress[] {
  const ids = MODE_STEPS[mode].filter((id) => {
    // IP 모두 허용은 고른 경우에만 단계가 생긴다
    if (id === 'allowIps') return options.allowAllIps === true
    const svc = serverOfStep(id)
    return svc === null || services.includes(svc)
  })
  const resumeIdx = resumeFrom === null ? 0 : Math.max(0, ids.indexOf(resumeFrom))
  return ids.map((id, i) => {
    const step = newStep(id)
    if (mode === 'switch' && id === 'dbSave') {
      if (from === '') return { ...step, state: 'skipped', note: '현재 업체 없음' }
      if (!options.saveWork) return { ...step, state: 'skipped', note: '선택 안 함' }
    }
    if (mode === 'switch' && id === 'dbImport' && options.skipDb) return { ...step, state: 'skipped', note: '건너뛰기 선택' }
    if (mode === 'switch' && id === 'allowIps' && options.skipDb) return { ...step, state: 'skipped', note: 'DB 를 교체하지 않음' }
    if (mode === 'switch' && serverOfStep(id) !== null && options.skipStart === true) return { ...step, state: 'skipped', note: '건너뛰기 선택' }
    if (i < resumeIdx) return { ...step, state: 'done', note: '이전 시도에서 완료' }
    return step
  })
}

function isFinished(s: StepProgress): boolean {
  return s.state === 'done' || s.state === 'skipped'
}

/** 지금 몇 번째 단계인지(1부터). 진행 중인 단계가 없으면 실패한 단계, 그것도 없으면 끝난 단계 수 */
export function stepPosition(steps: StepProgress[]): { index: number; total: number; id: StepId | null } {
  const total = steps.length
  const running = steps.findIndex((s) => s.state === 'running')
  if (running >= 0) return { index: running + 1, total, id: steps[running].id }
  const failed = steps.findIndex((s) => s.state === 'failed')
  if (failed >= 0) return { index: failed + 1, total, id: steps[failed].id }
  const pending = steps.findIndex((s) => s.state === 'pending')
  return { index: pending < 0 ? total : pending, total, id: null }
}

/** 전체 진행률(0~1). 진행 중인 단계는 세부 진행만큼 더한다. */
export function overallFraction(steps: StepProgress[]): number {
  if (steps.length === 0) return 0
  let sum = 0
  for (const s of steps) {
    if (isFinished(s)) sum += 1
    else if (s.state === 'running' && s.count && s.count.total > 0) sum += Math.min(1, s.count.done / s.count.total)
  }
  return sum / steps.length
}

/** 되돌릴 수 있는 구간인지. DB 를 비우기 시작했거나 대상 업체의 수정사항을 꺼내기 시작하면 취소할 수 없다. */
export function isCancellable(p: SwitchProgress): boolean {
  if (p.mode !== 'switch' || p.phase !== 'running' || p.cancelRequested) return false
  return !p.steps.some((s) =>
    (s.id === 'dbImport' && s.state !== 'pending' && s.state !== 'skipped') ||
    (s.id === 'restore' && s.state !== 'pending') ||
    // 서버 시작을 처음부터 건너뛰기로 한 전환은 그 칸이 이미 "건너뜀"이므로 취소 가능 여부를 가르지 않는다
    (serverOfStep(s.id) !== null && s.state !== 'pending' && !(s.state === 'skipped' && p.options.skipStart === true)))
}

// ───────── stash 이름표 ─────────

const NO_CLIENT = '(없음)'
const LABEL = /(?:^|: )kiri:([^:]+):(\d{8}-\d{6})$/

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** 수정사항을 보관할 때 붙이는 이름표. 어느 업체의 것인지 이 이름으로 찾는다. */
export function stashLabel(client: string, at: Date): string {
  const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  return `kiri:${client === '' ? NO_CLIENT : client}:${stamp}`
}

/** stash 제목에서 이름표를 읽는다. 이 앱이 만든 것이 아니면 null. 현재 업체 없이 보관한 것은 client 가 '' */
export function parseStashLabel(subject: string): { client: string; stamp: string } | null {
  const m = LABEL.exec(subject.trim())
  if (!m) return null
  return { client: m[1] === NO_CLIENT ? '' : m[1], stamp: m[2] }
}

export interface StashEntry { index: number; hash: string; subject: string }

/** `git stash list --format=%gd%x09%H%x09%gs` 의 출력 */
export function parseStashList(stdout: string): StashEntry[] {
  const out: StashEntry[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^stash@\{(\d+)\}\t([0-9a-f]+)\t(.*)$/i.exec(line)
    if (m) out.push({ index: Number(m[1]), hash: m[2], subject: m[3] })
  }
  return out
}

/** 그 업체 이름표가 붙은 가장 최근 보관분. 목록은 최근 것이 앞이다. */
export function findStash(list: StashEntry[], client: string): StashEntry | null {
  if (client === '') return null
  return list.find((e) => parseStashLabel(e.subject)?.client === client) ?? null
}

// ───────── 저장소 ─────────

/** 같은 폴더인지 비교하는 열쇠(Windows 경로: 대소문자·구분자·끝 구분자 무시) */
export function repoKey(path: string): string {
  return path.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

export interface RepoTarget { key: string; path: string; branch: string; services: ServiceId[] }
export type RepoTargets = { ok: true; repos: RepoTarget[] } | { ok: false; error: string }

/** 프로필이 쓰는 저장소 목록. 프론트와 백이 같은 폴더면 하나로 묶는다. */
export function repoTargets(profile: ClientProfile): RepoTargets {
  const repos: RepoTarget[] = []
  for (const id of SERVICE_IDS) {
    const config = profile[id]
    if (!config) continue
    const name = id === 'frontend' ? '프론트엔드' : '백엔드'
    const path = config.path.trim()
    const branch = config.branch.trim()
    if (path === '') return { ok: false, error: `${name} 폴더가 비어 있습니다.` }
    if (branch === '') return { ok: false, error: `${name} 브랜치가 비어 있습니다.` }
    if (branch.startsWith('-')) return { ok: false, error: `${name} 브랜치 이름이 올바르지 않습니다: ${branch}` }
    const key = repoKey(path)
    const same = repos.find((r) => r.key === key)
    if (!same) repos.push({ key, path, branch, services: [id] })
    else if (same.branch !== branch) return { ok: false, error: `프론트엔드와 백엔드가 같은 폴더인데 브랜치가 다릅니다(${same.branch}, ${branch}).` }
    else same.services.push(id)
  }
  if (repos.length === 0) return { ok: false, error: '프로필에 프론트엔드와 백엔드가 모두 없습니다.' }
  return { ok: true, repos }
}

/**
 * 그 저장소의 커밋 안 된 변경이 누구 것인지. 현재 업체가 그 폴더를 쓰면 현재 업체,
 * 아니면 그 폴더로 마지막에 전환한 업체. 알 수 없으면 ''.
 */
export function stashOwner(key: string, from: string, fromKeys: string[], owners: Record<string, string>): string {
  if (from !== '' && fromKeys.includes(key)) return from
  return owners[key] ?? ''
}

// ───────── DB ─────────

/** SQL 식별자(DB명, 테이블명)를 백틱으로 감싼다 */
export function quoteIdent(name: string): string {
  if (name === '' || name.includes('\u0000')) throw new Error('잘못된 DB 식별자입니다.')
  return '`' + name.replace(/`/g, '``') + '`'
}

export interface DbObject { name: string; type: 'table' | 'view' }

function unescapeBatch(text: string): string {
  return text.replace(/\\([\\tn0])/g, (_m, c: string) => (c === 't' ? '\t' : c === 'n' ? '\n' : c === '0' ? '\u0000' : '\\'))
}

/** `mysql -N -B -e "SHOW FULL TABLES"` 의 출력(이름<TAB>종류) */
export function parseTableList(stdout: string): DbObject[] {
  const out: DbObject[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const tab = line.lastIndexOf('\t')
    if (tab <= 0) continue
    const name = unescapeBatch(line.slice(0, tab))
    out.push({ name, type: line.slice(tab + 1).trim().toUpperCase() === 'VIEW' ? 'view' : 'table' })
  }
  return out
}

/** 테이블과 뷰를 모두 지우는 SQL. 외래키 검사를 끄고 지운다. */
export function dropStatements(objects: DbObject[]): string {
  if (objects.length === 0) return ''
  const lines = objects.map((o) => `DROP ${o.type === 'view' ? 'VIEW' : 'TABLE'} IF EXISTS ${quoteIdent(o.name)};`)
  return ['SET FOREIGN_KEY_CHECKS=0;', ...lines, 'SET FOREIGN_KEY_CHECKS=1;', ''].join('\n')
}

// ───────── 의존성 ─────────

/** package.json 과 함께 보는 lock 파일들 */
export const PACKAGE_FILES: readonly string[] = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml']
/** 파일 이름 → 내용 해시. 파일이 없으면 null */
export type PackageSnapshot = Record<string, string | null>

/** 브랜치 전환 전후로 의존성 파일이 달라졌는지. 전환 뒤 package.json 이 없으면 설치할 것이 없다. */
export function packageChanged(before: PackageSnapshot, after: PackageSnapshot): boolean {
  if ((after['package.json'] ?? null) === null) return false
  const names = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const name of names) if ((before[name] ?? null) !== (after[name] ?? null)) return true
  return false
}

// ───────── 되돌리기 ─────────

/** 전환 중에 한 일(되돌릴 때 거꾸로 따라간다) */
export type JournalEntry =
  | { kind: 'servers'; client: string }
  | { kind: 'stash'; repo: string; hash: string }
  /** 전환 전의 브랜치. 분리된 HEAD 였으면 branch 는 '' 이고 hash 로 돌아간다 */
  | { kind: 'checkout'; repo: string; branch: string; hash: string }

export type RollbackAction =
  | { kind: 'checkout'; repo: string; ref: string; detached: boolean }
  | { kind: 'pop'; repo: string; hash: string }
  | { kind: 'servers'; client: string }

/** 되돌리는 순서: 브랜치를 원래대로 → 보관분 꺼내기 → 서버 다시 시작 */
export function planRollback(journal: JournalEntry[]): RollbackAction[] {
  const reversed = [...journal].reverse()
  const out: RollbackAction[] = []
  for (const e of reversed) {
    if (e.kind === 'checkout') out.push({ kind: 'checkout', repo: e.repo, ref: e.branch !== '' ? e.branch : e.hash, detached: e.branch === '' })
  }
  for (const e of reversed) if (e.kind === 'stash') out.push({ kind: 'pop', repo: e.repo, hash: e.hash })
  for (const e of reversed) if (e.kind === 'servers') out.push({ kind: 'servers', client: e.client })
  return out
}

// ───────── 문구 ─────────

/** 명령의 오류 출력에서 화면에 보일 마지막 몇 줄 */
export function summarizeStderr(text: string, maxLines = 6, maxLine = 300): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '')
  return lines.slice(-maxLines).map((l) => (l.length > maxLine ? l.slice(0, maxLine) + '…' : l)).join('\n')
}

/**
 * 설정만으로 MySQL 을 다룰 수 없는 이유(실행 파일 경로·DB 이름이 비어 있음). 다룰 수 있으면 ''.
 * withDump 면 mysqldump 경로도 본다(현재 DB 를 파일로 내보낼 때).
 */
export function dbSettingsBlocked(s: { tools: { mysql: string; mysqldump: string }; mysql: { database: string } }, withDump = false): string {
  if (s.tools.mysql.trim() === '') return 'mysql 실행 파일 경로가 설정되지 않았습니다. 설정에서 지정해 주세요.'
  if (s.mysql.database.trim() === '') return 'DB 이름이 설정되지 않았습니다. 설정에서 지정해 주세요.'
  if (withDump && s.tools.mysqldump.trim() === '') return 'mysqldump 실행 파일 경로가 설정되지 않았습니다. 설정에서 지정해 주세요.'
  return ''
}

/** 문구에 비밀번호가 섞여 나가지 않게 가린다 */
export function redact(text: string, secret: string): string {
  return secret === '' ? text : text.split(secret).join('****')
}

export function formatMs(ms: number): string {
  if (ms < 10000) return `${(Math.floor(ms / 100) / 10).toFixed(1)}초`
  const sec = Math.round(ms / 1000)
  return sec < 60 ? `${sec}초` : `${Math.floor(sec / 60)}분 ${sec % 60}초`
}

/** 상단 바 DB 알약의 글자 */
export function dbPillText(db: DbState | null): string {
  if (!db) return '없음'
  if (db.partial) return `${db.client}(일부만)`
  return db.kind === 'work' ? `${db.client}(작업본)` : db.client
}

/** 서버 시작 단계에서 실패했는지(앞 단계인 코드·DB 는 이미 전환된 상태. 되돌리지 않는다) */
export function isServerFailure(p: { phase: SwitchPhase; failure?: SwitchFailure | null }): boolean {
  return p.phase === 'failed' && p.failure !== null && p.failure !== undefined && serverOfStep(p.failure.step) !== null
}

/** 서버 시작 실패의 머리 문구 */
export function serverFailureText(p: { mode: SwitchMode; options: SwitchOptions }): string {
  if (p.mode === 'dbOnly') return 'DB 는 교체됐고 서버만 시작하지 못했습니다.'
  return p.options.skipDb ? '코드는 전환됐고 서버만 시작하지 못했습니다.' : '코드와 DB 는 전환됐고 서버만 시작하지 못했습니다.'
}

export function modeTitle(mode: SwitchMode): string {
  return mode === 'switch' ? '세팅' : mode === 'dbOnly' ? 'DB 교체' : 'DB 작업본 저장'
}

/** 이름 뒤에 방향 조사를 붙인다: 받침이 없거나 ㄹ 받침이면 "로", 그 외 받침이면 "으로" */
export function withRo(name: string): string {
  const code = name.charCodeAt(name.length - 1)
  if (Number.isNaN(code) || code < 0xac00 || code > 0xd7a3) return `${name}(으)로`
  const final = (code - 0xac00) % 28
  return final === 0 || final === 8 ? `${name}로` : `${name}으로`
}

/**
 * 진행 표시의 제목. 출발 업체는 넣지 않고 도착 업체만 보여 준다("B업체 세팅 중").
 * 되돌리는 중에는 돌아갈 업체가 도착지다.
 */
export function progressTitle(
  p: Pick<SwitchProgress, 'mode' | 'from' | 'to' | 'phase' | 'startedAt' | 'endedAt'> & { failure?: SwitchFailure | null }
): string {
  const what = `${p.to} ${modeTitle(p.mode)}`
  if (p.phase === 'failed' && isServerFailure(p)) return `${what}: 서버 시작 실패`
  switch (p.phase) {
    case 'running': return `${what} 중`
    case 'rollingBack': return p.mode === 'switch' && p.from !== '' ? `${withRo(p.from)} 되돌리는 중` : '되돌리는 중'
    case 'done': return `${what} 완료 (${formatMs((p.endedAt ?? p.startedAt) - p.startedAt)})`
    case 'failed': return `${what} 실패`
    default: return `${what} 취소됨`
  }
}

// ───────── 동시 실행 ─────────

/** items 를 limit 개씩 동시에 처리한다. 하나가 던지면 새 일은 시작하지 않고, 돌던 일이 끝난 뒤 그 오류를 던진다. */
export async function runPool<T, R>(items: readonly T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  let failed = false
  let error: unknown = null
  const loop = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const i = next++
      try {
        results[i] = await worker(items[i], i)
      } catch (e: unknown) {
        if (!failed) error = e
        failed = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, loop))
  if (failed) throw error
  return results
}
