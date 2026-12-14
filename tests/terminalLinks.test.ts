import { describe, it, expect } from 'vitest'
import { findUrls } from '../src/renderer/src/terminalLinks'

describe('findUrls', () => {
  it('한 줄의 http(s) 주소를 위치와 함께 찾는다', () => {
    const line = '문서: https://example.com/a?b=1 그리고 http://localhost:5173/'
    expect(findUrls(line).map((h) => h.text)).toEqual(['https://example.com/a?b=1', 'http://localhost:5173/'])
    const h = findUrls(line)[0]
    expect(line.slice(h.start, h.end)).toBe(h.text)
  })
  it('문장 끝의 문장 부호와 괄호는 주소에서 뺀다', () => {
    expect(findUrls('(https://example.com/x).')[0].text).toBe('https://example.com/x')
    expect(findUrls('see https://example.com, ok')[0].text).toBe('https://example.com')
  })
  it('주소 안의 괄호 짝은 남긴다', () => {
    expect(findUrls('https://example.com/a_(b)')[0].text).toBe('https://example.com/a_(b)')
  })
  it('주소가 없으면 빈 배열', () => {
    expect(findUrls('npm run dev')).toEqual([])
    expect(findUrls('https://')).toEqual([])
  })
})
