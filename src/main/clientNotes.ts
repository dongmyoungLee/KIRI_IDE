import { readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { WORK_LOG_DIR, type ContextNotes } from '@shared/claudeContext'

/** 업체 프로필 파일. 노트가 아니라 앱의 설정이므로 노트로 세지 않는다 */
const PROFILE_SUFFIX = '_개발환경.md'
/** 하위 폴더를 따라 내려가는 깊이와 살펴볼 파일 수의 상한(노트 폴더가 아주 클 때 Claude 를 띄우는 일이 늦어지지 않게) */
const MAX_DEPTH = 5
const MAX_FILES = 2000

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** 폴더 안의 .md 파일을 상대 경로(\ 구분)로 모은다. 점으로 시작하는 폴더(.obsidian, .trash 등)는 건너뛴다. 읽기만 한다. */
function collect(root: string, sub: string, depth: number, out: string[]): void {
  if (out.length >= MAX_FILES) return
  let entries
  try {
    entries = readdirSync(join(root, sub), { withFileTypes: true })
  } catch (e: unknown) {
    console.error(`노트 폴더를 읽지 못했습니다: ${join(root, sub)}`, e)
    return
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, 'ko'))
  for (const d of entries) {
    if (d.isFile() && d.name.toLowerCase().endsWith('.md') && out.length < MAX_FILES) out.push(sub === '' ? d.name : `${sub}\\${d.name}`)
  }
  if (depth >= MAX_DEPTH) return
  for (const d of entries) {
    if (d.isDirectory() && !d.name.startsWith('.')) collect(root, sub === '' ? d.name : `${sub}\\${d.name}`, depth + 1, out)
  }
}

/**
 * 그 업체의 옵시디언 업체 폴더({업체 폴더 루트}\{업체})와 그 안의 노트 목록. 앱은 이 폴더를 읽기만 한다(목록 조회).
 * 업체 폴더 루트가 설정되지 않았거나 폴더가 없으면 null: 노트도 작업기록도 연결하지 않는다.
 * 노트가 없는 업체(프로필 파일만 있는 폴더)는 files 가 비어 있다: 읽을 노트는 없지만 작업기록은 이 폴더 아래에 쌓는다.
 * 작업기록 폴더의 날짜 파일은 하나씩 늘어놓지 않고 개수와 가장 최근 날짜만 센다.
 */
export function listClientNotes(clientsDir: string, client: string): ContextNotes | null {
  try {
    if (clientsDir.trim() === '' || client.trim() === '') return null
    const dir = resolve(clientsDir, client)
    // 업체 이름이 루트 밖을 가리키면(.., 절대 경로) 연결하지 않는다
    const rel = relative(resolve(clientsDir), dir)
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || /[\\/]/.test(rel)) return null
    if (!isDir(dir)) return null
    const all: string[] = []
    collect(dir, '', 0, all)
    const logPrefix = `${WORK_LOG_DIR}\\`
    const logs = all.filter((f) => f.startsWith(logPrefix))
    // 프로필 파일은 앱의 설정이라 노트 목록에 넣지 않는다(그 내용은 이미 글의 앞부분에 있다)
    const files = all.filter((f) => !f.startsWith(logPrefix) && !(f.endsWith(PROFILE_SUFFIX) && !f.includes('\\')))
    const dates = logs.map((f) => /^(\d{4}-\d{2}-\d{2})\.md$/i.exec(f.slice(logPrefix.length))?.[1] ?? '').filter((d) => d !== '').sort()
    return { dir, files, logDir: join(dir, WORK_LOG_DIR), logCount: logs.length, logLatest: dates[dates.length - 1] ?? '' }
  } catch (e: unknown) {
    console.error(`업체 노트 폴더를 확인하지 못했습니다(${client})`, e)
    return null
  }
}
