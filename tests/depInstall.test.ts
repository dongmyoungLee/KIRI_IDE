import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { npmInstall, packageSnapshot } from '../src/main/depInstall'
import { workCopyInfo, workDir, WORK_META_FILE } from '../src/main/dbPaths'
import { packageChanged } from '../src/shared/switch'

const made: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kiri-dep-'))
  made.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of made.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch (e: unknown) {
      console.error(e)
    }
  }
})

describe('packageSnapshot', () => {
  it('있는 파일은 해시, 없는 파일은 null', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'package.json'), '{"name":"x"}')
    const snap = packageSnapshot(dir)
    expect(snap['package.json']).toMatch(/^[0-9a-f]{40}$/)
    expect(snap['package-lock.json']).toBeNull()
    expect(snap['yarn.lock']).toBeNull()
  })
  it('내용이 바뀌면 달라지고, 같으면 같다', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'package.json'), '{"name":"x","version":"1.0.0"}')
    const before = packageSnapshot(dir)
    expect(packageChanged(before, packageSnapshot(dir))).toBe(false)
    writeFileSync(join(dir, 'package.json'), '{"name":"x","version":"2.0.0"}')
    expect(packageChanged(before, packageSnapshot(dir))).toBe(true)
  })
  it('폴더가 없어도 던지지 않는다', () => {
    expect(packageSnapshot(join(tempDir(), '없는 폴더'))['package.json']).toBeNull()
  })
})

describe('npmInstall (실제 npm, 의존성 없는 package.json)', () => {
  it('성공하면 출력을 줄 단위로 넘기고 끝난다', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'package.json'), '{"name":"kiri-test","version":"1.0.0","private":true}')
    const lines: string[] = []
    await npmInstall(dir, (l) => lines.push(l))
    expect(lines.length).toBeGreaterThan(0)
    expect(existsSync(join(dir, 'package-lock.json'))).toBe(true)
  }, 60000)
  it('실패하면 마지막 출력을 담아 던진다', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'package.json'), '{ 깨진 json')
    await expect(npmInstall(dir, () => undefined)).rejects.toThrow(/npm/i)
  }, 60000)
})

describe('workCopyInfo', () => {
  it('작업본 폴더는 {dataDir}/{업체}/db-work', () => {
    expect(workDir('C:\\data', 'A업체')).toBe(join('C:\\data', 'A업체', 'db-work'))
    expect(workDir(' ', 'A업체')).toBe('')
  })
  it('없으면 exists false', () => {
    const root = tempDir()
    expect(workCopyInfo(root, 'A업체')).toEqual({ path: join(root, 'A업체', 'db-work'), exists: false, sqlCount: 0, savedAt: 0 })
    expect(workCopyInfo('', 'A업체')).toEqual({ path: '', exists: false, sqlCount: 0, savedAt: 0 })
  })
  it('.sql 수와 저장 기록의 시각을 읽는다', () => {
    const root = tempDir()
    const dir = join(root, 'A업체', 'db-work')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'users.sql'), '')
    writeFileSync(join(dir, 'orders.sql'), '')
    writeFileSync(join(dir, WORK_META_FILE), JSON.stringify({ savedAt: 1765000000000, tables: 2 }))
    expect(workCopyInfo(root, 'A업체')).toEqual({ path: dir, exists: true, sqlCount: 2, savedAt: 1765000000000 })
  })
  it('저장 기록이 없으면 폴더 수정 시각을 쓴다', () => {
    const root = tempDir()
    const dir = join(root, 'A업체', 'db-work')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'users.sql'), '')
    const info = workCopyInfo(root, 'A업체')
    expect(info.sqlCount).toBe(1)
    expect(info.savedAt).toBeGreaterThan(0)
  })
})
