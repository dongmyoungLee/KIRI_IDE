import { describe, it, expect } from 'vitest'
import { detectDoneMarker, extractTags, parseCheckboxLine, setCheckboxLine, splitSections, splitTags, tagTone } from '../src/shared/noteParse'

const DOC = [
  '# 수정 및 피드백',
  '',
  '소개 문단',
  '',
  '### 📅 2026.06.02 (줌미팅)',
  '- [ ] 첫째 [미팅필요]',
  '- [x] 둘째',
  '- [미팅필요] 체크박스 아님',
  '',
  '---',
  '',
  '### 2026-06-09 (전화)',
  '- [x] 하나',
  '- [] 둘',
  '',
  '### 기타 메모',
  '그냥 글'
].join('\n')

describe('splitSections', () => {
  it('구역 3개의 title/date/kind/startLine/total/done', () => {
    const r = splitSections(DOC)
    expect(r.preamble).toBe('# 수정 및 피드백\n\n소개 문단\n')
    expect(r.preambleStartLine).toBe(0)
    expect(r.sections).toHaveLength(3)
    const [a, b, c] = r.sections
    expect(a.title).toBe('2026.06.02 (줌미팅)')
    expect(a.date).toBe('2026-06-02')
    expect(a.kind).toBe('줌미팅')
    expect(a.startLine).toBe(4)
    expect(a.bodyStartLine).toBe(5)
    expect(a.total).toBe(2)
    expect(a.done).toBe(1)
    expect(b.date).toBe('2026-06-09')
    expect(b.kind).toBe('전화')
    expect(b.startLine).toBe(11)
    expect(b.total).toBe(2)
    expect(b.done).toBe(1)
    expect(c.title).toBe('기타 메모')
    expect(c.date).toBe('')
    expect(c.kind).toBe('')
    expect(c.total).toBe(0)
    expect(c.body).toBe('그냥 글')
  })
  it('한 자리 월·일과 슬래시 형식을 정규화한다', () => {
    const r = splitSections('### 📅 2026.6.2 (줌미팅)\n### 2026/12/3 회의\n')
    expect(r.sections[0].date).toBe('2026-06-02')
    expect(r.sections[0].title).toBe('2026.6.2 (줌미팅)')
    expect(r.sections[1].date).toBe('2026-12-03')
  })
  it('### 가 없으면 구역이 없고 전체가 preamble', () => {
    const r = splitSections('# 제목\n\n## 소제목\n본문\n')
    expect(r.sections).toEqual([])
    expect(r.preamble).toBe('# 제목\n\n## 소제목\n본문\n')
  })
  it('구역 끝의 --- 구분선도 body 에 남는다(끝의 빈 줄만 뗀다)', () => {
    const r = splitSections(DOC)
    expect(r.sections[0].body).toBe('- [ ] 첫째 [미팅필요]\n- [x] 둘째\n- [미팅필요] 체크박스 아님\n\n---')
  })
  it('제목 줄은 heading 에 원문 그대로 남는다(앞의 기호, 날짜 뒤의 글 포함)', () => {
    const r = splitSections('### 📅 2026.06.02 로그인 화면 **수정** (줌미팅) 후속\n글')
    expect(r.sections[0].heading).toBe('📅 2026.06.02 로그인 화면 **수정** (줌미팅) 후속')
    expect(r.sections[0].date).toBe('2026-06-02')
  })
  it('구역은 다음 #·## 제목에서 끝나고, 그 제목부터는 카드 밖의 글 조각이 된다', () => {
    const r = splitSections('머리말\n\n### 가\n가 글\n#### 가-1\n세부\n\n## 둘째 장\n장 글\n\n### 나\n나 글\n\n# 부록\n끝')
    expect(r.blocks.map((b) => b.kind)).toEqual(['text', 'section', 'text', 'section', 'text'])
    expect(r.sections.map((s) => s.body)).toEqual(['가 글\n#### 가-1\n세부', '나 글'])
    const texts = r.blocks.flatMap((b) => (b.kind === 'text' ? [b] : []))
    expect(texts.map((b) => b.startLine)).toEqual([0, 7, 13])
    expect(texts[1].body).toBe('## 둘째 장\n장 글\n')
    expect(texts[2].body).toBe('# 부록\n끝')
  })
  it('### 가 없는 문서는 글 조각 하나, 빈 문서는 조각이 없다', () => {
    const r = splitSections('# 제목\n\n## 소제목\n본문\n')
    expect(r.blocks).toEqual([{ kind: 'text', body: '# 제목\n\n## 소제목\n본문\n', startLine: 0 }])
    expect(splitSections('\n\n').blocks).toEqual([])
  })
  it('코드 블록 안의 # 줄은 조각을 나누지 않는다', () => {
    const r = splitSections('### 가\n```\n## 가짜\n```\n뒤 글')
    expect(r.blocks).toHaveLength(1)
    expect(r.sections[0].body).toBe('```\n## 가짜\n```\n뒤 글')
  })
  it('CRLF 문서에서도 줄 번호가 맞다', () => {
    const r = splitSections(DOC.replace(/\n/g, '\r\n'))
    expect(r.sections.map(s => s.startLine)).toEqual([4, 11, 15])
    expect(r.sections[0].body).not.toContain('\r')
    expect(r.sections[1].total).toBe(2)
  })
  it('코드 블록 안의 ### 는 구역이 아니다', () => {
    const r = splitSections('### A\n```\n### 가짜\n- [ ] 가짜\n```\n- [ ] 진짜\n')
    expect(r.sections).toHaveLength(1)
    expect(r.sections[0].total).toBe(1)
  })
})

describe('parseCheckboxLine', () => {
  it('여러 형태를 인식한다', () => {
    expect(parseCheckboxLine('- []')).toEqual({ checked: false, indent: '', marker: '-', rest: '' })
    expect(parseCheckboxLine('- [ ] 글')).toEqual({ checked: false, indent: '', marker: '-', rest: '글' })
    expect(parseCheckboxLine('- [x] 글')?.checked).toBe(true)
    expect(parseCheckboxLine('  * [X] 글')).toEqual({ checked: true, indent: '  ', marker: '*', rest: '글' })
  })
  it('체크박스가 아닌 줄은 null', () => {
    expect(parseCheckboxLine('- [미팅필요] 글')).toBeNull()
    expect(parseCheckboxLine('- 일반')).toBeNull()
    expect(parseCheckboxLine('[ ] 글머리 없음')).toBeNull()
  })
})

describe('setCheckboxLine', () => {
  it('체크/해제 왕복', () => {
    const a = '  - [ ] 가나다 [긴급]'
    const b = setCheckboxLine(a, true)
    expect(b).toBe('  - [x] 가나다 [긴급]')
    expect(setCheckboxLine(b as string, false)).toBe(a)
  })
  it('[] 는 해제 시 [ ] 로 쓴다', () => {
    expect(setCheckboxLine('- [] 글', false)).toBe('- [ ] 글')
    expect(setCheckboxLine('- [] 글', true)).toBe('- [x] 글')
  })
  it('대문자 X 를 해제하고 나머지는 그대로 둔다', () => {
    expect(setCheckboxLine('* [X]   글  ', false)).toBe('* [ ]   글  ')
  })
  it('체크박스 줄이 아니면 null', () => {
    expect(setCheckboxLine('- 일반', true)).toBeNull()
  })
})

describe('extractTags', () => {
  it('태그 2개를 뽑고 본문에서 제거한다', () => {
    expect(extractTags('로그인 [미팅필요] 수정 [긴급]')).toEqual({ text: '로그인 수정', tags: ['미팅필요', '긴급'] })
  })
  it('[x] 와 마크다운 링크는 제외한다', () => {
    const r = extractTags('[x] 글 [링크](http://a.b) [X] [열세글자이상으로길어지는태그] [ 공백 ]')
    expect(r.tags).toEqual([])
    expect(r.text).toBe('[x] 글 [링크](http://a.b) [X] [열세글자이상으로길어지는태그] [ 공백 ]')
  })
})

describe('splitTags', () => {
  it('태그를 제자리에서 나누고 글의 순서와 띄어쓰기는 그대로 둔다', () => {
    expect(splitTags('로그인 [미팅필요] 수정 [긴급]')).toEqual([
      { text: '로그인 ' }, { tag: '미팅필요' }, { text: ' 수정 ' }, { tag: '긴급' }
    ])
    expect(splitTags('태그 없음')).toEqual([{ text: '태그 없음' }])
    expect(splitTags('')).toEqual([])
  })
  it('[x]·[OK], 링크, 위키링크, 참조, 각주, 긴 글, 공백이 든 것은 태그가 아니다', () => {
    for (const s of ['[x] 글 [OK]', '[링크](http://a.b)', '[[다른 노트]] [[노트]]', '[글][참조]', '각주[^1]', '[열세글자이상으로길어지는태그]', '[ 공백 ]']) {
      expect(splitTags(s)).toEqual([{ text: s }])
    }
  })
})

describe('tagTone', () => {
  it('5종', () => {
    expect(tagTone('미팅필요')).toBe('info')
    for (const t of ['긴급', '오류', '버그']) expect(tagTone(t)).toBe('err')
    for (const t of ['확인필요', '보류', '대기']) expect(tagTone(t)).toBe('warn')
    expect(tagTone('완료')).toBe('run')
    expect(tagTone('기타')).toBe('neutral')
  })
})

describe('[OK] 완료 표기', () => {
  it('- [OK] 는 체크된 체크박스다', () => {
    expect(parseCheckboxLine('- [OK] 품목코드 확인')).toEqual({ checked: true, indent: '', marker: '-', rest: '품목코드 확인' })
    expect(parseCheckboxLine('  - [ok] 소문자')?.checked).toBe(true)
  })
  it('[OK] 는 태그로 뽑지 않는다', () => {
    expect(extractTags('[OK] 처리함 [미팅필요]')).toEqual({ text: '[OK] 처리함', tags: ['미팅필요'] })
  })
  it('문서의 완료 표기 관례를 따른다', () => {
    expect(detectDoneMarker('- [OK] a\n- [OK] b\n- [x] c\n- [] d')).toBe('OK')
    expect(detectDoneMarker('- [x] a\n- [ ] b')).toBe('x')
    expect(detectDoneMarker('본문에 [OK] 라는 글자만 있음')).toBe('x')
  })
  it('체크할 때 지정한 표기로 쓴다', () => {
    expect(setCheckboxLine('- [] 할 일', true, 'OK')).toBe('- [OK] 할 일')
    expect(setCheckboxLine('- [OK] 할 일', false, 'OK')).toBe('- [ ] 할 일')
  })
})
