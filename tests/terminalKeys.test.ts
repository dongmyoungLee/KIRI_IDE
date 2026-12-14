import { describe, expect, it } from 'vitest'
import { appShortcut, clipboardKey, terminalShortcut, type KeyLike, zoomKey, zoomedSize } from '../src/renderer/src/terminalKeys'

function key(code: string, mods: Partial<KeyLike> = {}): KeyLike {
  return { code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods }
}

describe('terminalShortcut', () => {
  it('Ctrl+Shift+T 는 Claude 새 탭', () => {
    expect(terminalShortcut(key('KeyT', { ctrlKey: true, shiftKey: true }))).toBe('newClaude')
  })
  it('Ctrl+Shift+` 는 PowerShell 새 탭', () => {
    expect(terminalShortcut(key('Backquote', { ctrlKey: true, shiftKey: true }))).toBe('newPowerShell')
  })
  it('Ctrl+W 는 탭 닫기', () => {
    expect(terminalShortcut(key('KeyW', { ctrlKey: true }))).toBe('close')
  })
  it('조합이 다르면 단축키가 아니다', () => {
    expect(terminalShortcut(key('KeyT', { ctrlKey: true }))).toBeNull()
    expect(terminalShortcut(key('Backquote', { ctrlKey: true }))).toBeNull()
    expect(terminalShortcut(key('KeyW', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(terminalShortcut(key('KeyW', { ctrlKey: true, altKey: true }))).toBeNull()
    expect(terminalShortcut(key('KeyT', { ctrlKey: true, shiftKey: true, metaKey: true }))).toBeNull()
    expect(terminalShortcut(key('KeyW'))).toBeNull()
    expect(terminalShortcut(key('KeyC', { ctrlKey: true }))).toBeNull()
  })
})

describe('clipboardKey', () => {
  it('Ctrl+C 는 선택 영역이 있을 때만 복사', () => {
    expect(clipboardKey(key('KeyC', { ctrlKey: true }), true)).toBe('copy')
    expect(clipboardKey(key('KeyC', { ctrlKey: true }), false)).toBeNull()
  })
  it('Ctrl+V 와 Shift+Insert 는 붙여넣기', () => {
    expect(clipboardKey(key('KeyV', { ctrlKey: true }), false)).toBe('paste')
    expect(clipboardKey(key('KeyV', { ctrlKey: true }), true)).toBe('paste')
    expect(clipboardKey(key('Insert', { shiftKey: true }), false)).toBe('paste')
  })
  it('그 외 키는 터미널로 보낸다', () => {
    expect(clipboardKey(key('KeyC', { ctrlKey: true, shiftKey: true }), true)).toBeNull()
    expect(clipboardKey(key('KeyV', { ctrlKey: true, altKey: true }), false)).toBeNull()
    expect(clipboardKey(key('Insert'), false)).toBeNull()
    expect(clipboardKey(key('Insert', { ctrlKey: true, shiftKey: true }), false)).toBeNull()
    expect(clipboardKey(key('KeyA', { ctrlKey: true }), true)).toBeNull()
  })
})

describe('appShortcut', () => {
  it('Ctrl+K / Ctrl+B / Ctrl+` 는 팔레트, 업체 목록, 하단 패널', () => {
    expect(appShortcut(key('KeyK', { ctrlKey: true }))).toBe('palette')
    expect(appShortcut(key('KeyB', { ctrlKey: true }))).toBe('sidebar')
    expect(appShortcut(key('Backquote', { ctrlKey: true }))).toBe('bottom')
  })
  it('Ctrl+Enter 는 선택된 업체로 전환', () => {
    expect(appShortcut(key('Enter', { ctrlKey: true }))).toBe('switch')
    expect(appShortcut(key('NumpadEnter', { ctrlKey: true }))).toBe('switch')
  })
  it('Ctrl+1..4 는 탭 이동', () => {
    expect(appShortcut(key('Digit1', { ctrlKey: true }))).toBe('tab1')
    expect(appShortcut(key('Digit4', { ctrlKey: true }))).toBe('tab4')
    expect(appShortcut(key('Digit5', { ctrlKey: true }))).toBeNull()
    expect(appShortcut(key('Digit0', { ctrlKey: true }))).toBeNull()
  })
  it('Ctrl 만 누른 조합이 아니면 터미널로 보낸다', () => {
    expect(appShortcut(key('KeyK'))).toBeNull()
    expect(appShortcut(key('Enter'))).toBeNull()
    expect(appShortcut(key('KeyK', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(appShortcut(key('KeyB', { ctrlKey: true, altKey: true }))).toBeNull()
    expect(appShortcut(key('Enter', { ctrlKey: true, metaKey: true }))).toBeNull()
    expect(appShortcut(key('Backquote', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(appShortcut(key('KeyC', { ctrlKey: true }))).toBeNull()
    expect(appShortcut(key('KeyL', { ctrlKey: true }))).toBeNull()
  })
})

describe('zoomKey', () => {
  const k = (code: string, over: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({ code, ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, ...over })
  it('Ctrl 과 +, -, 0 으로 확대·축소·원래대로', () => {
    expect(zoomKey(k('Equal'))).toBe('in')
    expect(zoomKey(k('Equal', { shiftKey: true }))).toBe('in')
    expect(zoomKey(k('NumpadAdd'))).toBe('in')
    expect(zoomKey(k('Minus'))).toBe('out')
    expect(zoomKey(k('NumpadSubtract'))).toBe('out')
    expect(zoomKey(k('Digit0'))).toBe('reset')
  })
  it('Ctrl 이 없거나 다른 키면 넘긴다', () => {
    expect(zoomKey(k('Equal', { ctrlKey: false }))).toBeNull()
    expect(zoomKey(k('Equal', { altKey: true }))).toBeNull()
    expect(zoomKey(k('Minus', { shiftKey: true }))).toBeNull()
    expect(zoomKey(k('KeyA'))).toBeNull()
  })
  it('글자 크기는 범위를 벗어나지 않는다', () => {
    const range = { min: 8, max: 32 }
    expect(zoomedSize(13, 'in', range)).toBe(14)
    expect(zoomedSize(13, 'out', range)).toBe(12)
    expect(zoomedSize(32, 'in', range)).toBe(32)
    expect(zoomedSize(8, 'out', range)).toBe(8)
    expect(zoomedSize(20, 'reset', range)).toBe(13)
  })
})
