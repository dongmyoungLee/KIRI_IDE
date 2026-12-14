import type { ServiceId } from './server'

/** 파일 탭의 루트: 프론트엔드/백엔드 저장소 폴더 */
export type FileRootId = ServiceId
/** 트리에 보이는 순서: 백엔드 먼저 */
export const FILE_ROOT_IDS: readonly FileRootId[] = ['backend', 'frontend']

/** ok: 쓸 수 있음 / unregistered: 프로필에 폴더가 없음 / noFolder: 폴더를 찾지 못함 / same: 다른 루트와 같은 폴더(한 번만 보여 준다) */
export type FileRootState = 'ok' | 'unregistered' | 'noFolder' | 'same'

export interface FileRootInfo {
  id: FileRootId
  /** 프로필에 적힌 폴더. 등록되지 않았으면 '' */
  path: string
  state: FileRootState
  /** 이 루트가 함께 대표하는 쪽(프론트와 백이 같은 폴더일 때 둘 다) */
  services: FileRootId[]
  /** 루트 바로 아래의 .env* 파일 이름(이름순) */
  env: string[]
}

export interface FileEntry {
  name: string
  /** 루트 기준 상대 경로. 구분자는 항상 '/' */
  path: string
  dir: boolean
  /** node_modules 처럼 무거운 폴더(흐리게 보이고 검색에서 빠진다) */
  heavy: boolean
}

/** 빠른 열기 결과 */
export interface FileHit { root: FileRootId; path: string }

export type FileEol = 'lf' | 'crlf'
/** euckr 는 읽기만 한다(되돌려 쓸 수 없다) */
export type FileEncoding = 'utf8' | 'utf8bom' | 'euckr'

export type FileContent =
  | {
    kind: 'text'
    /** BOM 을 뗀 본문(줄바꿈은 원본 그대로) */
    text: string
    eol: FileEol
    /** CRLF 와 LF 가 섞여 있으면 true(저장하면 많은 쪽으로 통일된다) */
    mixedEol: boolean
    encoding: FileEncoding
    mtimeMs: number
    size: number
  }
  | { kind: 'image'; dataUrl: string; mtimeMs: number; size: number }
  | { kind: 'binary'; mtimeMs: number; size: number }
  | { kind: 'tooLarge'; mtimeMs: number; size: number }

export interface FileSaveRequest {
  /** 줄바꿈을 LF 로 맞춘 본문 */
  text: string
  eol: FileEol
  bom: boolean
  /** 읽었을 때의 수정 시각. 디스크의 값과 다르면 저장하지 않고 알린다 */
  expectedMtimeMs: number | null
  /** 디스크에서 바뀌었어도 덮어쓴다 */
  force: boolean
}

export type FileSaveResult =
  | { ok: true; mtimeMs: number; size: number }
  /** changed: 디스크에서 내용이 바뀜 / deleted: 디스크에서 사라짐 */
  | { ok: false; reason: 'changed' | 'deleted'; mtimeMs: number | null }

/** 디스크의 지금 상태. 파일이 없으면 null */
export type FileStat = { mtimeMs: number; size: number } | null

export interface FilesApi {
  /** 그 업체의 두 루트와 .env 파일. 폴더는 항상 메인이 프로필에서 다시 읽는다 */
  fileRoots(client: string): Promise<FileRootInfo[]>
  /** 폴더 하나의 바로 아래 항목(폴더 먼저, 이름순) */
  fileList(client: string, root: FileRootId, dir: string): Promise<FileEntry[]>
  /** 파일 이름으로 찾기(양쪽 루트, 무거운 폴더 제외) */
  fileSearch(client: string, query: string): Promise<FileHit[]>
  fileRead(client: string, root: FileRootId, path: string): Promise<FileContent>
  fileSave(client: string, root: FileRootId, path: string, req: FileSaveRequest): Promise<FileSaveResult>
  fileStat(client: string, root: FileRootId, paths: string[]): Promise<FileStat[]>
  /** 탐색기에서 그 항목을 골라 보여 준다 */
  fileReveal(client: string, root: FileRootId, path: string): Promise<void>
}

/** 이보다 큰 파일은 열지 않는다 */
export const FILE_MAX_BYTES = 2 * 1024 * 1024
export const FILE_SEARCH_LIMIT = 50

/** 기본으로 흐리게 보이고 자동으로 펼치지 않으며 검색에서 빠지는 폴더 */
export const HEAVY_DIRS: readonly string[] = [
  'node_modules', '.git', '.svn', '.hg', 'dist', 'out', 'build', 'target', '.gradle', '.idea', '.next', '.nuxt', '.output',
  '.cache', '.turbo', 'coverage', '__pycache__', '.venv', 'venv'
]
const HEAVY = new Set(HEAVY_DIRS)
export function isHeavyDir(name: string): boolean {
  return HEAVY.has(name.toLowerCase())
}

/** .env, .env.local, .env.production 같은 환경 파일 */
export function isEnvName(name: string): boolean {
  return /^\.env(\.[^\\/]+)?$/i.test(name)
}

const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' })

/** 폴더 먼저, 그 안에서는 이름순 */
export function sortEntries<T extends { name: string; dir: boolean }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => (a.dir === b.dir ? collator.compare(a.name, b.name) : a.dir ? -1 : 1))
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}
export function dirName(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? '' : path.slice(0, at)
}
export function joinRel(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`
}

/** 루트 폴더와 상대 경로를 윈도우 절대 경로로 잇는다(경로 복사용) */
export function absolutePath(root: string, rel: string): string {
  const base = root.replace(/[\\/]+$/, '')
  return rel === '' ? base : `${base}\\${rel.replace(/\//g, '\\')}`
}

/** 글자가 순서대로 들어 있는지(띄엄띄엄 맞추기) */
function isSubsequence(needle: string, hay: string): boolean {
  let i = 0
  for (let j = 0; j < hay.length && i < needle.length; j++) if (hay[j] === needle[i]) i++
  return i === needle.length
}

/**
 * 빠른 열기의 순위. 이름이 같은 것 → 이름이 그 말로 시작 → 이름에 포함 → 경로에 포함 → 이름에 띄엄띄엄 포함.
 * 찾는 말에 / 가 있으면 경로 전체에서 찾는다. 같은 순위면 짧은 경로가 먼저다.
 */
export function rankFiles<T extends { path: string }>(files: readonly T[], query: string, limit: number): T[] {
  const q = query.trim().toLowerCase().replace(/\\/g, '/')
  if (q === '') return []
  const byPath = q.includes('/')
  const scored: { file: T; score: number }[] = []
  for (const file of files) {
    const path = file.path.toLowerCase()
    const name = baseName(path)
    let score = -1
    if (byPath) score = path.includes(q) ? (path.endsWith(q) ? 0 : 3) : -1
    else if (name === q) score = 0
    else if (name.startsWith(q)) score = 1
    else if (name.includes(q)) score = 2
    else if (path.includes(q)) score = 3
    else if (isSubsequence(q, name)) score = 4
    if (score >= 0) scored.push({ file, score })
  }
  scored.sort((a, b) => a.score - b.score || a.file.path.length - b.file.path.length || collator.compare(a.file.path, b.file.path))
  return scored.slice(0, Math.max(0, limit)).map((s) => s.file)
}

/** 줄바꿈 종류. 섞여 있으면 많은 쪽을 고른다(같으면 CRLF 가 아닌 LF) */
export function detectEol(text: string): { eol: FileEol; mixed: boolean } {
  let crlf = 0
  let lf = 0
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    if (i > 0 && text.charCodeAt(i - 1) === 13) crlf++
    else lf++
  }
  return { eol: crlf > lf ? 'crlf' : 'lf', mixed: crlf > 0 && lf > 0 }
}

/** 어떤 줄바꿈이든 LF 로 맞춘다 */
export function toLf(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

/** LF 본문을 저장할 줄바꿈으로 바꾼다 */
export function applyEol(text: string, eol: FileEol): string {
  const lf = toLf(text)
  return eol === 'crlf' ? lf.replace(/\n/g, '\r\n') : lf
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon'
}
/** 미리 볼 수 있는 이미지면 MIME, 아니면 '' */
export function imageMime(name: string): string {
  const at = name.lastIndexOf('.')
  return at < 0 ? '' : IMAGE_MIME[name.slice(at + 1).toLowerCase()] ?? ''
}

const LANG_BY_EXT: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  json: 'json', jsonc: 'json', map: 'json',
  html: 'html', htm: 'html', vue: 'html', jsp: 'html',
  css: 'css', scss: 'scss', less: 'less',
  sql: 'sql', md: 'markdown', markdown: 'markdown',
  yml: 'yaml', yaml: 'yaml',
  ini: 'ini', properties: 'ini', conf: 'ini', toml: 'ini', editorconfig: 'ini',
  sh: 'shell', bash: 'shell', zsh: 'shell',
  xml: 'xml', svg: 'xml', java: 'java', py: 'python', bat: 'bat', cmd: 'bat', ps1: 'powershell'
}
const LANG_BY_NAME: Record<string, string> = {
  dockerfile: 'dockerfile', '.gitignore': 'shell', '.gitattributes': 'shell', '.npmrc': 'ini', '.editorconfig': 'ini',
  '.prettierrc': 'json', '.eslintrc': 'json', '.babelrc': 'json'
}
/** 편집기 문법 색상에 쓸 언어 이름. 모르면 plaintext */
export function languageOf(name: string): string {
  const lower = name.toLowerCase()
  if (isEnvName(lower)) return 'dotenv'
  if (LANG_BY_NAME[lower]) return LANG_BY_NAME[lower]
  const at = lower.lastIndexOf('.')
  return at < 0 ? 'plaintext' : LANG_BY_EXT[lower.slice(at + 1)] ?? 'plaintext'
}
