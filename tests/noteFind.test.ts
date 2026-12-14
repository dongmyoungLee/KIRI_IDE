import { describe, it, expect } from 'vitest'
import { countLabel, findInSegments, findRanges, firstIndexFrom, foldCase, stepIndex } from '../src/renderer/src/noteFind'

describe('findRanges', () => {
  it('일치하는 범위를 앞에서부터 모두 돌려준다', () => {
    expect(findRanges('가나다 가나 가', '가나')).toEqual([{ start: 0, end: 2 }, { start: 4, end: 6 }])
  })
  it('대소문자를 구분하지 않는다', () => {
    expect(findRanges('Login login LOGIN', 'LoGiN')).toEqual([{ start: 0, end: 5 }, { start: 6, end: 11 }, { start: 12, end: 17 }])
  })
  it('겹치는 결과는 세지 않는다', () => {
    expect(findRanges('aaaa', 'aa')).toEqual([{ start: 0, end: 2 }, { start: 2, end: 4 }])
    expect(findRanges('aaa', 'aa')).toEqual([{ start: 0, end: 2 }])
    expect(findRanges('가가가가가', '가가')).toHaveLength(2)
  })
  it('빈 검색어와 없는 글은 결과가 없다', () => {
    expect(findRanges('가나다', '')).toEqual([])
    expect(findRanges('', '가')).toEqual([])
    expect(findRanges('가나다', '라')).toEqual([])
  })
  it('한글과 영문이 섞여도 위치가 맞다', () => {
    const text = 'A업체 로그인 화면: Login 버튼, 로그인 실패'
    const r = findRanges(text, '로그인')
    expect(r).toHaveLength(2)
    for (const x of r) expect(text.slice(x.start, x.end)).toBe('로그인')
    expect(findRanges(text, 'a업체')).toEqual([{ start: 0, end: 3 }])
  })
  it('공백과 기호도 글자 그대로 찾는다', () => {
    expect(findRanges('a.b a*b (a)', 'a*b')).toEqual([{ start: 4, end: 7 }])
    expect(findRanges('두  칸', '  ')).toEqual([{ start: 1, end: 3 }])
  })
  it('소문자로 바꾸면 길이가 달라지는 글자가 있어도 위치가 어긋나지 않는다', () => {
    const text = 'İstanbul 로그인 LOGIN'
    expect(foldCase(text)).toHaveLength(text.length)
    const [r] = findRanges(text, 'login')
    expect(text.slice(r.start, r.end)).toBe('LOGIN')
  })
})

describe('findInSegments', () => {
  it('한 토막 안의 결과는 그 토막의 위치로 나온다', () => {
    expect(findInSegments(['가나다', '\n', '라 가나'], '가나')).toEqual([
      { startSeg: 0, startOffset: 0, endSeg: 0, endOffset: 2 },
      { startSeg: 2, startOffset: 2, endSeg: 2, endOffset: 4 }
    ])
  })
  it('굵은 글씨처럼 토막이 나뉜 글도 이어서 찾는다', () => {
    // "로그인 **화면** 수정" 은 텍스트 노드 3개로 그려진다
    expect(findInSegments(['로그인 ', '화면', ' 수정'], '인 화면 수')).toEqual([
      { startSeg: 0, startOffset: 2, endSeg: 2, endOffset: 2 }
    ])
  })
  it('토막 경계에서 시작하거나 끝나는 결과, 빈 토막', () => {
    expect(findInSegments(['가', '', '나다', '라'], '나다')).toEqual([
      { startSeg: 2, startOffset: 0, endSeg: 2, endOffset: 2 }
    ])
    expect(findInSegments(['가나', '다'], '가나')).toEqual([{ startSeg: 0, startOffset: 0, endSeg: 0, endOffset: 2 }])
  })
  it('대소문자 무시, 빈 검색어, 빈 목록', () => {
    expect(findInSegments(['Ab', 'C'], 'abc')).toEqual([{ startSeg: 0, startOffset: 0, endSeg: 1, endOffset: 1 }])
    expect(findInSegments(['가나'], '')).toEqual([])
    expect(findInSegments([], '가')).toEqual([])
  })
})

describe('stepIndex', () => {
  it('다음·이전으로 가고 끝에서 돌아간다', () => {
    expect(stepIndex(0, 3, 1)).toBe(1)
    expect(stepIndex(2, 3, 1)).toBe(0)
    expect(stepIndex(0, 3, -1)).toBe(2)
    expect(stepIndex(1, 3, -1)).toBe(0)
  })
  it('결과가 없으면 -1, 현재 번호가 없으면 처음이나 끝', () => {
    expect(stepIndex(0, 0, 1)).toBe(-1)
    expect(stepIndex(-1, 3, 1)).toBe(0)
    expect(stepIndex(-1, 3, -1)).toBe(2)
    expect(stepIndex(9, 3, 1)).toBe(0)
  })
})

describe('firstIndexFrom', () => {
  const ranges = [{ start: 2, end: 4 }, { start: 10, end: 12 }]
  it('위치 뒤의 첫 결과, 없으면 처음으로 돌아간다', () => {
    expect(firstIndexFrom(ranges, 0)).toBe(0)
    expect(firstIndexFrom(ranges, 3)).toBe(1)
    expect(firstIndexFrom(ranges, 10)).toBe(1)
    expect(firstIndexFrom(ranges, 11)).toBe(0)
    expect(firstIndexFrom([], 0)).toBe(-1)
  })
})

describe('countLabel', () => {
  it('"n / 전체", 결과 없음, 빈 검색어', () => {
    expect(countLabel(0, 12, '가')).toBe('1 / 12')
    expect(countLabel(-1, 0, '가')).toBe('결과 없음')
    expect(countLabel(-1, 0, '')).toBe('')
  })
})
