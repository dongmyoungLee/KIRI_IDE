import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const FILES = ['settings.json', 'state.json']

/**
 * 예전 이름(si-ide)의 설정 폴더에서 새 폴더로 설정 파일을 복사한다.
 * 새 폴더에 이미 settings.json 이 있으면 아무것도 하지 않는다. 예전 폴더는 지우지 않는다.
 * 돌려주는 값은 복사한 파일 이름 목록.
 */
export function migrateUserData(oldDir: string, newDir: string): string[] {
  const copied: string[] = []
  try {
    if (existsSync(join(newDir, 'settings.json')) || !existsSync(oldDir)) return copied
    mkdirSync(newDir, { recursive: true })
    for (const name of FILES) {
      const from = join(oldDir, name)
      if (!existsSync(from)) continue
      copyFileSync(from, join(newDir, name))
      copied.push(name)
    }
  } catch (e: unknown) {
    console.error('예전 설정을 옮기지 못했습니다', e)
  }
  return copied
}
