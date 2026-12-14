import { describe, it, expect } from 'vitest'
import { DEFAULT_SETTINGS, deepMerge, dropRetiredSettings } from '@shared/settings'

describe('deepMerge', () => {
  it('중첩된 일부 값만 덮어쓴다', () => {
    const r = deepMerge(DEFAULT_SETTINGS, { mysql: { port: 3307 } })
    expect(r.mysql.port).toBe(3307)
    expect(r.mysql.host).toBe('localhost')
    expect(r.theme).toBe('system')
  })
  it('원본을 바꾸지 않는다', () => {
    deepMerge(DEFAULT_SETTINGS, { theme: 'dark' })
    expect(DEFAULT_SETTINGS.theme).toBe('system')
  })
  it('undefined 값은 무시한다', () => {
    const r = deepMerge(DEFAULT_SETTINGS, { theme: undefined })
    expect(r.theme).toBe('system')
  })
})

describe('dropRetiredSettings', () => {
  it('없어진 claudeAddOtherDir 는 버리고 나머지는 그대로 둔다', () => {
    const saved = { theme: 'dark', terminal: { claudeCommand: 'claude', claudeAddOtherDir: false, fontSize: 15 } }
    const cleaned = dropRetiredSettings(saved)
    expect(cleaned).toEqual({ theme: 'dark', terminal: { claudeCommand: 'claude', fontSize: 15 } })
    expect(saved.terminal.claudeAddOtherDir).toBe(false)
    const merged = deepMerge(DEFAULT_SETTINGS, cleaned as Partial<typeof DEFAULT_SETTINGS>)
    expect(merged.terminal).toEqual({ ...DEFAULT_SETTINGS.terminal, claudeCommand: 'claude', fontSize: 15 })
    expect('claudeAddOtherDir' in merged.terminal).toBe(false)
  })
  it('해당 항목이 없거나 모양이 이상한 값은 그대로 돌려준다', () => {
    const plain = { terminal: { fontSize: 13 } }
    expect(dropRetiredSettings(plain)).toBe(plain)
    expect(dropRetiredSettings(null)).toBeNull()
    expect(dropRetiredSettings({ terminal: 'x' })).toEqual({ terminal: 'x' })
  })
})
