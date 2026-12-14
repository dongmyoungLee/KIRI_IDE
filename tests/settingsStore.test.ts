import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../src/main/settingsStore'

let file: string
beforeEach(() => { file = join(mkdtempSync(join(tmpdir(), 'siide-')), 'settings.json') })

describe('SettingsStore', () => {
  it('파일이 없으면 기본값을 돌려준다', () => {
    const s = new SettingsStore(file).load()
    expect(s.mysql.host).toBe('localhost')
    // 개인 DB 이름이 기본값에 박혀 있지 않다(처음 설치한 사람은 설정에서 적는다)
    expect(s.mysql.database).toBe('')
    expect(s.dataDir).toBe('')
  })
  it('저장한 값을 다시 읽는다', () => {
    new SettingsStore(file).update({ theme: 'dark', mysql: { port: 3307 } })
    const s = new SettingsStore(file).load()
    expect(s.theme).toBe('dark')
    expect(s.mysql.port).toBe(3307)
    expect(s.mysql.host).toBe('localhost')
  })
  it('파일에 없는 항목은 기본값으로 채운다', () => {
    writeFileSync(file, JSON.stringify({ theme: 'light' }))
    const s = new SettingsStore(file).load()
    expect(s.theme).toBe('light')
    expect(s.layout.sidebarWidth).toBe(264)
  })
  it('깨진 파일은 백업하고 기본값을 돌려준다', () => {
    writeFileSync(file, '{ 깨짐')
    expect(new SettingsStore(file).load().theme).toBe('system')
    expect(readFileSync(file + '.bak', 'utf8')).toBe('{ 깨짐')
  })
  it('저장 후 임시 파일이 남지 않는다', () => {
    new SettingsStore(file).update({ theme: 'dark' })
    expect(existsSync(file + '.tmp')).toBe(false)
  })
})
