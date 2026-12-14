import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Transform, type TransformCallback } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ClientProfile, DumpFolderInfo } from '@shared/client'
import type { DumpFileStamp, DumpImportProgress, DumpImportRecord } from '@shared/dumpImport'
import {
  IMPORT_META_FILE, defaultDumpDir, dumpFolderInfo, dumpSourceOf, pathsOverlap, readImportRecord, samePath, scanSqlFiles
} from './dbPaths'

/** 가져오는 동안 복사본을 모아 두는 임시 폴더 이름 끝 */
export const IMPORTING_SUFFIX = '.importing'
/** 교체로 밀려난 이전 로컬 덤프를 잠깐 두는 폴더 이름 끝. 휴지통으로 옮기지 못하면 그대로 남는다 */
export const PREV_SUFFIX = '.prev'
/** 진행률을 화면에 보내는 최소 간격 */
const PROGRESS_MS = 250

export const NO_DATA_DIR_TEXT = '데이터 폴더가 설정되지 않아 덤프를 복사할 곳이 없습니다. 설정에서 데이터 폴더를 먼저 지정해 주세요.'

/** 파일이나 폴더를 휴지통으로 보내는 함수(Electron 의 shell.trashItem). 테스트에서는 가짜를 넣는다 */
export type TrashFn = (path: string) => Promise<void>

export class ImportCancelled extends Error {
  constructor() {
    super('가져오기를 취소했습니다.')
    this.name = 'ImportCancelled'
  }
}

export interface CopyStep { filesDone: number; fileCount: number; bytesDone: number; bytesTotal: number; currentFile: string }

export interface ImportOptions {
  trash: TrashFn
  signal?: AbortSignal
  onProgress?(step: CopyStep): void
  now?(): number
}

export interface ImportResult {
  record: DumpImportRecord
  /** 함께 알릴 것(이전 덤프를 휴지통으로 옮기지 못함). 없으면 '' */
  note: string
}

const READ_FAIL_CODES = new Set(['ENOENT', 'ENOTDIR', 'EIO', 'ENODEV', 'ENXIO', 'EBUSY', 'EACCES', 'EPERM', 'ENOTCONN', 'UNKNOWN'])

/** 복사 중 오류를 사용자 문구로 */
function copyErrorText(e: unknown, source: string, file: string): string {
  const code = (e as NodeJS.ErrnoException).code ?? ''
  if (code === 'ENOSPC') return '디스크 공간이 부족해 덤프를 복사하지 못했습니다.'
  if (READ_FAIL_CODES.has(code)) return `원본 파일을 읽지 못했습니다(연결이 끊겼을 수 있습니다): ${join(source, file)}`
  return `덤프를 복사하지 못했습니다: ${file}\n${e instanceof Error ? e.message : String(e)}`
}

/** 취소됐는지(함수로 물어 TS 가 앞의 확인으로 값을 좁히지 않게 한다) */
function aborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true
}

function isAbort(e: unknown, signal?: AbortSignal): boolean {
  return aborted(signal) || (e instanceof Error && e.name === 'AbortError')
}

function removeQuietly(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true })
  } catch (e: unknown) {
    console.error(`임시 폴더를 지우지 못했습니다: ${path}`, e)
  }
}

/** 이미 있으면 .prev-2, .prev-3 … */
function freePrevDir(dest: string): string {
  const first = `${dest}${PREV_SUFFIX}`
  if (!existsSync(first)) return first
  for (let n = 2; ; n++) if (!existsSync(`${first}-${n}`)) return `${first}-${n}`
}

function isEmptyDir(path: string): boolean {
  try {
    return readdirSync(path).length === 0
  } catch {
    return false
  }
}

/**
 * 다 복사한 임시 폴더를 로컬 덤프 폴더 자리에 놓는다. 이전 로컬 덤프는 .prev 로 옮긴 뒤 휴지통으로 보낸다(영구 삭제하지 않는다).
 * 휴지통으로 옮기지 못하면 .prev 로 남겨 두고 그 사실을 돌려준다. 바꿔치기에 실패하면 이전 덤프를 제자리로 되돌린다.
 */
async function swapIn(tmp: string, dest: string, trash: TrashFn): Promise<string> {
  const failText = `로컬 덤프 폴더를 바꾸지 못했습니다. 폴더나 파일이 다른 프로그램에서 열려 있는지 확인해 주세요: ${dest}`
  let prev = ''
  try {
    if (existsSync(dest)) {
      // 빈 폴더(등록할 때 만들어 둔 것)는 휴지통에 보낼 것이 없다
      if (isEmptyDir(dest)) rmdirSync(dest)
      else {
        prev = freePrevDir(dest)
        renameSync(dest, prev)
      }
    }
  } catch (e: unknown) {
    console.error(`로컬 덤프 폴더를 옮기지 못했습니다: ${dest}`, e)
    removeQuietly(tmp)
    throw new Error(failText)
  }
  try {
    renameSync(tmp, dest)
  } catch (e: unknown) {
    console.error(`가져온 덤프를 제자리에 놓지 못했습니다: ${dest}`, e)
    if (prev !== '') {
      try {
        renameSync(prev, dest)
      } catch (re: unknown) {
        console.error(`이전 덤프를 되돌리지 못했습니다: ${prev}`, re)
      }
    }
    removeQuietly(tmp)
    throw new Error(failText)
  }
  if (prev === '') return ''
  try {
    await trash(prev)
    return ''
  } catch (e: unknown) {
    console.error(`이전 덤프를 휴지통으로 옮기지 못했습니다: ${prev}`, e)
    return `이전 덤프를 휴지통으로 옮기지 못해 남겨 두었습니다: ${prev}`
  }
}

/**
 * 원본 폴더 바로 아래의 .sql 을 로컬 덤프 폴더로 가져온다(스트림 복사).
 * 먼저 {dest}.importing 에 다 복사하고 가져온 기록을 쓴 뒤에 바꿔치기한다. 도중에 실패·취소하면 임시 폴더만 지우고 기존 로컬 덤프는 그대로다.
 * 원본 폴더는 읽기만 한다.
 */
export async function importDumps(source: string, dest: string, opt: ImportOptions): Promise<ImportResult> {
  const now = opt.now ?? Date.now
  if (pathsOverlap(source, dest)) throw new Error('원본 폴더가 로컬 덤프 폴더와 겹쳐 복사하지 않습니다.')
  if (opt.signal?.aborted === true) throw new ImportCancelled()
  let files: DumpFileStamp[]
  try {
    files = await scanSqlFiles(source)
  } catch (e: unknown) {
    console.error(`원본 덤프 폴더를 읽지 못했습니다: ${source}`, e)
    throw new Error(`원본 폴더에 연결할 수 없습니다: ${source}`)
  }
  if (files.length === 0) throw new Error(`원본 폴더에 .sql 파일이 없습니다: ${source}`)
  const bytesTotal = files.reduce((n, f) => n + f.size, 0)
  const step: CopyStep = { filesDone: 0, fileCount: files.length, bytesDone: 0, bytesTotal, currentFile: '' }
  const report = (): void => opt.onProgress?.({ ...step })

  const tmp = `${dest}${IMPORTING_SUFFIX}`
  try {
    // 지난번에 끝나지 못한 임시 폴더(원본의 복사본일 뿐이다)는 지우고 새로 시작한다
    rmSync(tmp, { recursive: true, force: true })
    mkdirSync(tmp, { recursive: true })
  } catch (e: unknown) {
    console.error(`임시 폴더를 만들지 못했습니다: ${tmp}`, e)
    throw new Error(`임시 폴더를 만들지 못했습니다: ${tmp}`)
  }

  let record: DumpImportRecord
  let current = ''
  try {
    for (const f of files) {
      if (aborted(opt.signal)) throw new ImportCancelled()
      current = f.name
      step.currentFile = f.name
      report()
      let copied = 0
      const counter = new Transform({
        transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
          copied += chunk.length
          step.bytesDone += chunk.length
          report()
          cb(null, chunk)
        }
      })
      const streams = opt.signal ? { signal: opt.signal } : {}
      await pipeline(createReadStream(join(source, f.name)), counter, createWriteStream(join(tmp, f.name)), streams)
      if (copied !== f.size) throw new Error(`복사하는 동안 원본 파일이 바뀌었습니다: ${f.name}. 다시 가져와 주세요.`)
      step.filesDone++
    }
    step.currentFile = ''
    report()
    record = { source, importedAt: now(), fileCount: files.length, totalBytes: bytesTotal, files }
    writeFileSync(join(tmp, IMPORT_META_FILE), JSON.stringify(record, null, 2), 'utf8')
  } catch (e: unknown) {
    removeQuietly(tmp)
    if (e instanceof ImportCancelled || isAbort(e, opt.signal)) throw new ImportCancelled()
    if (e instanceof Error && e.message.startsWith('복사하는 동안')) throw e
    console.error(`덤프를 복사하지 못했습니다: ${current}`, e)
    throw new Error(copyErrorText(e, source, current))
  }
  if (aborted(opt.signal)) {
    removeQuietly(tmp)
    throw new ImportCancelled()
  }
  const note = await swapIn(tmp, dest, opt.trash)
  return { record, note }
}

export interface DumpImporterDeps {
  dataDir(): string
  /** 등록된 업체의 프로필. 없으면 null */
  profileOf(client: string): ClientProfile | null
  /** 등록된 업체 이름 전부(이행 대상을 찾을 때) */
  clients(): string[]
  trash: TrashFn
  /** 진행이 바뀔 때마다(화면으로 보낸다) */
  onChange(progress: DumpImportProgress): void
  /** 그 업체의 덤프를 지금 다른 작업(전환·DB 교체)이 쓰고 있으면 그 이유. 없으면 '' */
  blocked?(client: string): string
  now?(): number
  progressMs?: number
}

interface Job { progress: DumpImportProgress; ctrl: AbortController; done: Promise<DumpImportProgress> }

/** 업체별 가져오기를 맡는다. 같은 업체는 한 번에 하나만, 이행(앱 시작 뒤)은 업체를 하나씩 차례로 */
export class DumpImporter {
  private readonly jobs = new Map<string, Job>()
  private readonly last = new Map<string, DumpImportProgress>()
  private migrating: Promise<void> | null = null

  constructor(private readonly deps: DumpImporterDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private emit(p: DumpImportProgress): void {
    try {
      this.deps.onChange({ ...p })
    } catch (e: unknown) {
      console.error('가져오기 진행을 알리지 못했습니다', e)
    }
  }

  /** 진행 중이거나 마지막으로 끝난 가져오기 */
  progressOf(client: string): DumpImportProgress | null {
    const p = this.jobs.get(client)?.progress ?? this.last.get(client)
    return p ? { ...p } : null
  }
  busy(client: string): boolean {
    return this.jobs.has(client)
  }
  anyBusy(): boolean {
    return this.jobs.size > 0
  }
  snapshot(): DumpImportProgress[] {
    return [...this.last.keys()].map((c) => this.progressOf(c)).filter((p): p is DumpImportProgress => p !== null)
  }

  /** 로컬 덤프 폴더·원본 상태와 가져오기 진행 */
  async info(client: string): Promise<DumpFolderInfo> {
    const info = await dumpFolderInfo(this.deps.dataDir(), client, this.deps.profileOf(client))
    return { ...info, importing: this.progressOf(client) }
  }

  /** 가져오기를 시작한다(끝나기를 기다리지 않는다). 이미 진행 중이면 그 진행을 돌려준다. 시작할 수 없으면 던진다 */
  start(client: string): DumpImportProgress {
    const running = this.jobs.get(client)
    if (running) return { ...running.progress }
    const dataDir = this.deps.dataDir()
    if (dataDir.trim() === '') throw new Error(NO_DATA_DIR_TEXT)
    const source = dumpSourceOf(this.deps.profileOf(client))
    if (source === '') throw new Error('원본 폴더가 지정되지 않았습니다. 업체 설정에서 지정해 주세요.')
    const target = defaultDumpDir(dataDir, client)
    if (pathsOverlap(source, target)) throw new Error('원본 폴더가 로컬 덤프 폴더와 겹쳐 복사하지 않고 그대로 씁니다.')
    const reason = this.deps.blocked?.(client) ?? ''
    if (reason !== '') throw new Error(reason)

    const progress: DumpImportProgress = {
      client, source, target, phase: 'running', filesDone: 0, fileCount: 0, bytesDone: 0, bytesTotal: 0,
      currentFile: '', error: '', note: '', startedAt: this.now(), endedAt: 0
    }
    const job: Job = { progress, ctrl: new AbortController(), done: Promise.resolve(progress) }
    this.jobs.set(client, job)
    this.last.set(client, progress)
    this.emit(progress)
    job.done = this.run(job)
    return { ...progress }
  }

  private async run(job: Job): Promise<DumpImportProgress> {
    const p = job.progress
    const gap = this.deps.progressMs ?? PROGRESS_MS
    let sentAt = 0
    let sentFile = ''
    try {
      mkdirSync(dirname(p.target), { recursive: true })
      const r = await importDumps(p.source, p.target, {
        trash: this.deps.trash,
        signal: job.ctrl.signal,
        now: () => this.now(),
        onProgress: (s) => {
          Object.assign(p, s)
          const t = this.now()
          // 파일이 바뀔 때와 일정 간격으로만 보낸다(수 GB 파일에서 화면이 밀리지 않게)
          if (s.currentFile !== sentFile || t - sentAt >= gap) {
            sentAt = t
            sentFile = s.currentFile
            this.emit(p)
          }
        }
      })
      Object.assign(p, {
        phase: 'done', filesDone: r.record.fileCount, fileCount: r.record.fileCount,
        bytesDone: r.record.totalBytes, bytesTotal: r.record.totalBytes, note: r.note
      })
    } catch (e: unknown) {
      if (e instanceof ImportCancelled) p.phase = 'cancelled'
      else {
        p.phase = 'failed'
        p.error = e instanceof Error ? e.message : String(e)
      }
    } finally {
      p.currentFile = ''
      p.endedAt = this.now()
      this.jobs.delete(p.client)
      this.last.set(p.client, { ...p })
      this.emit(p)
    }
    return { ...p }
  }

  /** 진행 중인 가져오기를 취소한다. 진행 중이 아니면 false */
  cancel(client: string): boolean {
    const job = this.jobs.get(client)
    if (!job) return false
    job.ctrl.abort()
    return true
  }

  /** 진행 중이면 끝나기를 기다린다. 진행 중이 아니면 마지막 결과(없으면 null) */
  wait(client: string): Promise<DumpImportProgress | null> {
    const job = this.jobs.get(client)
    return job ? job.done : Promise.resolve(this.progressOf(client))
  }

  /** 앱을 끝낼 때: 모두 취소하고 임시 폴더 정리가 끝나기를 기다린다 */
  async dispose(): Promise<void> {
    const jobs = [...this.jobs.values()]
    for (const j of jobs) j.ctrl.abort()
    await Promise.all(jobs.map((j) => j.done.catch(() => undefined)))
  }

  /**
   * 기존 업체 이행이 필요한지: 원본을 지정했는데 가져온 기록이 없고 로컬 덤프가 비어 있으며, 원본에 닿을 수 있고 .sql 이 있다.
   * (로컬에 이미 .sql 이 있으면 덮어쓰지 않고 현황 탭에서 사용자가 고르게 둔다)
   */
  async needsAutoImport(client: string): Promise<boolean> {
    if (this.busy(client)) return false
    const info = await dumpFolderInfo(this.deps.dataDir(), client, this.deps.profileOf(client))
    return info.path !== '' && info.custom && info.needsImport && info.sqlCount === 0
      && info.sourceState === 'ok' && info.sourceCount > 0
  }

  /** 이행이 필요하면 가져오고 끝나기를 기다린다. 진행 중이면 기다린다. 가져올 것이 없으면 null */
  async ensureImported(client: string): Promise<DumpImportProgress | null> {
    if (this.busy(client)) return this.wait(client)
    if (!(await this.needsAutoImport(client))) return null
    try {
      this.start(client)
    } catch (e: unknown) {
      console.error(`덤프를 가져오지 못했습니다: ${client}`, e)
      return null
    }
    return this.wait(client)
  }

  /** 앱 시작 뒤·데이터 폴더를 바꾼 뒤: 이행이 필요한 업체를 하나씩 가져온다 */
  migrate(): Promise<void> {
    if (this.migrating) return this.migrating
    this.migrating = (async () => {
      for (const client of this.deps.clients()) {
        try {
          await this.ensureImported(client)
        } catch (e: unknown) {
          console.error(`덤프 이행에 실패했습니다: ${client}`, e)
        }
      }
    })().finally(() => { this.migrating = null })
    return this.migrating
  }

  /**
   * 업체 설정을 저장한 뒤: 원본 폴더를 새로 지정했거나 바꿨으면 가져오기를 시작한다.
   * 경로가 그대로여도 가져온 기록이 없고 로컬이 비어 있으면 시작한다. 시작했으면 true
   */
  afterSave(client: string, prevSource: string): boolean {
    const dataDir = this.deps.dataDir()
    const source = dumpSourceOf(this.deps.profileOf(client))
    if (source === '' || dataDir.trim() === '' || this.busy(client)) return false
    const target = defaultDumpDir(dataDir, client)
    if (pathsOverlap(source, target)) return false
    const record = readImportRecord(target)
    const moved = !samePath(prevSource, source) || (record !== null && !samePath(record.source, source))
    const empty = record === null && !hasSql(target)
    if (!moved && !empty) return false
    try {
      this.start(client)
      return true
    } catch (e: unknown) {
      console.error(`덤프 가져오기를 시작하지 못했습니다: ${client}`, e)
      return false
    }
  }
}

function hasSql(dir: string): boolean {
  try {
    return readdirSync(dir, { withFileTypes: true }).some((d) => d.isFile() && d.name.toLowerCase().endsWith('.sql'))
  } catch {
    return false
  }
}
