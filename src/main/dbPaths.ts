import { readFileSync, readdirSync, statSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { ClientProfile, DumpFolderInfo } from '@shared/client'
import type { WorkCopyInfo } from '@shared/switch'
import { sameStamps, type DumpFileStamp, type DumpImportRecord, type DumpSourceState } from '@shared/dumpImport'
import { clientSubdir } from './clientData'

/** 작업본 폴더에 함께 두는 저장 기록 파일 */
export const WORK_META_FILE = 'kiri-work.json'
/** 로컬 덤프 폴더에 함께 두는 가져온 기록 파일 */
export const IMPORT_META_FILE = 'kiri-import.json'

/** 로컬 덤프 폴더 {dataDir}/{업체}/db. 데이터 폴더가 미설정이면 '' */
export function defaultDumpDir(dataDir: string, client: string): string {
  return clientSubdir(dataDir, client, 'db')
}

/** 프로필에 적은 원본 폴더. 없으면 '' */
export function dumpSourceOf(profile: ClientProfile | null): string {
  return profile?.db?.path.trim() ?? ''
}

/** 비교용 경로(Windows 는 대소문자를 가리지 않는다) */
function norm(path: string): string {
  const r = resolve(path)
  return process.platform === 'win32' ? r.toLowerCase() : r
}

/** 같은 경로인지(대소문자·끝의 구분자 무시) */
export function samePath(a: string, b: string): boolean {
  return a.trim() !== '' && b.trim() !== '' && norm(a) === norm(b)
}

/** 같은 경로이거나 한쪽이 다른 쪽 안에 있으면 true */
export function pathsOverlap(a: string, b: string): boolean {
  if (a.trim() === '' || b.trim() === '') return false
  const x = norm(a)
  const y = norm(b)
  const inside = (parent: string, child: string): boolean => {
    const rel = relative(parent, child)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  }
  return inside(x, y) || inside(y, x)
}

/**
 * 그 업체가 실제로 쓰는 DB 덤프(.sql) 폴더: 항상 로컬 {dataDir}\{업체}\db.
 * 프로필의 원본 폴더는 가져오기 때만 읽는다. 다만 원본이 로컬 폴더와 겹치면(같은 경로, 안/밖) 복사하지 않고 원본을 그대로 쓴다.
 * 데이터 폴더가 미설정이면 '' (원본을 직접 읽는 동작으로 돌아가지 않는다).
 * 덤프 폴더를 쓰는 곳(현황 탭, 폴더 열기, 4단계 스위치, Claude 업체 정보 글)은 모두 이 함수로 경로를 정한다.
 */
export function resolveDumpDir(dataDir: string, client: string, profile: ClientProfile | null): string {
  const local = defaultDumpDir(dataDir, client)
  const source = dumpSourceOf(profile)
  return local !== '' && pathsOverlap(source, local) ? resolve(source) : local
}

/** 폴더 바로 아래의 .sql 파일(하위 폴더는 보지 않는다. 덤프를 넣을 때와 같은 범위). 이름순 */
export async function scanSqlFiles(dir: string): Promise<DumpFileStamp[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const names = entries.filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.sql')).map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, 'en'))
  const out: DumpFileStamp[] = []
  for (const name of names) {
    const st = await stat(join(dir, name))
    out.push({ name, size: st.size, mtimeMs: Math.floor(st.mtimeMs) })
  }
  return out
}

function isStamp(v: unknown): v is DumpFileStamp {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  return typeof o.name === 'string' && typeof o.size === 'number' && typeof o.mtimeMs === 'number'
}

/** 로컬 덤프 폴더의 가져온 기록. 없거나 읽을 수 없으면 null */
export function readImportRecord(dir: string): DumpImportRecord | null {
  if (dir === '') return null
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(join(dir, IMPORT_META_FILE), 'utf8'))
  } catch (e: unknown) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') console.error(`가져온 기록을 읽지 못했습니다: ${dir}`, e)
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (typeof o.source !== 'string' || typeof o.importedAt !== 'number' || !Array.isArray(o.files)) return null
  const files = o.files.filter(isStamp)
  return {
    source: o.source, importedAt: o.importedAt, files,
    fileCount: typeof o.fileCount === 'number' ? o.fileCount : files.length,
    totalBytes: typeof o.totalBytes === 'number' ? o.totalBytes : files.reduce((n, f) => n + f.size, 0)
  }
}

function countSql(path: string): { exists: boolean; sqlCount: number } {
  try {
    const sqlCount = readdirSync(path, { withFileTypes: true }).filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.sql')).length
    return { exists: true, sqlCount }
  } catch (e: unknown) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') console.error(`덤프 폴더를 읽지 못했습니다: ${path}`, e)
    return { exists: false, sqlCount: 0 }
  }
}

/**
 * 로컬 덤프 폴더와 원본 폴더의 상태. 원본은 접근할 수 있을 때만 파일 목록을 읽어 가져온 기록과 비교한다(자동으로 덮어쓰지 않는다).
 * 원본이 네트워크·USB 일 수 있어 원본 읽기는 비동기로 한다.
 */
export async function dumpFolderInfo(dataDir: string, client: string, profile: ClientProfile | null): Promise<DumpFolderInfo> {
  const path = resolveDumpDir(dataDir, client, profile)
  const source = dumpSourceOf(profile)
  const custom = source !== ''
  const base: DumpFolderInfo = {
    path, custom, exists: false, sqlCount: 0, source, sourceState: custom ? 'ok' : 'none', sourceCount: 0,
    importedAt: 0, needsImport: false, importing: null
  }
  if (path === '') {
    // 데이터 폴더가 없으면 복사할 곳이 없다. 원본 상태도 따지지 않는다
    return base
  }
  const local = countSql(path)
  if (!custom) return { ...base, ...local }
  if (pathsOverlap(source, defaultDumpDir(dataDir, client))) return { ...base, ...local, sourceState: 'same' }

  const record = readImportRecord(path)
  // 원본 경로를 바꿨으면 예전 원본에서 가져온 기록은 "바뀜"으로 본다
  const fromHere = record !== null && samePath(record.source, source)
  let sourceState: DumpSourceState
  let sourceCount = 0
  try {
    const files = await scanSqlFiles(source)
    sourceCount = files.length
    sourceState = record === null ? 'ok' : !fromHere || !sameStamps(record.files, files) ? 'changed' : 'ok'
  } catch (e: unknown) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EACCES' && code !== 'EPERM') console.error(`원본 덤프 폴더를 읽지 못했습니다: ${source}`, e)
    sourceState = 'unreachable'
  }
  return { ...base, ...local, sourceState, sourceCount, importedAt: record?.importedAt ?? 0, needsImport: record === null }
}

/** 작업본("현재 DB 저장하고 넘어가기"로 만든 덤프) 폴더 {dataDir}/{업체}/db-work. 데이터 폴더가 미설정이면 '' */
export function workDir(dataDir: string, client: string): string {
  return clientSubdir(dataDir, client, 'work')
}

/** 그 업체의 작업본 상태. 저장 시각은 저장 기록 파일에서, 없으면 폴더 수정 시각에서 읽는다. */
export function workCopyInfo(dataDir: string, client: string): WorkCopyInfo {
  const path = workDir(dataDir, client)
  if (path === '') return { path, exists: false, sqlCount: 0, savedAt: 0 }
  try {
    const sqlCount = readdirSync(path, { withFileTypes: true }).filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.sql')).length
    let savedAt = 0
    try {
      const meta: unknown = JSON.parse(readFileSync(join(path, WORK_META_FILE), 'utf8'))
      const at = typeof meta === 'object' && meta !== null ? (meta as { savedAt?: unknown }).savedAt : undefined
      if (typeof at === 'number') savedAt = at
    } catch {
      savedAt = 0
    }
    if (savedAt === 0) savedAt = statSync(path).mtimeMs
    return { path, exists: true, sqlCount, savedAt }
  } catch (e: unknown) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') console.error(`작업본 폴더를 읽지 못했습니다: ${path}`, e)
    return { path, exists: false, sqlCount: 0, savedAt: 0 }
  }
}
