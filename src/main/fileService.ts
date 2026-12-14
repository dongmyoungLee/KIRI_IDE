import { promises as fsp, type Dirent } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  FILE_MAX_BYTES, FILE_SEARCH_LIMIT, imageMime, isEnvName, isHeavyDir, joinRel, rankFiles, sortEntries,
  type FileContent, type FileEntry, type FileSaveRequest, type FileSaveResult, type FileStat
} from '@shared/files'
import { decodeFile, encodeFile } from './fileCodec'
import { resolveInRoot } from './filePaths'

/** 빠른 열기가 한 루트에서 모으는 파일 수의 상한 */
export const SEARCH_INDEX_MAX = 30000
/** 같은 루트의 파일 목록을 다시 훑지 않고 쓰는 시간 */
const INDEX_TTL_MS = 10000
/** 저장할 수 있는 본문 길이의 상한(글자 수) */
const SAVE_MAX_CHARS = 8 * 1024 * 1024
const RENAME_RETRIES = 4
const RENAME_WAIT_MS = 60

function codeOf(e: unknown): string {
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : ''
}

/** 파일 시스템 오류를 사용자에게 보일 문구로 바꾼다. 모르는 오류는 그대로 둔다 */
export function fsError(e: unknown, what: string): Error {
  switch (codeOf(e)) {
    case 'ENOENT': return new Error(`${what}을(를) 찾지 못했습니다. 지워졌거나 이름이 바뀌었을 수 있습니다.`)
    case 'EACCES':
    case 'EPERM': return new Error(`${what}에 접근할 권한이 없습니다(읽기 전용이거나 다른 프로그램이 잠갔을 수 있습니다).`)
    case 'EBUSY': return new Error(`${what}을(를) 다른 프로그램이 사용 중입니다.`)
    case 'EISDIR': return new Error(`${what}은(는) 폴더입니다.`)
    case 'ENOTDIR': return new Error(`${what}은(는) 폴더가 아닙니다.`)
    default: return e instanceof Error ? e : new Error(String(e))
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await fsp.stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** 링크는 가리키는 대상이 폴더인지로 판단한다. 대상이 없으면 파일로 본다 */
async function entryIsDir(dir: string, d: Dirent): Promise<boolean> {
  if (d.isDirectory()) return true
  if (!d.isSymbolicLink()) return false
  return isDirectory(join(dir, d.name))
}

/** 폴더 하나의 바로 아래 항목 */
export async function listDir(root: string, rel: string): Promise<FileEntry[]> {
  let dir = ''
  try {
    dir = resolveInRoot(root, rel)
    const dirents = await fsp.readdir(dir, { withFileTypes: true })
    const entries = await Promise.all(dirents.map(async (d): Promise<FileEntry> => {
      const isDir = await entryIsDir(dir, d)
      return { name: d.name, path: joinRel(rel, d.name), dir: isDir, heavy: isDir && isHeavyDir(d.name) }
    }))
    return sortEntries(entries)
  } catch (e: unknown) {
    throw fsError(e, rel === '' ? '폴더' : `폴더 ${rel}`)
  }
}

/** 루트 바로 아래의 .env* 파일 이름 */
export async function listEnvFiles(root: string): Promise<string[]> {
  try {
    const dirents = await fsp.readdir(resolveInRoot(root, ''), { withFileTypes: true })
    return sortEntries(dirents.filter((d) => d.isFile() && isEnvName(d.name)).map((d) => ({ name: d.name, dir: false }))).map((d) => d.name)
  } catch (e: unknown) {
    console.error(`.env 파일을 찾지 못했습니다: ${root}`, e)
    return []
  }
}

/** 루트 아래의 모든 파일(무거운 폴더와 링크된 폴더는 들어가지 않는다). 상한을 넘으면 거기서 멈춘다 */
export async function walkFiles(root: string, max: number = SEARCH_INDEX_MAX): Promise<string[]> {
  const out: string[] = []
  const queue: { abs: string; rel: string }[] = [{ abs: resolveInRoot(root, ''), rel: '' }]
  while (queue.length > 0 && out.length < max) {
    const here = queue.shift()
    if (!here) break
    let dirents: Dirent[]
    try {
      dirents = await fsp.readdir(here.abs, { withFileTypes: true })
    } catch (e: unknown) {
      // 권한이 없는 폴더 하나 때문에 검색 전체가 실패하지 않게 한다
      console.error(`폴더를 읽지 못해 건너뜁니다: ${here.abs}`, e)
      continue
    }
    for (const d of dirents) {
      const rel = joinRel(here.rel, d.name)
      if (d.isDirectory()) {
        if (!isHeavyDir(d.name)) queue.push({ abs: join(here.abs, d.name), rel })
      } else if (d.isFile()) {
        out.push(rel)
        if (out.length >= max) break
      }
    }
  }
  return out
}

/** 파일 이름 찾기. 루트별 파일 목록을 잠깐 기억해 두어 글자를 칠 때마다 디스크를 훑지 않는다 */
export class FileSearch {
  private readonly cache = new Map<string, { at: number; files: Promise<string[]> }>()

  private index(root: string): Promise<string[]> {
    const hit = this.cache.get(root)
    if (hit && Date.now() - hit.at < INDEX_TTL_MS) return hit.files
    const files = walkFiles(root)
    this.cache.set(root, { at: Date.now(), files })
    files.catch(() => { if (this.cache.get(root)?.files === files) this.cache.delete(root) })
    return files
  }

  async search<R extends string>(roots: { id: R; path: string }[], query: string, limit: number = FILE_SEARCH_LIMIT): Promise<{ root: R; path: string }[]> {
    if (query.trim() === '') return []
    const all: { root: R; path: string }[] = []
    for (const r of roots) {
      try {
        for (const path of await this.index(r.path)) all.push({ root: r.id, path })
      } catch (e: unknown) {
        console.error(`파일 목록을 만들지 못했습니다: ${r.path}`, e)
      }
    }
    return rankFiles(all, query, limit)
  }

  clear(): void {
    this.cache.clear()
  }
}

export async function readFile(root: string, rel: string): Promise<FileContent> {
  try {
    const path = resolveInRoot(root, rel)
    const st = await fsp.stat(path)
    if (st.isDirectory()) throw Object.assign(new Error('폴더'), { code: 'EISDIR' })
    if (!st.isFile()) throw new Error('일반 파일이 아니어서 열 수 없습니다.')
    const meta = { mtimeMs: st.mtimeMs, size: st.size }
    if (st.size > FILE_MAX_BYTES) return { kind: 'tooLarge', ...meta }
    const buf = await fsp.readFile(path)
    const mime = imageMime(basename(path))
    if (mime !== '') return { kind: 'image', dataUrl: `data:${mime};base64,${buf.toString('base64')}`, ...meta }
    const decoded = decodeFile(buf)
    if (decoded.kind === 'binary') return { kind: 'binary', ...meta }
    return { ...decoded, ...meta }
  } catch (e: unknown) {
    throw fsError(e, `파일 ${rel}`)
  }
}

export async function statFile(root: string, rel: string): Promise<FileStat> {
  try {
    const st = await fsp.stat(resolveInRoot(root, rel))
    return st.isFile() ? { mtimeMs: st.mtimeMs, size: st.size } : null
  } catch (e: unknown) {
    if (codeOf(e) !== 'ENOENT') console.error(`파일 상태를 읽지 못했습니다: ${rel}`, e)
    return null
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** 바이러스 검사기나 편집기가 잠깐 잡고 있을 때를 위해 몇 번 다시 해 본다 */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(from, to)
      return
    } catch (e: unknown) {
      const code = codeOf(e)
      if (i >= RENAME_RETRIES || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e
      await wait(RENAME_WAIT_MS * (i + 1))
    }
  }
}

let tmpSeq = 0

/**
 * 파일을 저장한다. 읽었을 때와 디스크의 수정 시각이 다르면(또는 파일이 사라졌으면) 저장하지 않고 알린다(force 면 덮어쓴다).
 * 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꾸므로 도중에 끊겨도 원본이 반쯤 쓰인 채 남지 않는다.
 */
export async function saveFile(root: string, rel: string, req: FileSaveRequest): Promise<FileSaveResult> {
  if (typeof req !== 'object' || req === null || typeof req.text !== 'string') throw new Error('잘못된 요청입니다.')
  if (req.text.length > SAVE_MAX_CHARS) throw new Error('파일이 너무 커서 저장할 수 없습니다.')
  const eol = req.eol === 'crlf' ? 'crlf' : 'lf'
  let tmp = ''
  try {
    const path = resolveInRoot(root, rel)
    if (path === resolveInRoot(root, '')) throw new Error('잘못된 파일 경로입니다.')
    let current: { mtimeMs: number; mode: number } | null = null
    try {
      const st = await fsp.stat(path)
      if (!st.isFile()) throw Object.assign(new Error('폴더'), { code: 'EISDIR' })
      current = { mtimeMs: st.mtimeMs, mode: st.mode }
    } catch (e: unknown) {
      if (codeOf(e) !== 'ENOENT') throw e
    }
    if (req.force !== true) {
      if (current === null) return { ok: false, reason: 'deleted', mtimeMs: null }
      if (typeof req.expectedMtimeMs === 'number' && current.mtimeMs !== req.expectedMtimeMs) {
        return { ok: false, reason: 'changed', mtimeMs: current.mtimeMs }
      }
    }
    tmp = join(dirname(path), `.${basename(path)}.kiri-${process.pid}-${++tmpSeq}.tmp`)
    await fsp.writeFile(tmp, encodeFile(req.text, eol, req.bom === true), current ? { mode: current.mode } : {})
    await renameWithRetry(tmp, path)
    tmp = ''
    const st = await fsp.stat(path)
    return { ok: true, mtimeMs: st.mtimeMs, size: st.size }
  } catch (e: unknown) {
    throw fsError(e, `파일 ${rel}`)
  } finally {
    if (tmp !== '') await fsp.rm(tmp, { force: true }).catch((e: unknown) => console.error(`임시 파일을 지우지 못했습니다: ${tmp}`, e))
  }
}
