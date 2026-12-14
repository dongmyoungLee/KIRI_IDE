import { shell } from 'electron'
import { IPC } from '@shared/ipc'
import type { ClientProfile } from '@shared/client'
import { SERVICE_IDS, serviceLabel } from '@shared/server'
import {
  DEFAULT_SWITCH_OPTIONS, dbSettingsBlocked, findStash, repoTargets, stashOwner,
  type RepoPreview, type SwitchMode, type SwitchOptions, type SwitchPreview, type SwitchProgress, type SwitchRequest, type SwitchStatus,
  type WorkCopyInfo
} from '@shared/switch'
import type { SettingsStore } from '../settingsStore'
import type { StateStore } from '../stateStore'
import type { ProfileStore } from '../profileStore'
import type { ServerRunner } from '../serverRunner'
import type { TerminalManager } from '../terminalManager'
import { decryptSecret } from '../secret'
import { workCopyInfo, workDir } from '../dbPaths'
import type { DumpImporter } from '../dumpImport'
import { importBusyText } from '@shared/dumpImport'
import { createGitOps } from '../gitSwitch'
import { createDbOps, type DbConfig } from '../dbService'
import { npmInstall, packageSnapshot } from '../depInstall'
import { SwitchConductor, type SwitchJob } from '../switchConductor'
import { handle } from './handle'

/** 전환이 진행 중인지 다른 IPC 가 물어보는 문 */
export interface SwitchGate {
  busy: () => boolean
  /** 막는 이유(할 일 실행 중 등). 없으면 전환 중 문구를 쓴다 */
  reason?: () => string
}

export const SWITCH_BUSY_TEXT = '업체 전환이 진행 중입니다. 끝난 뒤에 다시 시도해 주세요.'

/** 전환 중에는 서버 시작·업체 삭제 같은 동작을 막는다 */
export function assertNotSwitching(gate: SwitchGate): void {
  if (gate.busy()) throw new Error(gate.reason?.() ?? SWITCH_BUSY_TEXT)
}

function assertMode(mode: unknown): asserts mode is SwitchMode {
  if (mode !== 'switch' && mode !== 'dbOnly' && mode !== 'dbSave') throw new Error('알 수 없는 동작입니다.')
}

function readOptions(raw: unknown): SwitchOptions {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<SwitchOptions>
  return {
    saveWork: o.saveWork === true,
    skipDb: o.skipDb === true,
    dbSource: o.dbSource === 'work' ? 'work' : DEFAULT_SWITCH_OPTIONS.dbSource,
    skipStart: o.skipStart === true,
    allowAllIps: o.allowAllIps === true
  }
}

export interface SwitchIpcOptions {
  send(channel: string, payload: unknown): void
  /** 전환이 끝났을 때(알림 등) */
  onFinish(progress: SwitchProgress): void
  /** 할 일 대기열이 실행 중인지. 실행 중에는 화면에서 시작하는 전환을 막는다(대기열이 직접 전환한다). */
  todoBusy?: () => boolean
  /** 원본 → 로컬 덤프 가져오기. 덤프 경로·상태는 이것으로 읽고, 가져오는 중인 업체는 전환·DB 교체를 막는다 */
  dumps: DumpImporter
  /** 다른 곳(모두 빌드의 "DB 포함")이 지금 DB 를 내보내고 있으면 그 이유. 그동안은 전환·DB 교체를 시작하지 않는다 */
  dbBusy?: () => string
}

export const TODO_BUSY_TEXT = '할 일 실행 중입니다. 끝나거나 중단한 뒤에 다시 시도해 주세요.'

/** 다른 부품(할 일 대기열)이 지휘자를 쓰는 창구 */
export interface SwitchControl extends SwitchGate {
  /** 지금 코드가 맞춰져 있는 업체. 없으면 '' */
  active(): string
  /** 그 업체로 전환하고 끝날 때까지 기다린다. 시작조차 못 하면 던진다. */
  switchAndWait(target: string, options: SwitchOptions): Promise<SwitchProgress>
  cancel(): boolean
  /** 전환·DB 교체가 그 업체의 덤프 폴더를 쓰고 있으면 가져오기를 막는 이유. 없으면 '' */
  dumpBlocked(client: string): string
}

/** 설정에서 MySQL 접속 정보를 만든다. 비밀번호는 여기서만 풀고, DbOps 가 MYSQL_PWD 환경 변수로만 넘긴다 */
export function dbConfigFrom(store: SettingsStore): DbConfig {
  const s = store.load()
  let password: string
  try {
    password = decryptSecret(s.mysql.passwordEnc)
  } catch (e: unknown) {
    console.error('MySQL 비밀번호를 읽지 못했습니다', e instanceof Error ? e.name : '')
    throw new Error('저장된 MySQL 비밀번호를 읽지 못했습니다. 설정에서 다시 입력해 주세요.')
  }
  return {
    conn: { host: s.mysql.host, port: s.mysql.port, user: s.mysql.user, database: s.mysql.database, password },
    mysql: { file: s.tools.mysql, prefix: [] },
    mysqldump: { file: s.tools.mysqldump, prefix: [] }
  }
}

/** 스위치 지휘자를 화면과 잇는다. 화면은 업체 이름과 선택지만 보내고, 폴더·브랜치·명령은 항상 프로필과 설정에서 다시 읽는다. */
export function registerSwitchIpc(
  store: SettingsStore, state: StateStore, profiles: ProfileStore, runner: ServerRunner, terminals: TerminalManager, opt: SwitchIpcOptions
): SwitchControl {
  // 전환할 때 버리는 파일(런타임 파일)은 영구 삭제하지 않고 휴지통으로 보낸다
  const git = createGitOps(() => store.load().tools.git, {
    patterns: () => store.load().switchCleanup.patterns,
    trash: (path) => shell.trashItem(path)
  })

  const dbConfig = (): DbConfig => dbConfigFrom(store)

  const status = (): SwitchStatus => {
    const st = state.get()
    return { active: st.active, db: st.db, interrupted: conductor.busy ? null : st.switching }
  }
  const sendStatus = (): void => opt.send(IPC.switchStatusChanged, status())

  const conductor: SwitchConductor = new SwitchConductor({
    servers: runner,
    terminals,
    git,
    db: createDbOps(dbConfig),
    npm: { install: (dir, onLine) => npmInstall(dir, onLine) },
    packages: { snapshot: packageSnapshot },
    store: {
      setRunning: (info) => state.patch({ switching: info }),
      setActive: (client) => { state.patch({ active: client }); sendStatus() },
      getDb: () => state.get().db,
      setDb: (db) => { state.patch({ db }); sendStatus() },
      repoOwners: () => state.get().repoOwners,
      setRepoOwners: (keys, client) => {
        const next = { ...state.get().repoOwners }
        for (const k of keys) next[k] = client
        state.patch({ repoOwners: next })
      }
    },
    onProgress: (p) => opt.send(IPC.switchProgressChanged, p),
    onFinish: (p) => {
      sendStatus()
      opt.onFinish(p)
    }
  })

  const profileOf = (name: string): ClientProfile | null => {
    const found = profiles.list().find((c) => c.name === name)
    return found && found.status === 'registered' ? found.profile : null
  }

  /** internal: 할 일 대기열이 스스로 시작하는 전환(대기열 실행 중이어도 막지 않는다) */
  async function preview(mode: SwitchMode, target: string, internal = false): Promise<SwitchPreview> {
    const s = store.load()
    const st = state.get()
    const found = profiles.list().find((c) => c.name === target)
    const profile = found && found.status === 'registered' ? found.profile : null
    const from = mode === 'switch' ? st.active : target
    const out: SwitchPreview = {
      mode, from, to: target, allowed: false, reason: '', repos: [], commands: [],
      terminals: 0, database: s.mysql.database,
      dump: await opt.dumps.info(target),
      work: workCopyInfo(s.dataDir, target),
      dbBlocked: ''
    }
    const deny = (reason: string): SwitchPreview => ({ ...out, reason })

    if (!found) return deny('업체 폴더를 찾지 못했습니다.')
    if (found.status === 'unregistered') return deny('등록되지 않은 업체입니다. 먼저 등록해 주세요.')
    if (found.status === 'invalid' || !profile) return deny(found.error !== '' ? found.error : '개발환경.md 를 읽지 못했습니다.')
    if (conductor.busy) return deny('다른 전환이 진행 중입니다.')
    if (opt.todoBusy?.() === true && !internal) return deny(TODO_BUSY_TEXT)
    const dbBusy = opt.dbBusy?.() ?? ''
    if (dbBusy !== '') return deny(dbBusy)
    if (mode === 'switch' && target === st.active) return deny('이미 현재 업체입니다.')
    if (mode !== 'switch' && target !== st.active) return deny('현재 업체가 아닙니다. 먼저 이 업체로 전환해 주세요.')

    // 원본에서 가져오는 중이면 그 업체의 전환·DB 교체를 막는다(복사가 끝난 뒤의 덤프를 넣어야 한다)
    // (할 일 대기열의 전환은 DB 를 건너뛸 수 있으므로 여기서 막지 않고, DB 를 넣을 때만 switchAndWait·start 가 처리한다)
    if (mode !== 'dbSave' && !internal) {
      // 기존 업체 이행: 원본을 지정했는데 아직 가져온 적이 없고 로컬이 비어 있으면 지금 한 번 가져온다
      if (out.dump.importing?.phase !== 'running' && await opt.dumps.needsAutoImport(target)) {
        try {
          opt.dumps.start(target)
          out.dump = await opt.dumps.info(target)
        } catch (e: unknown) {
          console.error(`덤프 가져오기를 시작하지 못했습니다: ${target}`, e)
        }
      }
      const importing = out.dump.importing
      if (importing && importing.phase === 'running') return deny(importBusyText(importing))
    }

    for (const id of SERVICE_IDS) {
      const config = profile[id]
      if (config) out.commands.push({ service: id, command: config.command })
    }

    // DB 를 다룰 수 있는 상태인지
    out.dbBlocked = dbSettingsBlocked(s)
    if (out.dbBlocked === '' && mode !== 'dbSave' && out.dump.sqlCount === 0 && out.work.sqlCount === 0) {
      out.dbBlocked = out.dump.path === '' ? '데이터 폴더가 설정되지 않아 덤프 폴더를 정할 수 없습니다.'
        : out.dump.sourceState === 'unreachable' ? `원본 폴더에 연결할 수 없고 로컬 덤프도 없습니다: ${out.dump.source}`
          : out.dump.exists ? `덤프 폴더에 .sql 파일이 없습니다: ${out.dump.path}` : `덤프 폴더가 없습니다: ${out.dump.path}`
    }
    if (mode === 'dbOnly' && out.dbBlocked !== '') return deny(out.dbBlocked)
    if (mode === 'dbSave') {
      if (out.dbBlocked !== '') return deny(out.dbBlocked)
      if (s.tools.mysqldump.trim() === '') return deny('mysqldump 실행 파일 경로가 설정되지 않았습니다. 설정에서 지정해 주세요.')
      if (out.work.path === '') return deny('데이터 폴더가 설정되지 않았습니다. 설정에서 지정해 주세요.')
    }
    if (mode !== 'switch') return { ...out, allowed: true }

    const targets = repoTargets(profile)
    if (!targets.ok) return deny(targets.error)
    if (s.tools.git.trim() === '') return deny('git 실행 파일 경로가 설정되지 않았습니다. 설정에서 지정해 주세요.')
    const fromProfile = st.active === '' ? null : profileOf(st.active)
    const fromTargets = fromProfile ? repoTargets(fromProfile) : null
    const fromKeys = fromTargets && fromTargets.ok ? fromTargets.repos.map((r) => r.key) : []
    const repos: RepoPreview[] = []
    for (const repo of targets.repos) {
      const name = repo.services.map(serviceLabel).join('·')
      try {
        const current = await git.currentBranch(repo.path)
        const owner = stashOwner(repo.key, st.active, fromKeys, st.repoOwners)
        const dirty = owner !== '' && owner === target ? 0 : await git.dirtyCount(repo.path)
        const hasStash = findStash(await git.stashList(repo.path), target) !== null
        repos.push({ path: repo.path, services: repo.services, branch: repo.branch, current, dirty, stashAs: owner, hasStash })
      } catch (e: unknown) {
        console.error(`저장소를 읽지 못했습니다: ${repo.path}`, e)
        return deny(`${name} 폴더가 git 저장소가 아니거나 읽을 수 없습니다: ${repo.path}`)
      }
    }
    out.repos = repos
    out.terminals = st.active !== '' && st.active !== target ? terminals.countByClient(st.active) : 0
    return { ...out, allowed: true }
  }

  async function start(req: SwitchRequest, internal = false): Promise<SwitchProgress> {
    if (typeof req !== 'object' || req === null) throw new Error('잘못된 요청입니다.')
    if (opt.todoBusy?.() === true && !internal) throw new Error(TODO_BUSY_TEXT)
    const dbBusyNow = opt.dbBusy?.() ?? ''
    if (dbBusyNow !== '') throw new Error(dbBusyNow)
    if (req.resume === true) return conductor.resume()
    assertMode(req.mode)
    const target = String(req.target)
    const options = readOptions(req.options)
    const pv = await preview(req.mode, target, internal)
    if (!pv.allowed) throw new Error(pv.reason)
    const s = store.load()
    const st = state.get()
    const toProfile = profileOf(target)
    if (!toProfile) throw new Error('등록된 업체가 아닙니다.')

    const needsImport = req.mode === 'dbOnly' || (req.mode === 'switch' && !options.skipDb)
    if (needsImport) {
      const importing = opt.dumps.progressOf(target)
      if (importing && importing.phase === 'running') throw new Error(importBusyText(importing))
      if (pv.dbBlocked !== '') throw new Error(pv.dbBlocked)
      const source = options.dbSource === 'work' ? pv.work : pv.dump
      if (source.sqlCount === 0) throw new Error(options.dbSource === 'work' ? '작업본이 없습니다.' : `덤프 폴더에 .sql 파일이 없습니다: ${pv.dump.path}`)
    }
    const from = req.mode === 'switch' ? st.active : target
    if (req.mode === 'switch' && options.saveWork && from !== '') {
      if (s.tools.mysqldump.trim() === '' || s.tools.mysql.trim() === '') throw new Error('mysql / mysqldump 실행 파일 경로가 설정되지 않아 작업본을 저장할 수 없습니다.')
      if (s.dataDir.trim() === '') throw new Error('데이터 폴더가 설정되지 않아 작업본을 저장할 수 없습니다.')
    }
    const job: SwitchJob = {
      mode: req.mode, from, to: target, options,
      fromProfile: from === '' ? null : profileOf(from),
      toProfile,
      importDir: options.dbSource === 'work' ? pv.work.path : pv.dump.path,
      saveDir: workDir(s.dataDir, from === '' ? target : from)
    }
    // 미리보기 뒤 기다리는 사이에 빌드의 DB 내보내기가 시작됐을 수 있으므로 시작 직전에 한 번 더 본다
    const dbBusy = opt.dbBusy?.() ?? ''
    if (dbBusy !== '') throw new Error(dbBusy)
    return conductor.start(job)
  }

  handle(IPC.switchStatus, (): SwitchStatus => status())
  handle(IPC.switchProgress, (): SwitchProgress | null => conductor.progress)
  handle(IPC.switchPreview, (mode: SwitchMode, target: string): Promise<SwitchPreview> => {
    assertMode(mode)
    return preview(mode, String(target))
  })
  handle(IPC.switchStart, (req: SwitchRequest): Promise<SwitchProgress> => start(req))
  handle(IPC.switchCancel, (): boolean => conductor.cancel())
  handle(IPC.switchDismiss, (): void => conductor.dismiss())
  handle(IPC.switchDismissInterrupted, (): SwitchStatus => {
    if (!conductor.busy) state.patch({ switching: null })
    return status()
  })
  handle(IPC.switchWorkInfo, (client: string): WorkCopyInfo => {
    const name = String(client)
    if (name === '' || name === '.' || /[\\/:]/.test(name) || name.includes('..')) throw new Error('잘못된 파일 경로입니다.')
    return workCopyInfo(store.load().dataDir, name)
  })

  return {
    busy: () => conductor.busy,
    active: () => state.get().active,
    cancel: () => conductor.cancel(),
    dumpBlocked: (client: string): string => {
      const p = conductor.progress
      return conductor.busy && p !== null && p.to === client ? '업체 전환(DB 교체)이 진행 중이라 지금은 가져올 수 없습니다. 끝난 뒤에 다시 시도해 주세요.' : ''
    },
    async switchAndWait(target: string, options: SwitchOptions): Promise<SwitchProgress> {
      // 할 일 대기열의 전환: DB 를 넣는다면 이행이 필요한 덤프를 먼저 가져오고(진행 중이면 기다리고) 시작한다
      if (!options.skipDb) {
        try {
          await opt.dumps.ensureImported(target)
        } catch (e: unknown) {
          console.error(`덤프를 가져오지 못했습니다: ${target}`, e)
        }
      }
      const first = await start({ mode: 'switch', target, options }, true)
      await conductor.whenIdle()
      const last = conductor.progress
      return last && last.runId === first.runId ? last : first
    }
  }
}
