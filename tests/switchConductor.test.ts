import { describe, expect, it } from 'vitest'
import type { ClientProfile, ServiceConfig } from '../src/shared/client'
import { emptySnapshot, stoppedStatus, type AllResult, type ServerSnapshot, type ServiceId, type ServiceStatus } from '../src/shared/server'
import {
  parseStashLabel, repoKey,
  type DbState, type InterruptedSwitch, type PackageSnapshot, type StashEntry, type StepState, type SwitchOptions, type SwitchProgress
} from '../src/shared/switch'
import type { CleanResult, GitOps, PopResult, SettleResult } from '../src/main/gitSwitch'
import { DbError } from '../src/main/dbService'
import { SwitchConductor, type ConductorDeps, type SwitchJob } from '../src/main/switchConductor'
import type { AllowIpsResult } from '../src/main/whitelist'

const FE = 'C:\\w\\fe'
const BE = 'C:\\w\\be'
const OPT: SwitchOptions = { saveWork: false, skipDb: false, dbSource: 'original' }

function svc(path: string, branch: string): ServiceConfig {
  return { path, branch, command: 'npm run dev', cwd: '.', url: 'http://localhost:3000' }
}
const A: ClientProfile = { frontend: svc(FE, 'a-fe'), backend: svc(BE, 'a-be'), favorite: false }
const B: ClientProfile = { frontend: svc(FE, 'b-fe'), backend: svc(BE, 'b-be'), favorite: false }

interface RepoState { branch: string; dirty: number; stashes: StashEntry[]; pkg: Record<string, PackageSnapshot> }

/** 가짜 부품들. 부른 순서를 calls 에 남기고, fail 에 이름을 넣어 두면 그 호출이 실패한다. */
function world() {
  const calls: string[] = []
  const fail = new Map<string, unknown>()
  const repos: Record<string, RepoState> = {
    [FE]: { branch: 'a-fe', dirty: 0, stashes: [], pkg: { 'a-fe': { 'package.json': 'p1' }, 'b-fe': { 'package.json': 'p1' } } },
    [BE]: { branch: 'a-be', dirty: 0, stashes: [], pkg: { 'a-be': { 'package.json': 'p1' }, 'b-be': { 'package.json': 'p1' } } }
  }
  const state = {
    active: 'A업체', db: null as DbState | null, running: null as InterruptedSwitch | null, owners: {} as Record<string, string>,
    runningSeen: [] as string[]
  }
  let snapshot: ServerSnapshot = emptySnapshot()
  let settle: ServiceStatus = { ...stoppedStatus(), state: 'running' }
  const settleBy: Partial<Record<ServiceId, ServiceStatus>> = {}
  let allowResult: AllowIpsResult = { kind: 'done', table: 'whitelist', changed: 2, already: 0, skipped: 0 }
  let terminalCount = 0
  let hashSeq = 0
  const logs: string[] = []
  const progress: SwitchProgress[] = []
  const finished: SwitchProgress[] = []
  const hooks: { before?: (call: string) => void } = {}
  const pops = new Map<string, PopResult>()
  const cleanCalls: string[] = []
  const runtime: Record<string, CleanResult> = {}
  const stale: Record<string, SettleResult> = {}

  const hit = (call: string): void => {
    calls.push(call)
    hooks.before?.(call)
    if (fail.has(call)) throw fail.get(call)
  }
  const short = (repo: string): string => (repo === FE ? 'fe' : repo === BE ? 'be' : repo)

  const git: GitOps = {
    async currentBranch(repo) { return repos[repo].branch },
    async headHash(repo) { return `head-${short(repo)}` },
    async dirtyCount(repo) { return repos[repo].dirty },
    async stashPush(repo, label) {
      hit(`stash:${short(repo)}`)
      const hash = `s${++hashSeq}`
      repos[repo].stashes.unshift({ index: 0, hash, subject: `On ${repos[repo].branch}: ${label}` })
      repos[repo].stashes.forEach((s, i) => { s.index = i })
      repos[repo].dirty = 0
      return hash
    },
    async stashList(repo) { return repos[repo].stashes.map((s) => ({ ...s })) },
    async stashPop(repo, hash) {
      hit(`pop:${short(repo)}:${hash}`)
      const forced = pops.get(hash)
      if (forced) return forced
      repos[repo].stashes = repos[repo].stashes.filter((s) => s.hash !== hash)
      repos[repo].dirty = 1
      return { ok: true }
    },
    async checkout(repo, branch) {
      hit(`checkout:${short(repo)}:${branch}`)
      repos[repo].branch = branch
      return 'switched'
    },
    async checkoutRef(repo, ref, detached) {
      hit(`back:${short(repo)}:${ref}${detached ? ':detached' : ''}`)
      repos[repo].branch = detached ? '' : ref
    },
    // 런타임 파일 정리와 남은 보관분 정리는 호출 순서(calls)에 넣지 않고 따로 기록한다
    async cleanRuntime(repo) {
      cleanCalls.push(`clean:${short(repo)}:${repos[repo].dirty}`)
      return runtime[repo] ?? { removed: [], failed: [] }
    },
    async settleStale(repo, client) {
      cleanCalls.push(`settle:${short(repo)}:${client}`)
      return stale[repo] ?? { settled: 0, left: [], cleaned: 0 }
    }
  }

  const deps: ConductorDeps = {
    git,
    servers: {
      snapshot: () => snapshot,
      async stopAll(): Promise<AllResult> {
        hit('stopAll')
        snapshot = emptySnapshot()
        return { ok: true, frontend: { ok: true }, backend: { ok: true } }
      },
      async startAll(client): Promise<AllResult> {
        hit(`startAll:${client}`)
        return { ok: true, frontend: { ok: true }, backend: { ok: true } }
      },
      async waitUntilSettled(id: ServiceId) {
        calls.push(`wait:${id}`)
        return settleBy[id] ?? settle
      },
      appendLog(id, text) { logs.push(`${id}:${text}`) }
    },
    terminals: {
      countByClient: () => terminalCount,
      async parkByClient(client) {
        hit(`killTerminals:${client}`)
        return { ok: true, closed: terminalCount, left: [] }
      }
    },
    db: {
      async replace(dir, onProgress) {
        hit(`replace:${dir}`)
        onProgress(0, 2)
        onProgress(2, 2)
        return 2
      },
      async dump(dir, onProgress) {
        hit(`dump:${dir}`)
        onProgress(3, 3)
        return 3
      },
      async allowAllIps() {
        hit('allowIps')
        return allowResult
      }
    },
    npm: {
      async install(dir, onLine) {
        hit(`npm:${short(dir)}`)
        onLine('added 1 package')
      }
    },
    packages: { snapshot: (dir) => repos[dir].pkg[repos[dir].branch] ?? { 'package.json': null } },
    store: {
      setRunning(info) {
        state.running = info
        if (info) state.runningSeen.push(info.step)
      },
      setActive(c) { state.active = c },
      getDb: () => state.db,
      setDb(db) { state.db = db },
      repoOwners: () => state.owners,
      setRepoOwners(keys, client) { for (const k of keys) state.owners[k] = client }
    },
    onProgress: (p) => progress.push(p),
    onFinish: (p) => finished.push(p),
    now: () => new Date(2026, 11, 3, 14, 0, 0).getTime(),
    serverTimeoutMs: 50
  }

  const job = (over: Partial<SwitchJob> = {}): SwitchJob => ({
    mode: 'switch', from: 'A업체', to: 'B업체', options: OPT, fromProfile: A, toProfile: B,
    importDir: 'D:\\data\\B업체\\db', saveDir: 'D:\\data\\A업체\\db-work', ...over
  })

  return {
    calls, fail, repos, state, logs, progress, finished, hooks, pops, deps, job, cleanCalls, runtime, stale,
    conductor: new SwitchConductor(deps),
    setSnapshot(s: ServerSnapshot) { snapshot = s },
    setSettle(s: ServiceStatus) { settle = s },
    setSettleFor(id: ServiceId, s: ServiceStatus) { settleBy[id] = s },
    setAllowResult(r: AllowIpsResult) { allowResult = r },
    setTerminals(n: number) { terminalCount = n }
  }
}

function running(active: string): ServerSnapshot {
  const up: ServiceStatus = { ...stoppedStatus(), state: 'running', pid: 1 }
  return { active, services: { frontend: up, backend: up } }
}

async function runJob(w: ReturnType<typeof world>, over: Partial<SwitchJob> = {}): Promise<SwitchProgress> {
  w.conductor.start(w.job(over))
  await w.conductor.whenIdle()
  return w.conductor.progress as SwitchProgress
}

const states = (p: SwitchProgress): StepState[] => p.steps.map((s) => s.state)
const step = (p: SwitchProgress, id: string) => p.steps.find((s) => s.id === id)

describe('SwitchConductor: 정상 전환', () => {
  it('8단계를 순서대로 부르고 대상 업체를 활성으로 기록한다', async () => {
    const w = world()
    w.setSnapshot(running('A업체'))
    w.setTerminals(2)
    w.repos[FE].dirty = 3
    const p = await runJob(w)
    expect(w.calls).toEqual([
      'stopAll', 'killTerminals:A업체',
      'stash:fe',
      'checkout:fe:b-fe', 'checkout:be:b-be',
      'replace:D:\\data\\B업체\\db',
      'startAll:B업체', 'wait:backend', 'wait:frontend'
    ])
    expect(p.phase).toBe('done')
    expect(states(p)).toEqual(['done', 'done', 'done', 'skipped', 'done', 'skipped', 'skipped', 'done', 'done'])
    expect(step(p, 'stop')?.note).toBe('서버 종료, 터미널 2개 종료')
    expect(step(p, 'stash')?.note).toBe('프론트엔드 3개 파일(A업체) 보관')
    expect(step(p, 'dbImport')?.count).toEqual({ done: 2, total: 2, unit: '파일' })
    expect(step(p, 'install')?.note).toBe('package.json 변경 없음')
    expect(w.state.active).toBe('B업체')
    expect(w.state.db).toMatchObject({ client: 'B업체', kind: 'original', partial: false })
    expect(w.state.owners).toEqual({ [repoKey(FE)]: 'B업체', [repoKey(BE)]: 'B업체' })
    expect(w.state.running).toBeNull()
    expect(w.state.runningSeen).toEqual(['stop', 'stash', 'checkout', 'dbImport', 'install', 'restore', 'startBackend'])
    expect(parseStashLabel(w.repos[FE].stashes[0].subject)).toEqual({ client: 'A업체', stamp: '20261203-140000' })
    expect(w.finished).toHaveLength(1)
    expect(w.finished[0].phase).toBe('done')
    expect(p.endedAt).not.toBeNull()
  })

  it('단계가 바뀔 때마다 진행 상황을 알린다', async () => {
    const w = world()
    await runJob(w)
    const seen = w.progress.map((p) => p.steps.find((s) => s.state === 'running')?.id ?? '-')
    expect(seen.filter((id, i) => id !== '-' && id !== seen[i - 1])).toEqual(['stop', 'stash', 'checkout', 'dbImport', 'install', 'restore', 'startBackend', 'startFrontend'])
    expect(w.progress[0].phase).toBe('running')
    expect(w.progress[w.progress.length - 1].phase).toBe('done')
  })

  it('서버 단계는 서비스별로 함께 진행 중이 되고, 준비되면 듣는 포트를 적는다. 완료는 모든 서버 단계가 끝난 뒤다', async () => {
    const w = world()
    w.setSettleFor('backend', { ...stoppedStatus(), state: 'running', ports: [81, 8082] })
    w.setSettleFor('frontend', { ...stoppedStatus(), state: 'running', ports: [8080] })
    const p = await runJob(w)
    const both = w.progress.find((x) => step(x, 'startBackend')?.state === 'running' && step(x, 'startFrontend')?.state === 'running')
    expect(both?.phase).toBe('running')
    expect(step(p, 'startBackend')).toMatchObject({ state: 'done', note: '포트 81, 8082' })
    expect(step(p, 'startFrontend')).toMatchObject({ state: 'done', note: '포트 8080' })
    // 완료(done)는 마지막 서버 단계가 끝난 뒤에 한 번만
    const unfinished = (x: SwitchProgress): boolean => x.steps.some((s) => s.state === 'running' || s.state === 'pending')
    expect(w.progress.filter((x) => x.phase === 'done').some(unfinished)).toBe(false)
    expect(w.progress.filter(unfinished).every((x) => x.phase === 'running')).toBe(true)
    expect(w.finished.map((x) => x.phase)).toEqual(['done'])
  })

  it('포트를 확인하지 못하고 준비된 서비스는 그렇게 적는다', async () => {
    const w = world()
    w.setSettleFor('backend', { ...stoppedStatus(), state: 'running', noPort: true })
    const p = await runJob(w)
    expect(step(p, 'startBackend')?.note).toBe('포트 확인 못 함')
  })

  it('서버가 준비 전에 죽으면 그 단계만 실패하고, 앞 단계는 되돌리지 않으며 서버 단계부터 다시 시도할 수 있다', async () => {
    const w = world()
    w.setSettleFor('backend', { ...stoppedStatus(), state: 'exited', exitCode: 1 })
    const p = await runJob(w)
    expect(p.phase).toBe('failed')
    expect(step(p, 'startBackend')).toMatchObject({ state: 'failed', error: '종료됨(코드 1)' })
    expect(step(p, 'startFrontend')?.state).toBe('done')
    expect(p.failure).toEqual({ step: 'startBackend', message: '코드와 DB 는 전환됐고 서버만 시작하지 못했습니다.', detail: '백엔드 서버 시작: 종료됨(코드 1)' })
    expect(p.resumeFrom).toBe('startBackend')
    expect(p.rollback).toBeNull()
    expect(w.calls.some((c) => c.startsWith('back:') || c.startsWith('pop:'))).toBe(false)
    expect(w.state.active).toBe('B업체')
    // 다시 시도: 서버 단계만 다시 한다
    w.setSettleFor('backend', { ...stoppedStatus(), state: 'running', ports: [81] })
    w.calls.length = 0
    w.conductor.resume()
    await w.conductor.whenIdle()
    const again = w.conductor.progress as SwitchProgress
    expect(again.phase).toBe('done')
    expect(w.calls).toEqual(['startAll:B업체', 'wait:backend', 'wait:frontend'])
    expect(step(again, 'checkout')?.note).toBe('이전 시도에서 완료')
  })

  it('등록된 서비스의 서버 단계만 있다', async () => {
    const w = world()
    const C: ClientProfile = { frontend: null, backend: B.backend, favorite: false }
    const p = await runJob(w, { toProfile: C })
    expect(p.steps.map((s) => s.id).slice(-2)).toEqual(['restore', 'startBackend'])
  })

  it('현재 업체가 없으면 이름 없는 이름표로 보관하고 터미널은 건드리지 않는다', async () => {
    const w = world()
    w.state.active = ''
    w.repos[BE].dirty = 1
    const p = await runJob(w, { from: '', fromProfile: null, options: { ...OPT, saveWork: true } })
    expect(w.calls).not.toContain('killTerminals:')
    expect(w.calls.some((c) => c.startsWith('dump:'))).toBe(false)
    expect(parseStashLabel(w.repos[BE].stashes[0].subject)).toEqual({ client: '', stamp: '20261203-140000' })
    expect(step(p, 'stop')?.state).toBe('skipped')
    expect(step(p, 'dbSave')?.note).toBe('현재 업체 없음')
    expect(p.phase).toBe('done')
  })

  it('이미 같은 브랜치면 전환을 건너뛰고, 변경이 없으면 보관을 건너뛴다', async () => {
    const w = world()
    w.repos[FE].branch = 'b-fe'
    w.repos[BE].branch = 'b-be'
    const p = await runJob(w)
    expect(w.calls.some((c) => c.startsWith('checkout:') || c.startsWith('stash:'))).toBe(false)
    expect(step(p, 'stash')?.note).toBe('변경 없음')
    expect(step(p, 'checkout')).toMatchObject({ state: 'skipped', note: '이미 같은 브랜치' })
  })

  it('작업본 저장을 고르면 DB 교체 전에 현재 업체의 작업본 폴더로 저장한다', async () => {
    const w = world()
    const p = await runJob(w, { options: { ...OPT, saveWork: true } })
    const dump = w.calls.indexOf('dump:D:\\data\\A업체\\db-work')
    expect(dump).toBeGreaterThan(w.calls.indexOf('checkout:be:b-be'))
    expect(dump).toBeLessThan(w.calls.indexOf('replace:D:\\data\\B업체\\db'))
    expect(step(p, 'dbSave')?.note).toBe('테이블 3개를 A업체 작업본으로 저장')
  })

  it('가벼운 전환(DB 교체·서버 시작 건너뛰기): 브랜치와 보관분만 다루고 DB 와 서버는 건드리지 않는다', async () => {
    const w = world()
    w.state.db = { client: 'A업체', kind: 'original', at: 1, partial: false }
    w.repos[BE].dirty = 2
    const p = await runJob(w, { options: { ...OPT, skipDb: true, skipStart: true } })
    expect(w.calls).toEqual(['stopAll', 'killTerminals:A업체', 'stash:be', 'checkout:fe:b-fe', 'checkout:be:b-be'])
    expect(states(p)).toEqual(['skipped', 'done', 'done', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped'])
    expect(step(p, 'startBackend')?.note).toBe('건너뛰기 선택')
    expect(step(p, 'startFrontend')?.note).toBe('건너뛰기 선택')
    expect(p.phase).toBe('done')
    expect(w.state.active).toBe('B업체')
    expect(w.state.db).toEqual({ client: 'A업체', kind: 'original', at: 1, partial: false })
  })

  it('DB 교체를 건너뛰면 DB 를 건드리지 않고 DB 기록도 그대로다', async () => {
    const w = world()
    w.state.db = { client: 'A업체', kind: 'original', at: 1, partial: false }
    const p = await runJob(w, { options: { ...OPT, skipDb: true } })
    expect(w.calls.some((c) => c.startsWith('replace:'))).toBe(false)
    expect(w.state.db?.client).toBe('A업체')
    expect(p.phase).toBe('done')
    expect(w.state.active).toBe('B업체')
  })

  it('작업본을 고르면 DB 기록에 작업본으로 남는다', async () => {
    const w = world()
    const p = await runJob(w, { options: { ...OPT, dbSource: 'work' }, importDir: 'D:\\data\\B업체\\db-work' })
    expect(w.calls).toContain('replace:D:\\data\\B업체\\db-work')
    expect(w.state.db).toMatchObject({ client: 'B업체', kind: 'work', partial: false })
    expect(step(p, 'dbImport')?.note).toBe('작업본 2개 파일')
  })

  it('package.json 이 달라진 저장소에서만 npm install 을 돌리고 출력을 그 서비스 로그로 보낸다', async () => {
    const w = world()
    w.repos[BE].pkg['b-be'] = { 'package.json': 'p2' }
    const p = await runJob(w)
    expect(w.calls.filter((c) => c.startsWith('npm:'))).toEqual(['npm:be'])
    expect(w.calls.indexOf('npm:be')).toBeGreaterThan(w.calls.indexOf('replace:D:\\data\\B업체\\db'))
    expect(w.calls.indexOf('npm:be')).toBeLessThan(w.calls.indexOf('startAll:B업체'))
    expect(w.logs).toEqual([`backend:npm install (${BE})`, 'backend:added 1 package'])
    expect(step(p, 'install')).toMatchObject({ state: 'done', note: '백엔드 npm install' })
  })

  it('대상 업체 이름표의 보관분을 꺼낸다', async () => {
    const w = world()
    w.repos[FE].stashes = [
      { index: 0, hash: 'x1', subject: 'On b-fe: kiri:C업체:20261201-100000' },
      { index: 1, hash: 'x2', subject: 'On b-fe: kiri:B업체:20261202-100000' },
      { index: 2, hash: 'x3', subject: 'On b-fe: kiri:B업체:20261101-100000' }
    ]
    const p = await runJob(w)
    expect(w.calls.filter((c) => c.startsWith('pop:'))).toEqual(['pop:fe:x2'])
    expect(w.calls.indexOf('pop:fe:x2')).toBeLessThan(w.calls.indexOf('startAll:B업체'))
    expect(step(p, 'restore')).toMatchObject({ state: 'done', note: '프론트엔드 복원' })
  })

  it('복원 충돌은 실패가 아니라 경고로 남기고 전환을 끝낸다', async () => {
    const w = world()
    w.repos[FE].stashes = [{ index: 0, hash: 'x2', subject: 'On b-fe: kiri:B업체:20261202-100000' }]
    w.pops.set('x2', { ok: false, conflicts: ['src/app.js', 'README.md'], message: 'CONFLICT' })
    const p = await runJob(w)
    expect(p.phase).toBe('done')
    const restore = step(p, 'restore')
    expect(restore?.state).toBe('done')
    expect(restore?.warnings).toHaveLength(1)
    expect(restore?.warnings[0]).toContain('충돌 파일: src/app.js, README.md')
    expect(w.calls).toContain('startAll:B업체')
    expect(w.state.active).toBe('B업체')
  })

  it('서버를 멈춘 뒤 보관하기 전에 두 저장소의 런타임 파일을 치우고, 결과 문구에 덧붙인다', async () => {
    const w = world()
    w.setSnapshot(running('A업체'))
    w.repos[FE].dirty = 2
    w.runtime[FE] = { removed: ['data/a.db', 'data/a.db-wal'], failed: [] }
    w.runtime[BE] = { removed: ['data/b.db'], failed: ['data/b.db-shm'] }
    w.hooks.before = (call) => { if (call === 'stash:fe') w.calls.push(`cleaned-before-stash:${w.cleanCalls.length}`) }
    const p = await runJob(w)
    expect(w.cleanCalls.slice(0, 2)).toEqual(['clean:fe:2', 'clean:be:0'])
    expect(w.calls).toContain('cleaned-before-stash:2')
    expect(w.calls.indexOf('stopAll')).toBeLessThan(w.calls.indexOf('stash:fe'))
    const stash = step(p, 'stash')
    expect(stash?.note).toBe('프론트엔드 2개 파일(A업체) 보관 · 런타임 파일 3개 정리')
    expect(stash?.warnings).toEqual(['백엔드: 런타임 파일을 휴지통으로 옮기지 못해 건너뛰었습니다: data/b.db-shm'])
    expect(p.phase).toBe('done')
  })

  it('보관할 변경이 없어도 런타임 파일을 치웠으면 완료로 적는다', async () => {
    const w = world()
    w.runtime[BE] = { removed: ['data/b.db'], failed: [] }
    const p = await runJob(w)
    expect(step(p, 'stash')).toMatchObject({ state: 'done', note: '변경 없음 · 런타임 파일 1개 정리' })
  })

  it('복원: 꺼내며 치운 런타임 파일과 남은 보관분 정리를 문구에 덧붙이고, 정리하지 못한 보관분은 경고로 알린다', async () => {
    const w = world()
    w.repos[FE].stashes = [{ index: 0, hash: 'x2', subject: 'On b-fe: kiri:B업체:20261202-100000' }]
    w.pops.set('x2', { ok: true, cleaned: 2, recovered: true })
    w.stale[BE] = { settled: 1, left: ['On b-be: kiri:B업체:20261101-100000'], cleaned: 1 }
    const p = await runJob(w)
    expect(w.cleanCalls).toContain('settle:fe:B업체')
    expect(w.cleanCalls).toContain('settle:be:B업체')
    const restore = step(p, 'restore')
    expect(restore?.note).toBe('프론트엔드 복원 · 남은 보관분 1개 정리 · 런타임 파일 3개 정리')
    expect(restore?.warnings).toEqual(['백엔드: 예전에 꺼내지 못한 보관분이 남아 있습니다(On b-be: kiri:B업체:20261101-100000). git stash list 로 확인해 주세요.'])
  })

  it('복원이 충돌하면 그 저장소의 남은 보관분은 정리하지 않는다', async () => {
    const w = world()
    w.repos[FE].stashes = [{ index: 0, hash: 'x2', subject: 'On b-fe: kiri:B업체:20261202-100000' }]
    w.pops.set('x2', { ok: false, conflicts: [], message: 'data/x.txt already exists, no checkout' })
    await runJob(w)
    expect(w.cleanCalls).not.toContain('settle:fe:B업체')
    expect(w.cleanCalls).toContain('settle:be:B업체')
  })

  it('서버가 제한 시간 안에 준비되지 않으면 실패가 아니라 "아직 시작 중" 완료(경고)로 마무리한다', async () => {
    const w = world()
    w.setSettle({ ...stoppedStatus(), state: 'starting' })
    const p = await runJob(w)
    expect(p.phase).toBe('done')
    expect(step(p, 'startBackend')).toMatchObject({ state: 'done', note: '아직 시작 중 — 현황에서 계속 확인' })
    expect(step(p, 'startBackend')?.warnings).toEqual(['백엔드: 0초 안에 준비되지 않아 기다리지 않고 마쳤습니다. 서버는 계속 시작 중이니 현황 탭에서 확인해 주세요.'])
    expect(step(p, 'startFrontend')?.warnings).toEqual(['프론트엔드: 0초 안에 준비되지 않아 기다리지 않고 마쳤습니다. 서버는 계속 시작 중이니 현황 탭에서 확인해 주세요.'])
  })

  it('다른 폴더를 쓰는 업체로 갈 때는 그 폴더를 마지막으로 쓴 업체 이름으로 보관한다', async () => {
    const w = world()
    const other = 'C:\\w\\other'
    w.repos[other] = { branch: 'main', dirty: 2, stashes: [], pkg: {} }
    w.state.owners[repoKey(other)] = 'Z업체'
    const C: ClientProfile = { frontend: null, backend: svc(other, 'c-main'), favorite: false }
    const p = await runJob(w, { to: 'C업체', toProfile: C })
    expect(p.phase).toBe('done')
    expect(parseStashLabel(w.repos[other].stashes[0].subject)?.client).toBe('Z업체')
    expect(w.repos[FE].branch).toBe('a-fe')
    expect(w.state.owners[repoKey(other)]).toBe('C업체')
  })
})

describe('SwitchConductor: 실패와 되돌리기', () => {
  it('브랜치 전환이 실패하면 이미 바꾼 브랜치와 보관분을 되돌리고 서버를 다시 띄운다', async () => {
    const w = world()
    w.setSnapshot(running('A업체'))
    w.repos[FE].dirty = 1
    w.repos[BE].dirty = 2
    w.fail.set('checkout:be:b-be', new Error('b-be 브랜치를 찾지 못했습니다(로컬과 origin 모두 없음): C:\\w\\be\nfatal: 상세'))
    const p = await runJob(w)
    expect(p.phase).toBe('failed')
    expect(p.failure).toEqual({ step: 'checkout', message: 'b-be 브랜치를 찾지 못했습니다(로컬과 origin 모두 없음): C:\\w\\be', detail: 'fatal: 상세' })
    expect(w.calls.slice(w.calls.indexOf('checkout:be:b-be') + 1)).toEqual(['back:fe:a-fe', 'pop:be:s2', 'pop:fe:s1', 'startAll:A업체'])
    expect(p.rollback?.map((r) => r.ok)).toEqual([true, true, true, true])
    expect(p.resumeFrom).toBeNull()
    expect(p.dbPartial).toBe(false)
    expect(w.repos[FE].branch).toBe('a-fe')
    expect(w.repos[FE].stashes).toEqual([])
    expect(w.state.active).toBe('A업체')
    expect(w.state.running).toBeNull()
    expect(states(p).slice(2)).toEqual(['failed', 'skipped', 'pending', 'pending', 'pending', 'pending', 'pending'])
    expect(w.calls.some((c) => c.startsWith('replace:'))).toBe(false)
  })

  it('분리된 HEAD 에서 출발했으면 그 커밋으로 되돌린다', async () => {
    const w = world()
    w.repos[FE].branch = ''
    w.fail.set('checkout:be:b-be', new Error('실패'))
    await runJob(w)
    expect(w.calls).toContain('back:fe:head-fe:detached')
  })

  it('되돌리기가 실패해도 나머지를 계속하고 결과에 남긴다', async () => {
    const w = world()
    w.repos[FE].dirty = 1
    w.fail.set('checkout:be:b-be', new Error('실패'))
    w.fail.set('back:fe:a-fe', new Error('되돌리기 불가'))
    const p = await runJob(w)
    expect(p.rollback?.map((r) => r.ok)).toEqual([false, true])
    expect(p.rollback?.[0].message).toBe('되돌리기 불가')
    expect(w.calls).toContain('pop:fe:s1')
  })

  it('작업본 저장이 실패하면 DB 를 건드리지 않고 되돌린다', async () => {
    const w = world()
    w.fail.set('dump:D:\\data\\A업체\\db-work', new DbError('2개 중 1개 테이블을 저장하지 못했습니다: users', false))
    const p = await runJob(w, { options: { ...OPT, saveWork: true } })
    expect(p.failure?.step).toBe('dbSave')
    expect(w.calls.some((c) => c.startsWith('replace:'))).toBe(false)
    expect(w.calls.filter((c) => c.startsWith('back:'))).toEqual(['back:be:a-be', 'back:fe:a-fe'])
    expect(w.state.active).toBe('A업체')
  })

  it('DB 를 비우기 전에 실패하면(접속 불가 등) 되돌리고 DB 기록도 원래대로 둔다', async () => {
    const w = world()
    w.state.db = { client: 'A업체', kind: 'work', at: 5, partial: false }
    w.fail.set('replace:D:\\data\\B업체\\db', new DbError('DB(app_db)의 테이블 목록을 읽지 못했습니다.\nERROR 2003', false))
    const p = await runJob(w)
    expect(p.phase).toBe('failed')
    expect(p.dbPartial).toBe(false)
    expect(p.resumeFrom).toBeNull()
    expect(p.rollback).toHaveLength(2)
    expect(w.state.db).toEqual({ client: 'A업체', kind: 'work', at: 5, partial: false })
    expect(w.state.active).toBe('A업체')
  })

  it('DB 를 비운 뒤 실패하면 되돌리지 않고, 일부만 채워졌다고 기록하고, 그 단계부터 다시 시도할 수 있다', async () => {
    const w = world()
    w.repos[FE].dirty = 1
    w.fail.set('replace:D:\\data\\B업체\\db', new DbError('3개 중 1개 파일을 넣지 못했습니다: bad.sql\nERROR 1064', true, ['bad.sql']))
    const p = await runJob(w)
    expect(p.phase).toBe('failed')
    expect(p.failure).toEqual({ step: 'dbImport', message: '3개 중 1개 파일을 넣지 못했습니다: bad.sql', detail: 'ERROR 1064' })
    expect(p.dbPartial).toBe(true)
    expect(p.resumeFrom).toBe('dbImport')
    expect(p.rollback).toBeNull()
    expect(w.calls.some((c) => c.startsWith('back:') || c.startsWith('pop:'))).toBe(false)
    expect(w.repos[FE].branch).toBe('b-fe')
    expect(w.state.active).toBe('B업체')
    expect(w.state.db).toMatchObject({ client: 'B업체', partial: true })
    expect(w.calls).not.toContain('startAll:B업체')

    // 다시 시도: DB 교체부터 이어서 한다
    w.fail.clear()
    w.calls.length = 0
    w.conductor.resume()
    await w.conductor.whenIdle()
    const again = w.conductor.progress as SwitchProgress
    expect(w.calls).toEqual(['replace:D:\\data\\B업체\\db', 'startAll:B업체', 'wait:backend', 'wait:frontend'])
    expect(again.phase).toBe('done')
    expect(states(again)).toEqual(['done', 'done', 'done', 'skipped', 'done', 'skipped', 'skipped', 'done', 'done'])
    expect(again.steps[0].note).toBe('이전 시도에서 완료')
    expect(again.runId).toBe(p.runId + 1)
    expect(w.state.db).toMatchObject({ client: 'B업체', partial: false })
  })

  it('DB 를 바꾼 뒤 npm install 이 실패하면 되돌리지 않고 설치부터 다시 시도할 수 있다', async () => {
    const w = world()
    w.repos[FE].pkg['b-fe'] = { 'package.json': 'p2' }
    w.fail.set('npm:fe', new Error('npm ERR! code E404'))
    const p = await runJob(w)
    expect(p.failure?.step).toBe('install')
    expect(p.failure?.message).toBe('프론트엔드 의존성 설치에 실패했습니다.')
    expect(p.failure?.detail).toBe('npm ERR! code E404')
    expect(p.resumeFrom).toBe('install')
    expect(p.dbPartial).toBe(false)
    expect(p.rollback).toBeNull()
    expect(w.state.active).toBe('B업체')
    expect(w.logs[w.logs.length - 1]).toBe('frontend:npm install 실패: npm ERR! code E404')

    w.fail.clear()
    w.calls.length = 0
    w.conductor.resume()
    await w.conductor.whenIdle()
    expect(w.calls).toEqual(['npm:fe', 'startAll:B업체', 'wait:backend', 'wait:frontend'])
    expect(w.conductor.progress?.phase).toBe('done')
  })

  it('DB 를 건너뛴 전환에서 npm install 이 실패하면 브랜치를 되돌린다', async () => {
    const w = world()
    w.repos[FE].pkg['b-fe'] = { 'package.json': 'p2' }
    w.fail.set('npm:fe', new Error('npm ERR!'))
    const p = await runJob(w, { options: { ...OPT, skipDb: true } })
    expect(p.resumeFrom).toBeNull()
    expect(p.rollback).toHaveLength(2)
    expect(w.repos[FE].branch).toBe('a-fe')
    expect(w.state.active).toBe('A업체')
  })

  it('터미널을 종료하지 못하면 멈춘다', async () => {
    const w = world()
    w.setSnapshot(running('A업체'))
    w.deps.terminals.parkByClient = async () => ({ ok: false, closed: 0, left: [4321] })
    const p = await runJob(w)
    expect(p.failure?.step).toBe('stop')
    expect(p.failure?.message).toContain('PID 4321')
    expect(w.calls).toEqual(['stopAll', 'startAll:A업체'])
  })

  it('이어서 할 전환이 없으면 resume 은 던진다', async () => {
    const w = world()
    expect(() => w.conductor.resume()).toThrow('이어서 다시 시도할 전환이 없습니다.')
    await runJob(w)
    expect(() => w.conductor.resume()).toThrow('이어서 다시 시도할 전환이 없습니다.')
  })
})

describe('SwitchConductor: 취소와 동시 실행', () => {
  it('취소하면 지금 단계가 끝난 뒤 멈추고 되돌린다', async () => {
    const w = world()
    w.repos[FE].dirty = 1
    w.hooks.before = (call) => {
      if (call === 'stash:fe') expect(w.conductor.cancel()).toBe(true)
    }
    const p = await runJob(w)
    expect(p.phase).toBe('cancelled')
    expect(p.cancelRequested).toBe(true)
    expect(w.calls).toEqual(['stopAll', 'killTerminals:A업체', 'stash:fe', 'pop:fe:s1'])
    expect(step(p, 'stash')?.state).toBe('done')
    expect(step(p, 'checkout')?.state).toBe('pending')
    expect(p.rollback).toEqual([{ label: '보관한 수정사항을 다시 꺼냄', ok: true, message: FE }])
    expect(w.state.active).toBe('A업체')
    expect(w.finished[0].phase).toBe('cancelled')
  })

  it('DB 교체 중에는 취소할 수 없다', async () => {
    const w = world()
    let answer: boolean | null = null
    w.hooks.before = (call) => {
      if (call.startsWith('replace:')) answer = w.conductor.cancel()
    }
    const p = await runJob(w)
    expect(answer).toBe(false)
    expect(p.phase).toBe('done')
  })

  it('진행 중에는 다른 전환을 시작할 수 없고, 끝나면 다시 할 수 있다', async () => {
    const w = world()
    w.conductor.start(w.job())
    expect(w.conductor.busy).toBe(true)
    expect(() => w.conductor.start(w.job())).toThrow('이미 진행 중인 전환이 있습니다.')
    await w.conductor.whenIdle()
    expect(w.conductor.busy).toBe(false)
    w.conductor.dismiss()
    expect(w.conductor.progress).toBeNull()
    expect(() => w.conductor.start(w.job({ from: 'B업체', to: 'A업체', fromProfile: B, toProfile: A }))).not.toThrow()
    await w.conductor.whenIdle()
  })

  it('전환할 수 없는 프로필이면 시작하지 않고 던진다', () => {
    const w = world()
    const bad: ClientProfile = { frontend: null, backend: null, favorite: false }
    expect(() => w.conductor.start(w.job({ toProfile: bad }))).toThrow('프로필에 프론트엔드와 백엔드가 모두 없습니다.')
    expect(w.conductor.busy).toBe(false)
  })
})

describe('SwitchConductor: IP 모두 허용', () => {
  const ALLOW: SwitchOptions = { ...OPT, allowAllIps: true }

  it('고르지 않으면 단계가 없고 부르지도 않는다', async () => {
    const w = world()
    const p = await runJob(w)
    expect(step(p, 'allowIps')).toBeUndefined()
    expect(w.calls).not.toContain('allowIps')
  })

  it('고르면 DB 교체 바로 뒤, 서버 시작 앞에서 실행하고 결과를 적는다', async () => {
    const w = world()
    const p = await runJob(w, { options: ALLOW })
    const ids = p.steps.map((s) => s.id)
    expect(ids.indexOf('allowIps')).toBe(ids.indexOf('dbImport') + 1)
    expect(w.calls.indexOf('allowIps')).toBeGreaterThan(w.calls.indexOf('replace:D:\\data\\B업체\\db'))
    expect(w.calls.indexOf('allowIps')).toBeLessThan(w.calls.indexOf('startAll:B업체'))
    expect(step(p, 'allowIps')).toMatchObject({ state: 'done', note: 'whitelist 2개 행에 * 추가' })
    expect(p.phase).toBe('done')
  })

  it('테이블이나 열이 없으면 건너뜀으로 적는다', async () => {
    const w = world()
    w.setAllowResult({ kind: 'noTable' })
    expect(step(await runJob(w, { options: ALLOW }), 'allowIps')).toMatchObject({ state: 'skipped', note: 'whitelist 테이블 없음 — 건너뜀' })
    const w2 = world()
    w2.setAllowResult({ kind: 'noColumn', table: 'whitelist' })
    expect(step(await runJob(w2, { options: ALLOW }), 'allowIps')).toMatchObject({ state: 'skipped', note: 'deviceIds 열 없음 — 건너뜀' })
  })

  it('실패해도 되돌리지 않고 경고로 남긴 뒤 서버 시작까지 계속한다', async () => {
    const w = world()
    w.fail.set('allowIps', new DbError('whitelist 를 고치지 못했습니다.\nERROR 1146', false))
    const p = await runJob(w, { options: ALLOW })
    expect(p.phase).toBe('done')
    expect(p.rollback).toBeNull()
    expect(step(p, 'allowIps')?.state).toBe('done')
    expect(step(p, 'allowIps')?.warnings[0]).toContain('IP 모두 허용을 하지 못했습니다(전환은 계속합니다)')
    expect(w.calls).toContain('startAll:B업체')
    expect(w.state.active).toBe('B업체')
  })

  it('DB 만 다시 넣기에서도 DB 교체 뒤에 한다', async () => {
    const w = world()
    w.setSnapshot(running('A업체'))
    const p = await runJob(w, { mode: 'dbOnly', from: 'A업체', to: 'A업체', toProfile: A, importDir: 'D:\\data\\A업체\\db', options: ALLOW })
    expect(p.steps.map((s) => s.id)).toEqual(['stop', 'dbImport', 'allowIps', 'startBackend', 'startFrontend'])
    expect(w.calls.slice(0, 3)).toEqual(['stopAll', 'replace:D:\\data\\A업체\\db', 'allowIps'])
  })

  it('DB 를 교체하지 않는 전환에서는 건너뛴다', async () => {
    const w = world()
    const p = await runJob(w, { options: { ...ALLOW, skipDb: true } })
    expect(step(p, 'allowIps')).toMatchObject({ state: 'skipped', note: 'DB 를 교체하지 않음' })
    expect(w.calls).not.toContain('allowIps')
  })
})

describe('SwitchConductor: DB 만 다시 넣기와 작업본 저장', () => {
  it('DB 만 다시 넣기: 서버가 떠 있었으면 내렸다가 다시 띄우고 git 은 건드리지 않는다', async () => {
    const w = world()
    w.setSnapshot(running('A업체'))
    w.setTerminals(1)
    const p = await runJob(w, { mode: 'dbOnly', from: 'A업체', to: 'A업체', toProfile: A, importDir: 'D:\\data\\A업체\\db' })
    expect(w.calls).toEqual(['stopAll', 'replace:D:\\data\\A업체\\db', 'startAll:A업체', 'wait:backend', 'wait:frontend'])
    expect(p.steps.map((s) => s.id)).toEqual(['stop', 'dbImport', 'startBackend', 'startFrontend'])
    expect(p.phase).toBe('done')
    expect(w.state.db).toMatchObject({ client: 'A업체', kind: 'original', partial: false })
  })

  it('DB 만 다시 넣기: 서버가 꺼져 있었으면 시작하지 않는다', async () => {
    const w = world()
    const p = await runJob(w, { mode: 'dbOnly', from: 'A업체', to: 'A업체', toProfile: A, importDir: 'D:\\data\\A업체\\db' })
    expect(w.calls).toEqual(['stopAll', 'replace:D:\\data\\A업체\\db'])
    expect(step(p, 'startBackend')).toMatchObject({ state: 'skipped', note: '서버가 꺼져 있었음' })
    expect(step(p, 'startFrontend')).toMatchObject({ state: 'skipped', note: '서버가 꺼져 있었음' })
  })

  it('작업본 저장: 저장만 하고 활성 업체와 DB 기록은 그대로다', async () => {
    const w = world()
    w.state.db = { client: 'A업체', kind: 'original', at: 1, partial: false }
    const p = await runJob(w, { mode: 'dbSave', from: 'A업체', to: 'A업체', toProfile: A })
    expect(w.calls).toEqual(['dump:D:\\data\\A업체\\db-work'])
    expect(p.phase).toBe('done')
    expect(w.state.active).toBe('A업체')
    expect(w.state.db).toEqual({ client: 'A업체', kind: 'original', at: 1, partial: false })
  })
})
