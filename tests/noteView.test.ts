import { describe, it, expect } from 'vitest'
import { splitSections } from '../src/shared/noteParse'
import { renderMarkdown } from '../src/renderer/src/markdown'
import {
  countOpenCheckboxes, extractTitle, fileStem, foldAll, foldStorageKey, isCardOpen, normalizeNewlines, parseFolds, pickDefaultFile,
  relativeTime, restoreNewlines, viewBlocks, type ViewBlock
} from '../src/renderer/src/noteView'

const DOC = [
  '# 수정 및 피드백',
  '',
  '### 2026.06.02 (줌미팅)',
  '- [ ] 가',
  '',
  '### 기타 메모',
  '- [ ] 날짜 없음 1',
  '',
  '### 2026-06-16 (방문)',
  '- [x] 나',
  '- [ ] 다',
  '',
  '### 2026-06-09 (전화)',
  '- [ ] 라',
  '',
  '### 또 다른 메모',
  '- [ ] 날짜 없음 2'
].join('\n')

/** 구역(카드)만 골라낸다 */
function sectionsOf(md: string): Extract<ViewBlock, { kind: 'section' }>[] {
  const out: Extract<ViewBlock, { kind: 'section' }>[] = []
  for (const b of viewBlocks(splitSections(md).blocks)) if (b.kind === 'section') out.push(b)
  return out
}

describe('viewBlocks', () => {
  it('구역은 파일에 적힌 순서 그대로다(날짜순으로 다시 늘어놓지 않는다)', () => {
    expect(sectionsOf(DOC).map((e) => e.section.heading)).toEqual([
      '2026.06.02 (줌미팅)', '기타 메모', '2026-06-16 (방문)', '2026-06-09 (전화)', '또 다른 메모'
    ])
  })

  it('카드 밖의 글과 구역이 원문 순서대로 섞여 나오고, 빠지는 줄이 없다', () => {
    const md = [
      '머리말', '', '## 1. 개요', '개요 글', '', '### 1.1 목적', '- [ ] 가', '#### 세부', '세부 글', '',
      '## 2. 범위', '범위 글', '', '### 2.1 화면', '| a | b |', '| - | - |', '| 1 | 2 |', '', '---', '',
      '# 부록', '> 인용'
    ].join('\n')
    const blocks = viewBlocks(splitSections(md).blocks)
    expect(blocks.map((b) => (b.kind === 'text' ? `글:${b.body.split('\n')[0]}` : `구역:${b.section.heading}`))).toEqual([
      '글:머리말', '구역:1.1 목적', '글:## 2. 범위', '구역:2.1 화면', '글:# 부록'
    ])
    // 조각을 차례로 이으면 빈 줄을 뺀 원문의 모든 줄이 그 순서로 나온다
    const shown = blocks.flatMap((b) => (b.kind === 'text' ? b.body.split('\n') : [`### ${b.section.heading}`, ...b.section.body.split('\n')]))
    expect(shown.filter((l) => l.trim() !== '')).toEqual(md.split('\n').filter((l) => l.trim() !== ''))
  })

  it('줄 번호는 원문 기준이고, 본문을 렌더링하면 그 줄 번호가 나온다', () => {
    const entries = sectionsOf(DOC)
    const third = entries[2].section
    expect(third.startLine).toBe(8)
    const html = renderMarkdown(third.body, third.bodyStartLine)
    expect(html).toContain('data-line="9"')
    expect(html).toContain('data-line="10"')
    expect(renderMarkdown(entries[0].section.body, entries[0].section.bodyStartLine)).toContain('data-line="3"')
  })

  it('카드 밖 글의 체크박스도 원문 줄 번호를 가진다', () => {
    const blocks = viewBlocks(splitSections('### 가\n글\n\n## 나\n- [ ] 할 일').blocks)
    const text = blocks[1]
    expect(text.kind).toBe('text')
    if (text.kind === 'text') expect(renderMarkdown(text.body, text.startLine)).toContain('data-line="4"')
  })

  it('같은 제목이 반복되면 key 에 순번이 붙는다', () => {
    expect(sectionsOf('### 메모\n- [ ] a\n\n### 메모\n- [ ] b').map((e) => e.key)).toEqual(['메모', '메모#1'])
  })

  it('구역이 위로 추가되어 startLine 이 바뀌어도 key 는 제목 기준이라 같다', () => {
    const before = sectionsOf('### 2026-01-01 (a)\n- [ ] x')
    const after = sectionsOf('# 제목\n\n본문\n\n### 2026-01-01 (a)\n- [ ] x')
    expect(after[0].key).toBe(before[0].key)
    expect(after[0].section.startLine).not.toBe(before[0].section.startLine)
  })
})

describe('isCardOpen', () => {
  it('기본은 모두 펼침이고, 사용자가 직접 접은 것만 접힌다', () => {
    expect(['a', 'b', 'c', 'd', 'e', 'f'].map((k) => isCardOpen(k, {}))).toEqual([true, true, true, true, true, true])
    expect(isCardOpen('k', { k: false })).toBe(false)
    expect(isCardOpen('k', { k: true })).toBe(true)
    expect(isCardOpen('toString', {})).toBe(true)
  })
})

describe('접힘 기억', () => {
  it('저장 키는 새 버전이라 예전 키(si-ide:folds:…)의 값을 읽지 않는다', () => {
    const key = foldStorageKey('A업체', 'A업체_수정및피드백.md')
    expect(key).toBe('kiri-ide:note-folds:v2:A업체:A업체_수정및피드백.md')
    expect(key.startsWith('si-ide:folds:')).toBe(false)
  })
  it('저장된 값을 읽고, 깨졌거나 모양이 다르면 버린다(전부 펼침)', () => {
    expect(parseFolds('{"가":false,"나":true,"다":"x"}')).toEqual({ 가: false, 나: true })
    expect(parseFolds(null)).toEqual({})
    expect(parseFolds('')).toEqual({})
    expect(parseFolds('[false]')).toEqual({})
    expect(parseFolds('"글"')).toEqual({})
  })
  it('모두 접기·모두 펼치기', () => {
    const shut = foldAll(['가', '나'], false)
    expect(shut).toEqual({ 가: false, 나: false })
    expect(['가', '나'].some((k) => isCardOpen(k, shut))).toBe(false)
    expect(['가', '나'].every((k) => isCardOpen(k, foldAll(['가', '나'], true)))).toBe(true)
  })
})

describe('pickDefaultFile', () => {
  const notes = ['가_기획및요구사항.md', '가_개발환경.md', '가_수정및피드백.md']
  it('수정및피드백이 든 파일을 우선한다', () => {
    expect(pickDefaultFile(notes)).toBe('가_수정및피드백.md')
  })
  it('없으면 첫 파일, 목록이 비면 빈 문자열', () => {
    expect(pickDefaultFile(['a.md', 'b.md'])).toBe('a.md')
    expect(pickDefaultFile([])).toBe('')
  })
  it('이전에 보던 파일이 아직 있으면 그것을 유지한다', () => {
    expect(pickDefaultFile(notes, '가_개발환경.md')).toBe('가_개발환경.md')
    expect(pickDefaultFile(notes, '없는파일.md')).toBe('가_수정및피드백.md')
  })
})

describe('countOpenCheckboxes', () => {
  it('체크 안 된 것만 세고 코드 블록 안은 제외한다', () => {
    const md = '- [ ] a\n- [x] b\n- [] c\n```\n- [ ] 코드\n```\n  * [ ] d'
    expect(countOpenCheckboxes(md)).toBe(3)
  })
})

describe('extractTitle', () => {
  it('첫 줄 # 제목을 뽑고 그 줄은 비운다(줄 수 유지)', () => {
    const r = extractTitle('# 제목\n\n### 구역', '대체')
    expect(r.title).toBe('제목')
    expect(r.text).toBe('\n\n### 구역')
  })
  it('제목 줄이 없으면 fallback', () => {
    expect(extractTitle('본문\n# 뒤쪽', '대체')).toEqual({ title: '대체', text: '본문\n# 뒤쪽' })
    expect(extractTitle('', '대체').title).toBe('대체')
  })
})

describe('relativeTime', () => {
  const now = new Date(2026, 11, 3, 12, 0, 0).getTime()
  it('방금 전 / 분 / 시간 / 일 단위', () => {
    expect(relativeTime(now - 10_000, now)).toBe('방금 전')
    expect(relativeTime(now - 5 * 60_000, now)).toBe('5분 전')
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3시간 전')
    expect(relativeTime(now - 2 * 86_400_000, now)).toBe('2일 전')
  })
  it('일주일이 넘으면 날짜', () => {
    expect(relativeTime(new Date(2026, 10, 1, 9, 0, 0).getTime(), now)).toBe('2026-11-01')
  })
  it('미래 시각은 방금 전', () => {
    expect(relativeTime(now + 5000, now)).toBe('방금 전')
  })
})

describe('fileStem', () => {
  it('.md 를 뗀다', () => {
    expect(fileStem('A_수정및피드백.md')).toBe('A_수정및피드백')
  })
})

describe('줄바꿈 보존', () => {
  it('원문이 CRLF 면 편집한 글을 CRLF 로 되돌린다', () => {
    const original = '가\r\n나\r\n'
    const edited = normalizeNewlines(original)
    expect(edited).toBe('가\n나\n')
    expect(restoreNewlines(edited, original)).toBe(original)
    expect(restoreNewlines('가\n다\n', original)).toBe('가\r\n다\r\n')
  })
  it('원문이 LF 면 그대로 둔다', () => {
    expect(restoreNewlines('가\n나', '가\n나')).toBe('가\n나')
  })
})

describe('isNoteFile', () => {
  it('앱의 설정 파일(*_개발환경.md)은 노트가 아니다', async () => {
    const { isNoteFile } = await import('../src/renderer/src/noteView')
    expect(isNoteFile('가_개발환경.md')).toBe(false)
    expect(isNoteFile('가_기획및요구사항.md')).toBe(true)
  })
})
