import { describe, it, expect } from 'vitest'
import { DEFAULT_SETTINGS, TERMINAL_SKIN_IDS, deepMerge, dropRetiredSettings, isTerminalSkin, normalizeSettings } from '@shared/settings'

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

describe('터미널 스킨 설정', () => {
  it('기본값은 기본 스킨, 반응 효과 켜짐, 효과음 꺼짐', () => {
    expect(DEFAULT_SETTINGS.terminal.skin).toBe('default')
    expect(DEFAULT_SETTINGS.terminal.skinEffects).toBe(true)
    expect(DEFAULT_SETTINGS.terminal.skinSounds).toBe(false)
  })
  it('스킨 항목이 없는 예전 설정 파일도 기본값으로 채워 읽는다', () => {
    const old = { terminal: { claudeCommand: 'claude', defaultShell: 'cmd', fontSize: 15 } }
    const merged = normalizeSettings(deepMerge(DEFAULT_SETTINGS, old as Partial<typeof DEFAULT_SETTINGS>))
    expect(merged.terminal).toEqual({ claudeCommand: 'claude', defaultShell: 'cmd', fontSize: 15, skin: 'default', skinEffects: true, skinSounds: false, claudeIntro: true })
  })
  it('시작 인트로는 기본으로 켜져 있고, 참·거짓이 아니면 켜짐으로 되돌린다', () => {
    expect(DEFAULT_SETTINGS.terminal.claudeIntro).toBe(true)
    const bad = deepMerge(DEFAULT_SETTINGS, { terminal: { claudeIntro: 'no' } } as unknown as Partial<typeof DEFAULT_SETTINGS>)
    expect(normalizeSettings(bad).terminal.claudeIntro).toBe(true)
    const off = deepMerge(DEFAULT_SETTINGS, { terminal: { claudeIntro: false } })
    expect(normalizeSettings(off).terminal.claudeIntro).toBe(false)
  })
  it('모르는 스킨이나 모양이 틀린 값은 기본값으로 되돌린다', () => {
    const bad = deepMerge(DEFAULT_SETTINGS, { terminal: { skin: 'neon', skinEffects: 'yes', skinSounds: 1 } } as unknown as Partial<typeof DEFAULT_SETTINGS>)
    const fixed = normalizeSettings(bad)
    expect(fixed.terminal.skin).toBe('default')
    expect(fixed.terminal.skinEffects).toBe(true)
    expect(fixed.terminal.skinSounds).toBe(false)
  })
  it('올바른 값은 그대로 두고 같은 객체를 돌려준다', () => {
    const ok = deepMerge(DEFAULT_SETTINGS, { terminal: { skin: 'pixelNight', skinSounds: true } })
    expect(normalizeSettings(ok)).toBe(ok)
    expect(ok.terminal.skin).toBe('pixelNight')
  })
  it('isTerminalSkin 은 목록에 있는 id 만 받는다', () => {
    for (const id of TERMINAL_SKIN_IDS) expect(isTerminalSkin(id)).toBe(true)
    for (const id of ['rainCafe', 'hanokNight', 'aquarium', 'retroOs', 'maineCoon']) expect(isTerminalSkin(id)).toBe(true)
    expect(isTerminalSkin('Default')).toBe(false)
    expect(isTerminalSkin(null)).toBe(false)
  })
})
