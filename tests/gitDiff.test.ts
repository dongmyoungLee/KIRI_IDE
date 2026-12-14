import { describe, expect, it } from 'vitest'
import { addedFileDiff, countLines, parseDiff } from '../src/shared/gitDiff'

const SAMPLE = [
  'diff --git a/src/앱 설정.ts b/src/앱 설정.ts',
  'index 1111111..2222222 100644',
  '--- a/src/앱 설정.ts',
  '+++ b/src/앱 설정.ts',
  '@@ -1,4 +1,5 @@ export function 설정()',
  ' const a = 1',
  '-const b = 2',
  '+const b = 3',
  '+const c = 4',
  ' ',
  ' return a',
  '@@ -10,2 +11,1 @@',
  ' 끝',
  '-지움',
  ''
].join('\n')

describe('parseDiff', () => {
  it('추가·삭제·문맥 줄과 줄 번호를 읽는다', () => {
    const d = parseDiff(SAMPLE)
    expect(d.binary).toBe(false)
    expect(d.truncated).toBe(false)
    expect(d.added).toBe(2)
    expect(d.deleted).toBe(2)
    expect(d.lines.map((l) => l.kind)).toEqual(['hunk', 'ctx', 'del', 'add', 'add', 'ctx', 'ctx', 'hunk', 'ctx', 'del'])
    expect(d.lines[0].text).toBe('@@ -1,4 +1,5 @@ export function 설정()')
    expect(d.lines[1]).toEqual({ kind: 'ctx', text: 'const a = 1', oldNo: 1, newNo: 1 })
    expect(d.lines[2]).toEqual({ kind: 'del', text: 'const b = 2', oldNo: 2, newNo: null })
    expect(d.lines[3]).toEqual({ kind: 'add', text: 'const b = 3', oldNo: null, newNo: 2 })
    expect(d.lines[4]).toEqual({ kind: 'add', text: 'const c = 4', oldNo: null, newNo: 3 })
    expect(d.lines[5]).toEqual({ kind: 'ctx', text: '', oldNo: 3, newNo: 4 })
    expect(d.lines[6]).toEqual({ kind: 'ctx', text: 'return a', oldNo: 4, newNo: 5 })
    expect(d.lines[8]).toEqual({ kind: 'ctx', text: '끝', oldNo: 10, newNo: 11 })
    expect(d.lines[9]).toEqual({ kind: 'del', text: '지움', oldNo: 11, newNo: null })
  })

  it('머리말처럼 보이는 내용 줄(--- , +++)도 구간 안에서는 내용으로 읽는다', () => {
    const d = parseDiff(['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1,2 +1,2 @@', '--- 옛 줄', '+++ 새 줄', ' diff --git 은 내용', ''].join('\n'))
    expect(d.lines.slice(1)).toEqual([
      { kind: 'del', text: '-- 옛 줄', oldNo: 1, newNo: null },
      { kind: 'add', text: '++ 새 줄', oldNo: null, newNo: 1 },
      { kind: 'ctx', text: 'diff --git 은 내용', oldNo: 2, newNo: 2 }
    ])
  })

  it('줄 수가 생략된 구간 머리(@@ -1 +1 @@)와 CRLF 를 읽는다', () => {
    const d = parseDiff('diff --git a/x b/x\r\n--- a/x\r\n+++ b/x\r\n@@ -1 +1 @@\r\n-a\r\n+b\r\n')
    expect(d.lines.slice(1)).toEqual([
      { kind: 'del', text: 'a', oldNo: 1, newNo: null },
      { kind: 'add', text: 'b', oldNo: null, newNo: 1 }
    ])
  })

  it('"줄 끝에 줄바꿈 없음" 표시는 안내 줄로 바꾼다', () => {
    const d = parseDiff(['@@ -1 +1 @@', '-a', '\\ No newline at end of file', '+b', '\\ No newline at end of file', ''].join('\n'))
    expect(d.lines.map((l) => l.kind)).toEqual(['hunk', 'del', 'meta', 'add', 'meta'])
    expect(d.added).toBe(1)
    expect(d.deleted).toBe(1)
  })

  it('새 파일과 지운 파일', () => {
    const add = parseDiff(['diff --git a/n b/n', 'new file mode 100644', '--- /dev/null', '+++ b/n', '@@ -0,0 +1,2 @@', '+하나', '+둘', ''].join('\n'))
    expect(add.lines.slice(1).map((l) => [l.kind, l.newNo])).toEqual([['add', 1], ['add', 2]])
    const del = parseDiff(['diff --git a/n b/n', 'deleted file mode 100644', '--- a/n', '+++ /dev/null', '@@ -1,2 +0,0 @@', '-하나', '-둘', ''].join('\n'))
    expect(del.lines.slice(1).map((l) => [l.kind, l.oldNo])).toEqual([['del', 1], ['del', 2]])
  })

  it('바이너리 파일을 알아본다', () => {
    const d = parseDiff('diff --git a/로고.png b/로고.png\nindex 1..2 100644\nBinary files a/로고.png and b/로고.png differ\n')
    expect(d.binary).toBe(true)
    expect(d.lines).toEqual([])
    expect(parseDiff('diff --git a/x b/x\nGIT binary patch\nliteral 3\n').binary).toBe(true)
  })

  it('내용이 그대로인 이름 변경은 줄이 없다', () => {
    const d = parseDiff('diff --git a/옛.txt b/새.txt\nsimilarity index 100%\nrename from 옛.txt\nrename to 새.txt\n')
    expect(d).toEqual({ binary: false, lines: [], added: 0, deleted: 0, truncated: false })
  })

  it('두 파일이 이어지면 둘째 파일의 머리를 보여 준다', () => {
    const d = parseDiff(['diff --git a/a b/a', '@@ -1 +0,0 @@', '-x', 'diff --git a/b b/b', '@@ -0,0 +1 @@', '+x', ''].join('\n'))
    expect(d.lines.map((l) => l.kind)).toEqual(['hunk', 'del', 'meta', 'hunk', 'add'])
    expect(d.lines[2].text).toBe('a/b b/b')
  })

  it('줄 수 상한을 넘으면 잘랐다고 표시한다', () => {
    const body = Array.from({ length: 50 }, (_, i) => `+줄 ${i}`).join('\n')
    const d = parseDiff(`@@ -0,0 +1,50 @@\n${body}\n`, false, { maxLines: 10 })
    expect(d.lines).toHaveLength(10)
    expect(d.truncated).toBe(true)
  })

  it('출력이 중간에 끊겼으면 마지막(잘린) 줄을 버리고 잘렸다고 표시한다', () => {
    const d = parseDiff('@@ -0,0 +1,3 @@\n+하나\n+둘\n+세', true)
    expect(d.lines.map((l) => l.text)).toEqual(['@@ -0,0 +1,3 @@', '하나', '둘'])
    expect(d.truncated).toBe(true)
  })

  it('너무 긴 줄은 줄인다', () => {
    const d = parseDiff(`@@ -0,0 +1 @@\n+${'가'.repeat(50)}\n`, false, { maxLineLength: 10 })
    expect(d.lines[1].text).toBe(`${'가'.repeat(10)} …`)
  })
})

describe('addedFileDiff', () => {
  it('새 파일 전체를 추가된 줄로 만든다', () => {
    const d = addedFileDiff('하나\r\n둘\n')
    expect(d.added).toBe(2)
    expect(d.lines).toEqual([
      { kind: 'hunk', text: '@@ -0,0 +1,2 @@', oldNo: null, newNo: null },
      { kind: 'add', text: '하나', oldNo: null, newNo: 1 },
      { kind: 'add', text: '둘', oldNo: null, newNo: 2 }
    ])
  })

  it('빈 파일, 바이너리, 상한', () => {
    expect(addedFileDiff('')).toEqual({ binary: false, lines: [], added: 0, deleted: 0, truncated: false })
    expect(addedFileDiff('a\u0000b').binary).toBe(true)
    const d = addedFileDiff('1\n2\n3\n4\n', false, { maxLines: 2 })
    expect(d.lines).toHaveLength(3)
    expect(d.truncated).toBe(true)
    expect(d.added).toBe(4)
  })
})

describe('countLines', () => {
  it('마지막 줄바꿈 뒤의 빈 줄은 세지 않는다', () => {
    expect(countLines('')).toBe(0)
    expect(countLines('a')).toBe(1)
    expect(countLines('a\n')).toBe(1)
    expect(countLines('a\nb')).toBe(2)
    expect(countLines('a\n\n')).toBe(2)
  })
})
