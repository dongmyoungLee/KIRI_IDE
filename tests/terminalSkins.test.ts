import { describe, it, expect } from 'vitest'
import { TERMINAL_SKIN_IDS } from '@shared/settings'
import { ANSI_KEYS, SKINS, SKIN_LIST, USER_BLOCK_HOVER_INDEX, USER_BLOCK_INDEX, skinFont, skinOf, skinRecolorRules, skinTheme } from '../src/renderer/src/terminalSkins/skins'
import { recolor } from '../src/renderer/src/terminalRecolor'

const HEX6 = /^#[0-9A-F]{6}$/i
const HEX6_8 = /^#[0-9A-F]{6}([0-9A-F]{2})?$/i

describe('터미널 스킨 목록', () => {
  it('설정의 스킨 id 마다 정의가 하나씩, 같은 순서로 있다', () => {
    expect(SKIN_LIST.map((s) => s.id)).toEqual([...TERMINAL_SKIN_IDS])
    for (const id of TERMINAL_SKIN_IDS) expect(SKINS[id].id).toBe(id)
  })
  it('모르는 값은 기본 스킨으로 본다', () => {
    expect(skinOf('pixelCat').id).toBe('pixelCat')
    expect(skinOf('없는-스킨').id).toBe('default')
    expect(skinOf(undefined).id).toBe('default')
    expect(skinOf(3).id).toBe('default')
  })
  it('기본 스킨은 지금 여백 그대로이고 장식 색이 없다', () => {
    expect(SKINS.default.palette).toBeNull()
    expect(SKINS.default.padding).toEqual({ top: 8, right: 4, bottom: 8, left: 12 })
    expect(skinTheme(SKINS.default)).toBeNull()
    expect(skinRecolorRules(SKINS.default)).toBeNull()
  })
  it('스킨 색은 모두 올바른 hex 다', () => {
    for (const s of SKIN_LIST) {
      if (!s.palette) continue
      const p = s.palette
      for (const c of [p.background, p.foreground, p.cursor, p.userBlock, p.userBlockHover]) expect(c).toMatch(HEX6)
      expect(p.selection).toMatch(HEX6_8)
      for (const k of ANSI_KEYS) expect(p.ansi[k]).toMatch(HEX6)
    }
  })
})

describe('skinTheme', () => {
  it('16색과 커서·선택색을 채우고 바탕은 같은 색을 투명하게 넘긴다', () => {
    const p = SKINS.hanji.palette
    const t = skinTheme(SKINS.hanji)
    expect(p).not.toBeNull()
    expect(t).not.toBeNull()
    if (!p || !t) return
    expect(t.background).toBe(`${p.background}00`)
    expect(t.foreground).toBe(p.foreground)
    expect(t.cursor).toBe(p.cursor)
    expect(t.cursorAccent).toBe(p.background)
    expect(t.selectionBackground).toBe(p.selection)
    for (const k of ANSI_KEYS) expect(t[k]).toBe(p.ansi[k])
  })
})

describe('skinFont', () => {
  it('스킨 글꼴이 없으면 기본 글꼴을 그대로 쓴다', () => {
    expect(skinFont(SKINS.hanji, '"D2Coding", monospace')).toBe('"D2Coding", monospace')
  })
  it('스킨 글꼴은 따옴표로 감싸 기본 글꼴 앞에 붙인다', () => {
    const f = skinFont(SKINS.pixelCat, '"D2Coding", monospace')
    expect(f.startsWith('"GalmuriMono11", ')).toBe(true)
    expect(f.endsWith('"D2Coding", monospace')).toBe(true)
  })
})

describe('skinRecolorRules', () => {
  it('Claude Code 입력 블록의 어두운·밝은 배경을 스킨 색으로 바꾼다', () => {
    const rules = skinRecolorRules(SKINS.doodle) ?? []
    // #FFF3A8 → 255;243;168, #FBEA85 → 251;234;133. 반투명하게 그리려고 팔레트 번호로 바꾼다
    expect(rules).toContainEqual({ from: '55;55;55', to: '255;243;168', index: USER_BLOCK_INDEX })
    expect(rules).toContainEqual({ from: '240;240;240', to: '255;243;168', index: USER_BLOCK_INDEX })
    expect(rules).toContainEqual({ from: '70;70;70', to: '251;234;133', index: USER_BLOCK_HOVER_INDEX })
    expect(rules).toHaveLength(6)
  })
  it('스킨 테마는 그 팔레트 번호에 반투명 입력 블록 색을 넣는다', () => {
    const ext = skinTheme(SKINS.doodle)?.extendedAnsi ?? []
    expect(ext[USER_BLOCK_INDEX - 16]).toMatch(/^#FFF3A8[0-9A-F]{2}$/i)
    expect(ext[USER_BLOCK_HOVER_INDEX - 16]).toMatch(/^#FBEA85[0-9A-F]{2}$/i)
    expect(ext[USER_BLOCK_INDEX - 16]?.toUpperCase().endsWith('FF')).toBe(false)
  })
  it('recolor 는 팔레트 번호 규칙이면 48;5;번호 로 바꾼다', () => {
    const out = recolor('\x1b[48;2;55;55;55mhi\x1b[0m', skinRecolorRules(SKINS.hanji) ?? [])
    expect(out).toBe(`\x1b[48;5;${USER_BLOCK_INDEX}mhi\x1b[0m`)
  })
})
