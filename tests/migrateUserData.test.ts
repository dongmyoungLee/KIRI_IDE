import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrateUserData } from '../src/main/migrateUserData'

let root = ''
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'kiri-migrate-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

describe('migrateUserData', () => {
  it('예전 폴더의 설정과 상태를 새 폴더로 복사하고 예전 폴더는 남긴다', () => {
    const oldDir = join(root, 'old')
    const newDir = join(root, 'new')
    mkdirSync(oldDir)
    writeFileSync(join(oldDir, 'settings.json'), '{"theme":"dark"}')
    writeFileSync(join(oldDir, 'state.json'), '{"selected":"A업체"}')
    expect(migrateUserData(oldDir, newDir)).toEqual(['settings.json', 'state.json'])
    expect(readFileSync(join(newDir, 'settings.json'), 'utf8')).toBe('{"theme":"dark"}')
    expect(readFileSync(join(newDir, 'state.json'), 'utf8')).toBe('{"selected":"A업체"}')
    expect(existsSync(join(oldDir, 'settings.json'))).toBe(true)
  })
  it('새 폴더에 설정이 이미 있으면 덮어쓰지 않는다', () => {
    const oldDir = join(root, 'old')
    const newDir = join(root, 'new')
    mkdirSync(oldDir)
    mkdirSync(newDir)
    writeFileSync(join(oldDir, 'settings.json'), 'old')
    writeFileSync(join(newDir, 'settings.json'), 'new')
    expect(migrateUserData(oldDir, newDir)).toEqual([])
    expect(readFileSync(join(newDir, 'settings.json'), 'utf8')).toBe('new')
  })
  it('예전 폴더가 없으면 아무것도 하지 않는다', () => {
    expect(migrateUserData(join(root, 'none'), join(root, 'new'))).toEqual([])
    expect(existsSync(join(root, 'new'))).toBe(false)
  })
})
