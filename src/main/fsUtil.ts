import { renameSync, writeFileSync } from 'node:fs'

/** 임시 파일에 쓴 뒤 rename 해서 중간에 끊겨도 원본이 깨지지 않게 한다 */
export function writeFileAtomic(file: string, text: string): void {
  const tmp = file + '.tmp'
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, file)
}
