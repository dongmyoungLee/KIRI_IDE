import { join } from 'node:path'
import { clientFolderName } from '@shared/clientName'

/**
 * 업체별 자료는 모두 데이터 폴더 아래 업체 폴더 하나에 모은다.
 *   {데이터 폴더}\{업체}\db          로컬 DB 덤프
 *   {데이터 폴더}\{업체}\db-work     작업본
 *   {데이터 폴더}\{업체}\builds      빌드 납품 폴더({시각})
 *   {데이터 폴더}\{업체}\discarded   변경 취소 전에 백업한 patch
 *   {데이터 폴더}\{업체}\claude      Claude 에게 넘기는 작업 환경 글
 */
export const CLIENT_SUBDIR = {
  db: 'db',
  work: 'db-work',
  builds: 'builds',
  discarded: 'discarded',
  claude: 'claude'
} as const

export type ClientSubdir = keyof typeof CLIENT_SUBDIR

/** Claude 작업 환경 글 파일 이름(claude 폴더 안). tab: Claude 탭 / todo: 할 일 실행 */
export const CLAUDE_CONTEXT_FILE = { tab: 'context.md', todo: 'todo-context.md' } as const

/** 업체 폴더 {데이터 폴더}\{업체}. 데이터 폴더가 미설정이면 '' */
export function clientDataDir(dataDir: string, client: string): string {
  const root = dataDir.trim()
  return root === '' ? '' : join(root, clientFolderName(client))
}

/** 업체 폴더 안의 하위 폴더. 데이터 폴더가 미설정이면 '' */
export function clientSubdir(dataDir: string, client: string, sub: ClientSubdir): string {
  const dir = clientDataDir(dataDir, client)
  return dir === '' ? '' : join(dir, CLIENT_SUBDIR[sub])
}

/** 처음 설치한 사람의 데이터 폴더: 문서\KIRI IDE (설치 폴더 안에 두면 업데이트·제거 때 지워진다) */
export function defaultDataDir(documents: string): string {
  return join(documents, 'KIRI IDE')
}

/** 옵시디언을 쓰지 않을 때의 업체 폴더: {데이터 폴더}\clients */
export function defaultClientsDir(dataDir: string): string {
  return join(dataDir, 'clients')
}

/**
 * 비어 있는 폴더 설정에 넣을 기본값. 채울 것이 없으면 null. 이미 적힌 값은 건드리지 않는다.
 * 데이터 폴더가 비어 있으면 문서\KIRI IDE, 업체 폴더가 비어 있으면 {데이터 폴더}\clients.
 */
export function defaultDirsPatch(current: { dataDir: string; obsidianClientsDir: string }, documents: string): { dataDir?: string; obsidianClientsDir?: string } | null {
  const patch: { dataDir?: string; obsidianClientsDir?: string } = {}
  let dataDir = current.dataDir.trim()
  if (dataDir === '' && documents.trim() !== '') {
    dataDir = defaultDataDir(documents)
    patch.dataDir = dataDir
  }
  if (current.obsidianClientsDir.trim() === '' && dataDir !== '') patch.obsidianClientsDir = defaultClientsDir(dataDir)
  return Object.keys(patch).length > 0 ? patch : null
}
