import { realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'

export const OUTSIDE_ROOT = '저장소 폴더 밖의 경로는 열 수 없습니다.'
export const BAD_FILE_PATH = '잘못된 파일 경로입니다.'

/** 윈도우 장치 이름(CON, NUL, COM1 …)은 폴더 안의 파일이 아니라 장치를 가리킨다 */
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i

/**
 * 화면이 보낸 상대 경로를 조각으로 나눈다. 절대 경로, 드라이브 문자, `..`, 제어 문자, 장치 이름은 거절한다.
 * 빈 문자열은 루트 자신이다.
 */
export function splitRel(rel: unknown): string[] {
  if (typeof rel !== 'string') throw new Error(BAD_FILE_PATH)
  if (rel === '') return []
  if (/[\u0000-\u001f]/.test(rel) || rel.length > 4096) throw new Error(BAD_FILE_PATH)
  if (rel.startsWith('/') || rel.startsWith('\\') || isAbsolute(rel)) throw new Error(OUTSIDE_ROOT)
  const parts = rel.split(/[\\/]/)
  for (const part of parts) {
    if (part === '..') throw new Error(OUTSIDE_ROOT)
    // ':' 는 드라이브 문자나 대체 데이터 스트림이다
    if (part === '' || part === '.' || part.includes(':') || DEVICE_NAME.test(part)) throw new Error(BAD_FILE_PATH)
  }
  return parts
}

/** target 이 root 자신이거나 그 아래인지(둘 다 이미 정규화된 절대 경로) */
export function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

function isMissing(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ENOENT'
}

/**
 * 루트와 상대 경로로 실제 파일 경로를 구한다. 심볼릭 링크와 정션을 모두 풀어낸 뒤(realpath) 루트 안인지 확인하므로
 * 링크를 타고 루트 밖으로 나가는 경로는 거절된다. 아직 없는 파일(지워진 파일을 다시 저장할 때)은 부모 폴더로 확인한다.
 */
export function resolveInRoot(root: string, rel: unknown, real: (path: string) => string = realpathSync.native): string {
  const parts = splitRel(rel)
  if (typeof root !== 'string' || root.trim() === '' || !isAbsolute(root)) throw new Error(BAD_FILE_PATH)
  const rootReal = real(root)
  if (parts.length === 0) return rootReal
  const candidate = join(rootReal, ...parts)
  let target: string
  try {
    target = real(candidate)
  } catch (e: unknown) {
    if (!isMissing(e)) throw e
    target = join(real(dirname(candidate)), basename(candidate))
  }
  if (!isInside(rootReal, target)) throw new Error(OUTSIDE_ROOT)
  return target
}
