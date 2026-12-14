import { describe, it, expect } from 'vitest'
import { hexToSgr, recolor } from '../src/renderer/src/terminalRecolor'

const RULES = [{ from: '55;55;55', to: '30;58;95' }]

describe('hexToSgr', () => {
  it('hex 색을 SGR 숫자로 바꾼다', () => {
    expect(hexToSgr(' #1E3A5F ')).toBe('30;58;95')
    expect(hexToSgr('blue')).toBe('')
  })
})

describe('recolor', () => {
  it('입력 블록의 배경색만 바꾼다', () => {
    expect(recolor('\x1b[48;2;55;55;55m> 안녕\x1b[49m', RULES)).toBe('\x1b[48;2;30;58;95m> 안녕\x1b[49m')
  })
  it('다른 속성과 함께 온 지정도 바꾼다', () => {
    expect(recolor('\x1b[1;48;2;55;55;55;38;2;255;255;255mx', RULES)).toBe('\x1b[1;48;2;30;58;95;38;2;255;255;255mx')
  })
  it('글자색(38)과 다른 배경색은 그대로 둔다', () => {
    const s = '\x1b[38;2;55;55;55ma\x1b[48;2;55;55;56mb\x1b[48;2;155;55;55mc'
    expect(recolor(s, RULES)).toBe(s)
  })
  it('규칙이 없거나 색 지정이 없으면 그대로', () => {
    expect(recolor('\x1b[48;2;55;55;55mx', [])).toBe('\x1b[48;2;55;55;55mx')
    expect(recolor('plain', RULES)).toBe('plain')
  })
})
