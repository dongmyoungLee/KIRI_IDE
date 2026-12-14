import type { ClientProfile } from '@shared/client'
import {
  SERVICE_IDS, isAlive, portsText, serviceLabel, statusLabel, type AllResult, type LogLevel, type ServerSnapshot, type ServiceId, type ServiceStatus
} from '@shared/server'
import type { KillResult } from '@shared/terminal'
import {
  STEP_LABELS, findStash, isCancellable, packageChanged, planRollback, planSteps, repoTargets, serverFailureText, serverOfStep, stashLabel, stashOwner,
  type DbState, type InterruptedSwitch, type JournalEntry, type PackageSnapshot, type RepoTarget, type RollbackItem,
  type StepId, type StepProgress, type SwitchMode, type SwitchOptions, type SwitchProgress
} from '@shared/switch'
import type { GitOps } from './gitSwitch'
import { DbError, type DbOps } from './dbService'
import { allowIpsNote } from './whitelist'
import { cleanedNote } from '@shared/runtimeFiles'

/** 서비스별로 서버가 준비될 때까지(running) 기다리는 시간. 넘으면 경고만 남기고 전환은 끝낸다(서버는 계속 뜬다). */
export const SERVER_SETTLE_TIMEOUT_MS = 180000

export interface ServerOps {
  snapshot(): ServerSnapshot
  stopAll(): Promise<AllResult>
  startAll(client: string, profile: ClientProfile): Promise<AllResult>
  waitUntilSettled(id: ServiceId, timeoutMs: number): Promise<ServiceStatus>
  /** 서비스 로그 패널에 한 줄을 남긴다(npm install 출력 등) */
  appendLog(id: ServiceId, text: string, level?: LogLevel): void
}
export interface TerminalOps {
  countByClient(client: string): number
  /** 그 업체의 터미널 프로세스를 모두 종료한다. Claude 탭은 대화를 이어 열 수 있게 대기 탭으로 남고, 셸 탭은 닫힌다 */
  parkByClient(client: string): Promise<KillResult>
}
export interface InstallOps {
  /** 그 폴더에서 npm install 을 돌린다. 실패하면 사유를 담아 던진다. */
  install(dir: string, onLine: (line: string) => void): Promise<void>
}
export interface PackageOps {
  /** package.json 과 lock 파일의 내용 해시 */
  snapshot(dir: string): PackageSnapshot
}
/** state.json 에 남기는 것들 */
export interface SwitchStore {
  setRunning(info: InterruptedSwitch | null): void
  setActive(client: string): void
  getDb(): DbState | null
  setDb(db: DbState | null): void
  repoOwners(): Record<string, string>
  setRepoOwners(keys: string[], client: string): void
}

export interface SwitchJob {
  mode: SwitchMode
  /** 현재 업체. 없으면 '' */
  from: string
  to: string
  options: SwitchOptions
  fromProfile: ClientProfile | null
  toProfile: ClientProfile
  /** 넣을 덤프 폴더(원본 또는 작업본) */
  importDir: string
  /** 현재 DB 를 저장할 작업본 폴더 */
  saveDir: string
}

export interface ConductorDeps {
  servers: ServerOps
  terminals: TerminalOps
  git: GitOps
  db: DbOps
  npm: InstallOps
  packages: PackageOps
  store: SwitchStore
  onProgress(progress: SwitchProgress): void
  /** 끝났을 때(완료·실패·취소) 한 번 */
  onFinish?(progress: SwitchProgress): void
  now?(): number
  serverTimeoutMs?: number
}

/** 한 번의 전환이 들고 다니는 것. 실패한 뒤 이어서 다시 시도할 때 그대로 쓴다. */
interface Context {
  job: SwitchJob
  repos: RepoTarget[]
  journal: JournalEntry[]
  pkgBefore: Map<string, PackageSnapshot>
  serversWereAlive: boolean
  dbTouched: boolean
}

type StepOutcome = { state: 'done' | 'skipped'; note: string }

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** 프로필에 등록된 서비스 */
function servicesOf(profile: ClientProfile): ServiceId[] {
  return SERVICE_IDS.filter((id) => profile[id] !== null)
}

/** 단계 결과 문구를 · 로 잇는다(빈 것은 뺀다) */
function joinNote(...parts: string[]): string {
  return parts.filter((p) => p !== '').join(' · ')
}

function repoName(repo: RepoTarget): string {
  return repo.services.map(serviceLabel).join('·')
}

/**
 * 스위치 지휘자. 서버·터미널·git·DB·npm 을 6장 순서대로 부르고, 진행 상황을 알리고, 실패하면 되돌린다.
 * DB 를 비우기 전의 실패와 취소는 브랜치와 보관분을 원래대로 되돌리고,
 * DB 를 비운 뒤의 실패는 되돌리지 않고 그 단계부터 다시 시도할 수 있게 둔다.
 */
export class SwitchConductor {
  private current: SwitchProgress | null = null
  private ctx: Context | null = null
  private running: Promise<void> | null = null
  private counter = 0

  constructor(private readonly deps: ConductorDeps) {}

  get busy(): boolean {
    return this.running !== null
  }

  /** 진행 중이거나 마지막으로 끝난 전환. 없으면 null */
  get progress(): SwitchProgress | null {
    return this.current ? this.copy() : null
  }

  /** 전환을 시작한다. 끝나기를 기다리지 않고 첫 진행 상태를 돌려준다. */
  start(job: SwitchJob): SwitchProgress {
    if (this.busy) throw new Error('이미 진행 중인 전환이 있습니다.')
    const targets = repoTargets(job.toProfile)
    if (job.mode === 'switch' && !targets.ok) throw new Error(targets.error)
    this.ctx = { job, repos: targets.ok ? targets.repos : [], journal: [], pkgBefore: new Map(), serversWereAlive: false, dbTouched: false }
    return this.launch(planSteps(job.mode, job.options, job.from, null, servicesOf(job.toProfile)))
  }

  /** 직전에 실패한 전환을 실패한 단계부터 이어서 한다 */
  resume(): SwitchProgress {
    if (this.busy) throw new Error('이미 진행 중인 전환이 있습니다.')
    const last = this.current
    if (!last || !this.ctx || last.phase !== 'failed' || last.resumeFrom === null) throw new Error('이어서 다시 시도할 전환이 없습니다.')
    const job = this.ctx.job
    return this.launch(planSteps(job.mode, job.options, job.from, last.resumeFrom, servicesOf(job.toProfile)))
  }

  /** 취소를 요청한다. 지금 단계가 끝난 뒤 멈추고 되돌린다. 취소할 수 없는 구간이면 false */
  cancel(): boolean {
    if (!this.current || !this.busy || !isCancellable(this.current)) return false
    this.current.cancelRequested = true
    this.emit()
    return true
  }

  /** 끝난 전환의 표시를 지운다 */
  dismiss(): void {
    if (this.busy) return
    this.current = null
    this.ctx = null
  }

  /** 진행 중인 전환이 끝날 때까지 기다린다 */
  async whenIdle(): Promise<void> {
    while (this.running) await this.running
  }

  // ───────── 내부 ─────────

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  private copy(): SwitchProgress {
    const p = this.current as SwitchProgress
    return {
      ...p, options: { ...p.options },
      steps: p.steps.map((s) => ({ ...s, warnings: [...s.warnings], count: s.count ? { ...s.count } : null })),
      failure: p.failure ? { ...p.failure } : null,
      rollback: p.rollback ? p.rollback.map((r) => ({ ...r })) : null
    }
  }

  private emit(): void {
    if (!this.current) return
    try {
      this.deps.onProgress(this.copy())
    } catch (e: unknown) {
      console.error('전환 진행 상황을 전달하지 못했습니다', e)
    }
  }

  private persist(fn: () => void): void {
    try {
      fn()
    } catch (e: unknown) {
      console.error('전환 상태를 기록하지 못했습니다', e)
    }
  }

  private launch(steps: StepProgress[]): SwitchProgress {
    const job = (this.ctx as Context).job
    this.current = {
      runId: ++this.counter, mode: job.mode, from: job.from, to: job.to, options: { ...job.options }, phase: 'running', steps,
      startedAt: this.now(), endedAt: null, cancelRequested: false, failure: null, rollback: null, dbPartial: false, resumeFrom: null
    }
    const first = this.copy()
    this.running = this.run()
      .catch((e: unknown) => console.error('전환 중 예기치 않은 오류', e))
      .finally(() => {
        this.running = null
        this.persist(() => this.deps.store.setRunning(null))
        if (this.current) {
          try {
            this.deps.onFinish?.(this.copy())
          } catch (e: unknown) {
            console.error('전환 완료를 알리지 못했습니다', e)
          }
        }
      })
    this.emit()
    return first
  }

  private async run(): Promise<void> {
    const p = this.current as SwitchProgress
    const ctx = this.ctx as Context
    for (const step of p.steps) {
      if (step.state !== 'pending') continue
      // 취소: 지금까지 끝난 단계만 되돌리고 멈춘다
      if (p.cancelRequested && !ctx.dbTouched && step.id !== 'restore' && serverOfStep(step.id) === null) {
        await this.rollback()
        this.finish('cancelled')
        return
      }
      // 서버 시작 단계는 서비스별로 나뉘어 있지만 함께 띄우고, 각 단계는 그 서비스가 준비될 때까지 진행 중으로 둔다
      if (serverOfStep(step.id) !== null) {
        await this.runServerSteps(ctx)
        continue
      }
      step.state = 'running'
      step.startedAt = this.now()
      this.persist(() => this.deps.store.setRunning({ mode: p.mode, from: p.from, to: p.to, step: step.id, at: step.startedAt }))
      this.emit()
      try {
        const out = await this.runStep(step, ctx)
        step.state = out.state
        step.note = out.note
        step.ms = this.now() - step.startedAt
        this.emit()
      } catch (e: unknown) {
        console.error(`전환 실패(${STEP_LABELS[step.id]})`, e)
        const text = message(e)
        step.state = 'failed'
        step.error = text
        step.ms = this.now() - step.startedAt
        const [head, ...rest] = text.split('\n')
        p.failure = { step: step.id, message: head, detail: rest.join('\n') }
        if (ctx.dbTouched) {
          // DB 를 이미 비웠으므로 되돌리지 않는다. 코드는 대상 업체 쪽에 머물고, 실패한 단계부터 다시 시도할 수 있다.
          p.dbPartial = step.id === 'dbImport'
          p.resumeFrom = step.id
          this.commitTarget(ctx)
        } else {
          this.emit()
          await this.rollback()
        }
        this.finish('failed')
        return
      }
    }
    if (p.mode !== 'dbSave') this.commitTarget(ctx)
    // 서버만 실패: 앞 단계(코드·DB)는 이미 끝났으므로 되돌리지 않고, 서버 단계부터 다시 시도할 수 있게 둔다
    const failedServers = p.steps.filter((s) => serverOfStep(s.id) !== null && s.state === 'failed')
    if (failedServers.length > 0) {
      p.failure = {
        step: failedServers[0].id,
        message: serverFailureText(p),
        detail: failedServers.map((s) => `${STEP_LABELS[s.id]}: ${s.error}`).join('\n')
      }
      p.resumeFrom = failedServers[0].id
      this.finish('failed')
      return
    }
    this.finish('done')
  }

  /** 코드와 DB 가 대상 업체 쪽으로 넘어간 것을 기록한다 */
  private commitTarget(ctx: Context): void {
    if (ctx.job.mode !== 'switch') return
    this.persist(() => {
      this.deps.store.setActive(ctx.job.to)
      this.deps.store.setRepoOwners(ctx.repos.map((r) => r.key), ctx.job.to)
    })
  }

  private finish(phase: SwitchProgress['phase']): void {
    const p = this.current as SwitchProgress
    p.phase = phase
    p.endedAt = this.now()
    this.emit()
  }

  private runStep(step: StepProgress, ctx: Context): Promise<StepOutcome> {
    switch (step.id) {
      case 'stop': return this.stepStop(ctx)
      case 'stash': return this.stepStash(step, ctx)
      case 'checkout': return this.stepCheckout(ctx)
      case 'dbSave': return this.stepDbSave(step, ctx)
      case 'dbImport': return this.stepDbImport(step, ctx)
      case 'install': return this.stepInstall(ctx)
      case 'restore': return this.stepRestore(step, ctx)
      case 'allowIps': return this.stepAllowIps(step)
      // 서버 시작 단계는 runServerSteps 가 함께 처리한다
      default: return Promise.resolve({ state: 'skipped', note: '' })
    }
  }

  private async stepStop(ctx: Context): Promise<StepOutcome> {
    const { servers, terminals } = this.deps
    const { job } = ctx
    const snap = servers.snapshot()
    const alive = SERVICE_IDS.some((id) => isAlive(snap.services[id]))
    const done: string[] = []
    const stopped = await servers.stopAll()
    if (!stopped.ok) {
      const failed = [stopped.frontend, stopped.backend].find((r) => r !== null && !r.ok)
      throw new Error(failed && !failed.ok ? failed.error : '서버를 종료하지 못했습니다.')
    }
    if (alive) {
      ctx.serversWereAlive = true
      done.push('서버 종료')
      // 되돌릴 때 다시 띄울 수 있는 것은 현재 업체의 서버뿐이다
      if (snap.active === job.from && job.fromProfile) ctx.journal.push({ kind: 'servers', client: job.from })
    }
    if (job.mode === 'switch' && job.from !== '' && job.from !== job.to) {
      const count = terminals.countByClient(job.from)
      // Claude 탭은 프로세스만 멈추고 탭은 남긴다(그 업체로 돌아와 탭을 보면 같은 대화를 이어 연다)
      const killed = await terminals.parkByClient(job.from)
      if (!killed.ok) throw new Error(`터미널 프로세스를 종료하지 못했습니다(PID ${killed.left.join(', ')}). 작업 관리자에서 직접 종료해 주세요.`)
      if (count > 0) done.push(`터미널 ${count}개 종료`)
    }
    return done.length > 0 ? { state: 'done', note: done.join(', ') } : { state: 'skipped', note: '실행 중인 서버 없음' }
  }

  /**
   * 서버가 실행 중에 만드는 런타임 파일(설정의 "전환할 때 버리는 파일", 추적 안 되는 것만)을 휴지통으로 보낸다.
   * 서버는 이미 종료된 뒤다. 보관분에 들어가지 않고 브랜치 전환도 막지 않게 한다. 치우지 못한 파일은 경고만 남기고 계속한다.
   */
  private async cleanRuntime(step: StepProgress, repo: RepoTarget): Promise<number> {
    try {
      const r = await this.deps.git.cleanRuntime(repo.path)
      if (r.failed.length > 0) step.warnings.push(`${repoName(repo)}: 런타임 파일을 휴지통으로 옮기지 못해 건너뛰었습니다: ${r.failed.join(', ')}`)
      return r.removed.length
    } catch (e: unknown) {
      console.error('런타임 파일 정리 실패', e)
      step.warnings.push(`${repoName(repo)}: 런타임 파일을 정리하지 못했습니다. ${message(e)}`)
      return 0
    }
  }

  private async stepStash(step: StepProgress, ctx: Context): Promise<StepOutcome> {
    const { git, packages, store } = this.deps
    const { job } = ctx
    // 의존성 비교의 기준은 무엇도 건드리기 전의 상태다
    for (const repo of ctx.repos) if (!ctx.pkgBefore.has(repo.key)) ctx.pkgBefore.set(repo.key, packages.snapshot(repo.path))
    const fromTargets = job.fromProfile ? repoTargets(job.fromProfile) : null
    const fromKeys = fromTargets && fromTargets.ok ? fromTargets.repos.map((r) => r.key) : []
    const owners = store.repoOwners()
    const notes: string[] = []
    let cleaned = 0
    for (const repo of ctx.repos) cleaned += await this.cleanRuntime(step, repo)
    const tail = cleanedNote(cleaned)
    for (const repo of ctx.repos) {
      const owner = stashOwner(repo.key, job.from, fromKeys, owners)
      // 이미 대상 업체의 것인 변경은 그대로 둔다
      if (owner !== '' && owner === job.to) continue
      const dirty = await git.dirtyCount(repo.path)
      if (dirty === 0) continue
      const hash = await git.stashPush(repo.path, stashLabel(owner, new Date(this.now())))
      if (hash === null) continue
      ctx.journal.push({ kind: 'stash', repo: repo.path, hash })
      notes.push(`${repoName(repo)} ${dirty}개 파일(${owner === '' ? '이름 없음' : owner})`)
    }
    if (notes.length > 0) return { state: 'done', note: joinNote(`${notes.join(', ')} 보관`, tail) }
    return tail !== '' ? { state: 'done', note: joinNote('변경 없음', tail) } : { state: 'skipped', note: '변경 없음' }
  }

  private async stepCheckout(ctx: Context): Promise<StepOutcome> {
    const { git } = this.deps
    const notes: string[] = []
    for (const repo of ctx.repos) {
      const branch = await git.currentBranch(repo.path)
      if (branch === repo.branch) continue
      const hash = await git.headHash(repo.path)
      const how = await git.checkout(repo.path, repo.branch)
      ctx.journal.push({ kind: 'checkout', repo: repo.path, branch, hash })
      notes.push(`${repoName(repo)} ${repo.branch}${how === 'tracked' ? '(origin 에서 추적 브랜치 생성)' : ''}`)
    }
    return notes.length > 0 ? { state: 'done', note: notes.join(', ') } : { state: 'skipped', note: '이미 같은 브랜치' }
  }

  private count(step: StepProgress, unit: string): (done: number, total: number) => void {
    return (done, total) => {
      step.count = { done, total, unit }
      this.emit()
    }
  }

  private async stepDbSave(step: StepProgress, ctx: Context): Promise<StepOutcome> {
    const n = await this.deps.db.dump(ctx.job.saveDir, this.count(step, '테이블'))
    return { state: 'done', note: `테이블 ${n}개를 ${ctx.job.from} 작업본으로 저장` }
  }

  private async stepDbImport(step: StepProgress, ctx: Context): Promise<StepOutcome> {
    const { db, store } = this.deps
    const { job } = ctx
    const before = store.getDb()
    const next: DbState = { client: job.to, kind: job.options.dbSource, at: this.now(), partial: true }
    // 도중에 앱이 꺼져도 DB 가 온전하지 않다는 것이 남도록 먼저 기록한다
    this.persist(() => store.setDb(next))
    try {
      const n = await db.replace(job.importDir, this.count(step, '파일'))
      ctx.dbTouched = true
      this.persist(() => store.setDb({ ...next, at: this.now(), partial: false }))
      return { state: 'done', note: `${job.options.dbSource === 'work' ? '작업본' : '원본 덤프'} ${n}개 파일` }
    } catch (e: unknown) {
      if (e instanceof DbError && !e.emptied) this.persist(() => store.setDb(before))
      else ctx.dbTouched = true
      throw e
    }
  }

  private async stepInstall(ctx: Context): Promise<StepOutcome> {
    const { npm, packages, servers } = this.deps
    const notes: string[] = []
    for (const repo of ctx.repos) {
      const before = ctx.pkgBefore.get(repo.key)
      if (!before || !packageChanged(before, packages.snapshot(repo.path))) continue
      const service = repo.services[0]
      servers.appendLog(service, `npm install (${repo.path})`)
      try {
        await npm.install(repo.path, (line) => servers.appendLog(service, line))
      } catch (e: unknown) {
        servers.appendLog(service, `npm install 실패: ${message(e)}`, 'error')
        throw new Error(`${repoName(repo)} 의존성 설치에 실패했습니다.\n${message(e)}`)
      }
      // 다시 시도할 때 같은 설치를 반복하지 않게 기준을 옮긴다
      ctx.pkgBefore.set(repo.key, packages.snapshot(repo.path))
      notes.push(repoName(repo))
    }
    return notes.length > 0 ? { state: 'done', note: `${notes.join(', ')} npm install` } : { state: 'skipped', note: 'package.json 변경 없음' }
  }

  private async stepRestore(step: StepProgress, ctx: Context): Promise<StepOutcome> {
    const { git } = this.deps
    const notes: string[] = []
    let cleaned = 0
    let settled = 0
    for (const repo of ctx.repos) {
      try {
        const entry = findStash(await git.stashList(repo.path), ctx.job.to)
        if (entry) {
          const r = await git.stashPop(repo.path, entry.hash)
          if (!r.ok) {
            const files = r.conflicts.length > 0 ? `충돌 파일: ${r.conflicts.join(', ')}` : r.message
            step.warnings.push(`${repoName(repo)}: 보관된 수정사항을 꺼내다 충돌이 났습니다. 보관분은 지우지 않고 남겨 두었습니다. ${files}`.trim())
            continue
          }
          notes.push(repoName(repo))
          cleaned += r.cleaned ?? 0
        }
        // 예전에 런타임 파일 때문에 꺼내다 막혀 남은 같은 업체의 보관분: 이미 반영된 것이면 남은 새 파일만 되살리고 정리한다
        const s = await git.settleStale(repo.path, ctx.job.to)
        settled += s.settled
        cleaned += s.cleaned
        for (const left of s.left) step.warnings.push(`${repoName(repo)}: 예전에 꺼내지 못한 보관분이 남아 있습니다(${left}). git stash list 로 확인해 주세요.`)
      } catch (e: unknown) {
        console.error('보관분 복원 실패', e)
        step.warnings.push(`${repoName(repo)}: 보관된 수정사항을 확인하지 못했습니다. ${message(e)}`)
      }
    }
    const tail = joinNote(settled > 0 ? `남은 보관분 ${settled}개 정리` : '', cleanedNote(cleaned))
    if (notes.length > 0) return { state: 'done', note: joinNote(`${notes.join(', ')} 복원`, tail) }
    if (tail !== '') return { state: 'done', note: joinNote(step.warnings.length > 0 ? '충돌' : '', tail) }
    return step.warnings.length > 0 ? { state: 'done', note: '충돌' } : { state: 'skipped', note: '보관된 수정사항 없음' }
  }

  /**
   * IP 모두 허용(DB 를 넣은 뒤, 서버 시작 앞). "실패해도 계속" 단계다: 코드·DB 전환은 이미 끝났으므로
   * 실패를 던지지 않고(되돌리기·중단 없음) 경고로 남긴 뒤 다음 단계(서버 시작)로 간다.
   */
  private async stepAllowIps(step: StepProgress): Promise<StepOutcome> {
    try {
      const r = await this.deps.db.allowAllIps()
      return { state: r.kind === 'done' ? 'done' : 'skipped', note: allowIpsNote(r) }
    } catch (e: unknown) {
      console.error('IP 모두 허용 실패', e)
      step.warnings.push(`IP 모두 허용을 하지 못했습니다(전환은 계속합니다). ${message(e)}`)
      return { state: 'done', note: '실패 — 경고 참고' }
    }
  }

  /**
   * 아직 대기 중인 서버 시작 단계(서비스별)를 함께 처리한다: 서버를 한 번에 띄우고, 각 단계는 그 서비스가 준비될 때(running)까지 진행 중이다.
   *   준비됨 → 완료("포트 81, 8082")
   *   제한 시간 안에 준비되지 않음 → 실패가 아니라 완료(경고) "아직 시작 중". 서버는 계속 뜬다.
   *   준비 전에 죽음·시작하지 못함 → 그 단계만 실패. 앞 단계는 되돌리지 않는다(run 이 마무리한다).
   */
  private async runServerSteps(ctx: Context): Promise<void> {
    const p = this.current as SwitchProgress
    const { servers } = this.deps
    const { job } = ctx
    const steps = p.steps.filter((s) => s.state === 'pending' && serverOfStep(s.id) !== null)
    if (steps.length === 0) return
    const startedAt = this.now()
    for (const s of steps) {
      s.state = 'running'
      s.startedAt = startedAt
    }
    this.persist(() => this.deps.store.setRunning({ mode: p.mode, from: p.from, to: p.to, step: steps[0].id, at: startedAt }))
    this.emit()
    const end = (s: StepProgress, state: StepProgress['state'], text: string): void => {
      s.state = state
      if (state === 'failed') s.error = text
      else s.note = text
      s.ms = this.now() - s.startedAt
      this.emit()
    }
    if (job.mode === 'dbOnly' && !ctx.serversWereAlive) {
      for (const s of steps) end(s, 'skipped', '서버가 꺼져 있었음')
      return
    }
    const timeout = this.deps.serverTimeoutMs ?? SERVER_SETTLE_TIMEOUT_MS
    let result: AllResult
    try {
      result = await servers.startAll(job.to, job.toProfile)
    } catch (e: unknown) {
      console.error('서버 시작 실패', e)
      for (const s of steps) end(s, 'failed', `서버를 시작하지 못했습니다. ${message(e)}`)
      return
    }
    await Promise.all(steps.map(async (s) => {
      const id = serverOfStep(s.id) as ServiceId
      try {
        const r = result[id]
        if (r === null) return end(s, 'skipped', '프로필에 없음')
        if (!r.ok) return end(s, 'failed', r.error)
        const status = await servers.waitUntilSettled(id, timeout)
        if (status.state === 'running') return end(s, 'done', portsText(status))
        if (status.state === 'starting') {
          s.warnings.push(`${serviceLabel(id)}: ${Math.round(timeout / 1000)}초 안에 준비되지 않아 기다리지 않고 마쳤습니다. 서버는 계속 시작 중이니 현황 탭에서 확인해 주세요.`)
          return end(s, 'done', '아직 시작 중 — 현황에서 계속 확인')
        }
        end(s, 'failed', `${statusLabel(status)}${status.error !== '' ? ` (${status.error})` : ''}`)
      } catch (e: unknown) {
        console.error(`서버 시작 실패(${id})`, e)
        end(s, 'failed', `서버를 시작하지 못했습니다. ${message(e)}`)
      }
    }))
  }

  /** 지금까지 한 일을 거꾸로 되돌린다. 실패해도 멈추지 않고 결과를 모은다. */
  private async rollback(): Promise<void> {
    const p = this.current as SwitchProgress
    const ctx = this.ctx as Context
    const { git, servers } = this.deps
    const actions = planRollback(ctx.journal)
    ctx.journal = []
    if (actions.length === 0) return
    p.phase = 'rollingBack'
    p.rollback = []
    this.emit()
    for (const a of actions) {
      let item: RollbackItem
      try {
        if (a.kind === 'checkout') {
          await git.checkoutRef(a.repo, a.ref, a.detached)
          item = { label: `브랜치를 ${a.detached ? a.ref.slice(0, 8) : a.ref} (으)로 되돌림`, ok: true, message: a.repo }
        } else if (a.kind === 'pop') {
          const r = await git.stashPop(a.repo, a.hash)
          item = r.ok
            ? { label: '보관한 수정사항을 다시 꺼냄', ok: true, message: a.repo }
            : { label: '보관한 수정사항을 꺼내지 못함(보관분은 남아 있음)', ok: false, message: `${a.repo}\n${r.conflicts.length > 0 ? `충돌 파일: ${r.conflicts.join(', ')}` : r.message}` }
        } else {
          const profile = ctx.job.fromProfile
          const r = profile ? await servers.startAll(a.client, profile) : null
          item = r && r.ok
            ? { label: `${a.client} 서버를 다시 시작함`, ok: true, message: '' }
            : { label: `${a.client} 서버를 다시 시작하지 못함`, ok: false, message: '현황 탭에서 직접 시작해 주세요.' }
        }
      } catch (e: unknown) {
        console.error('되돌리기 실패', e)
        const what = a.kind === 'checkout' ? '브랜치를 되돌리지 못함' : a.kind === 'pop' ? '보관한 수정사항을 꺼내지 못함' : '서버를 다시 시작하지 못함'
        item = { label: what, ok: false, message: message(e) }
      }
      p.rollback.push(item)
      this.emit()
    }
  }
}
