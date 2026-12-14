import { describe, it, expect } from 'vitest'
import { fenceFrontmatter, renderInline, renderMarkdown } from '../src/renderer/src/markdown'

describe('renderMarkdown 체크박스', () => {
  it('체크박스 줄이 data-line 이 맞는 checkbox input 으로 나온다(lineOffset 반영)', () => {
    const html = renderMarkdown('- [ ] 첫째\n- [x] 둘째\n- [] 셋째', 10)
    const inputs = html.match(/<input [^>]*>/g) ?? []
    expect(inputs).toHaveLength(3)
    expect(inputs[0]).toContain('type="checkbox"')
    expect(inputs[0]).toContain('data-line="10"')
    expect(inputs[1]).toContain('data-line="11"')
    expect(inputs[2]).toContain('data-line="12"')
  })

  it('- [x] 만 checked 이고 글자에서 [ ] 는 사라진다', () => {
    const html = renderMarkdown('- [ ] 첫째\n- [x] 둘째', 0)
    const inputs = html.match(/<input [^>]*>/g) ?? []
    expect(inputs[0]).not.toContain('checked')
    expect(inputs[1]).toContain('checked')
    expect(html).toContain('<span>첫째</span>')
    expect(html).toContain('<span>둘째</span>')
    expect(html).not.toContain('[ ]')
    expect(html).not.toContain('[x]')
  })

  it('앞에 다른 블록이 있어도 줄 번호는 원문 기준이다', () => {
    const html = renderMarkdown('문단\n\n- [ ] 항목', 5)
    expect(html).toContain('data-line="7"')
  })

  it('들여쓴 하위 체크박스와 느슨한 목록도 줄 번호가 맞고 하위 목록은 라벨 밖에 있다', () => {
    const html = renderMarkdown('- [ ] 위\n  - [x] 아래\n\n- [ ] 다음', 0)
    expect(html).toContain('data-line="0"')
    expect(html).toContain('data-line="1"')
    expect(html).toContain('data-line="3"')
    expect(html).not.toContain('<p>')
    expect(html).toMatch(/<\/label>\s*<ul/)
  })

  it('코드 블록 안의 체크박스 모양은 체크박스가 아니다', () => {
    const html = renderMarkdown('```\n- [ ] 코드\n```', 0)
    expect(html).not.toContain('<input')
  })

  it('글자가 든 대괄호 항목은 체크박스가 아니다', () => {
    const html = renderMarkdown('- [미팅필요] 글', 0)
    expect(html).not.toContain('<input')
  })
})

describe('renderMarkdown 태그', () => {
  it('[미팅필요] 는 tag info 로 나오고 대괄호는 사라진다', () => {
    const html = renderMarkdown('- [ ] 엑셀 컬럼 [미팅필요]', 0)
    expect(html).toContain('<span class="tag info">미팅필요</span>')
    expect(html).not.toContain('[미팅필요]')
    expect(html).toContain('<span>엑셀 컬럼 <span class="tag info">미팅필요</span></span>')
  })

  it('태그는 글 속 제자리에 나온다(뒤로 옮기거나 띄어쓰기를 줄이지 않는다)', () => {
    const html = renderMarkdown('배열 [필수] 값은  두 칸 [긴급] 입니다', 0)
    expect(html).toContain('<p>배열 <span class="tag">필수</span> 값은  두 칸 <span class="tag err">긴급</span> 입니다</p>')
  })

  it('위키링크와 각주는 태그로 바꾸지 않고 그대로 보인다', () => {
    const html = renderMarkdown('[[다른노트]] 참고[^1]', 0)
    expect(html).not.toContain('class="tag')
    expect(html).toContain('[[다른노트]] 참고[^1]')
  })

  it('색 매핑이 없는 태그는 neutral(클래스 tag 만)', () => {
    const html = renderMarkdown('문단 [기타]', 0)
    expect(html).toContain('<span class="tag">기타</span>')
  })

  it('표 칸 안의 태그도 바뀐다', () => {
    const html = renderMarkdown('| 항목 | 상태 |\n| --- | --- |\n| 양식 | [확인필요] |', 0)
    expect(html).toContain('<span class="tag warn">확인필요</span>')
    expect(html).toContain('<div class="tbl"><table>')
  })

  it('링크 [글](url) 과 [x] 는 태그로 바꾸지 않는다', () => {
    const html = renderMarkdown('[글](https://example.com) 그리고 [x]', 0)
    expect(html).not.toContain('class="tag')
    expect(html).toContain('[x]')
  })
})

describe('renderMarkdown 안전', () => {
  it('원문의 <script> 는 이스케이프된다', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n- [ ] <img src=x onerror=alert(1)>', 0)
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;script&gt;')
  })

  it('링크는 href 대신 data-href 를 가진다', () => {
    const html = renderMarkdown('[사이트](https://example.com/a?b=1&c=2)', 0)
    expect(html).toContain('data-href="https://example.com/a?b=1&amp;c=2"')
    expect(html).not.toMatch(/\shref=/)
  })

  it('자동 링크(linkify)도 data-href 를 가진다', () => {
    const html = renderMarkdown('주소 https://example.com 입니다', 0)
    expect(html).toContain('data-href="https://example.com"')
  })

  it('javascript: 링크는 링크로 만들지 않는다', () => {
    const html = renderMarkdown('[나쁨](javascript:alert(1))', 0)
    expect(html).not.toContain('data-href')
  })
})

/** HTML 에서 태그를 떼고 화면에 보일 글자만 남긴다(빈칸은 하나로) */
function visibleText(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim()
}

describe('renderMarkdown 원문 그대로', () => {
  it('표·코드·인용·구분선·중첩 제목·체크박스의 글자가 빠짐없이 원문 순서로 나온다', () => {
    const src = [
      '> **프로젝트명:** A업체 생산관리', '> 담당: 홍길동', '',
      '## 1. 개요', '첫 문단', '둘째 줄', '',
      '#### 1.1.1 세부', '- 항목 하나', '  - 하위 항목', '1. 번호 하나', '',
      '| 구분 | 내용 |', '| --- | --- |', '| 화면 | 로그인<br>대시보드 |', '',
      '```sql', 'SELECT * FROM t WHERE a < 1;', '```', '',
      '---', '',
      '- [ ] 할 일', '- [x] 한 일', '',
      '끝 문단 `코드` 와 **굵게**'
    ].join('\n')
    const html = renderMarkdown(src, 0)
    expect(visibleText(html)).toBe(
      '프로젝트명: A업체 생산관리 담당: 홍길동 1. 개요 첫 문단 둘째 줄 1.1.1 세부 항목 하나 하위 항목 번호 하나 ' +
      '구분 내용 화면 로그인 대시보드 SELECT * FROM t WHERE a < 1; 할 일 한 일 끝 문단 코드 와 굵게'
    )
    expect(html).toContain('<blockquote>')
    expect(html).toContain('<h2>1. 개요</h2>')
    expect(html).toContain('<h4>1.1.1 세부</h4>')
    expect(html).toContain('<hr>')
    expect(html).toContain('<pre><code class="language-sql">')
    expect(html.match(/<input /g)).toHaveLength(2)
  })

  it('표 칸의 <br> 은 줄바꿈으로 그리고, 다른 HTML 은 글자로 남는다', () => {
    const html = renderMarkdown('| a |\n| - |\n| 가<br>나<BR/>다 <b>굵게</b> |', 0)
    expect(html).toContain('가<br>\n나<br>\n다 &lt;b&gt;굵게&lt;/b&gt;')
  })
})

describe('renderInline', () => {
  it('제목 한 줄을 문단 태그 없이 그리고 글자를 줄이지 않는다', () => {
    const html = renderInline('📅 2026.06.02 로그인 **수정** (줌미팅) `v2`')
    expect(html).toBe('📅 2026.06.02 로그인 <strong>수정</strong> (줌미팅) <code>v2</code>')
  })
  it('HTML 은 이스케이프된다', () => {
    expect(renderInline('<img src=x onerror=alert(1)>')).not.toContain('<img')
  })
})

describe('fenceFrontmatter', () => {
  it('머리말의 --- 두 줄을 코드 울타리로 바꾸고 줄 수는 그대로', () => {
    const src = '---\nfavorite: false\n---\n본문'
    const out = fenceFrontmatter(src)
    expect(out.split('\n')).toHaveLength(4)
    expect(out.startsWith('```yaml\n')).toBe(true)
    expect(out).toContain('\n```\n본문')
  })

  it('머리말이 없거나 닫히지 않으면 그대로', () => {
    expect(fenceFrontmatter('# 제목\n---\n글')).toBe('# 제목\n---\n글')
    expect(fenceFrontmatter('---\n닫는 줄 없음')).toBe('---\n닫는 줄 없음')
  })
})
