import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm'

export interface UrlHit { text: string; start: number; end: number }

const URL_RE = /https?:\/\/[^\s"'`<>│┃|]+/g
/** 문장 끝에 붙은 문장 부호는 주소에서 뺀다 */
const TRAILING_RE = /[.,;:!?)\]}>'"]+$/

/** 한 줄에서 http(s) 주소를 찾는다. start/end 는 0 부터 세는 글자 위치(end 는 마지막 글자 다음). */
export function findUrls(line: string): UrlHit[] {
  const hits: UrlHit[] = []
  for (const m of line.matchAll(URL_RE)) {
    let text = m[0]
    const tail = TRAILING_RE.exec(text)
    if (tail) {
      // 주소 안에 여는 괄호가 있으면 닫는 괄호 하나는 주소의 일부로 본다(위키 주소 등)
      const keep = tail[0].startsWith(')') && text.slice(0, tail.index).includes('(') ? 1 : 0
      text = text.slice(0, tail.index + keep)
    }
    if (text.length > 'https://'.length) hits.push({ text, start: m.index, end: m.index + text.length })
  }
  return hits
}

/** 글자 위치를 화면 칸으로 바꾼다(한글처럼 두 칸을 쓰는 글자를 센다). 1 부터 세는 칸 번호를 돌려준다. */
function columnOf(term: Terminal, y: number, index: number): number {
  const line = term.buffer.active.getLine(y - 1)
  if (!line) return index + 1
  let chars = 0
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x)
    if (!cell) break
    const width = cell.getWidth()
    if (width === 0) continue
    if (chars >= index) return x + 1
    chars += cell.getChars().length || 1
  }
  return line.length
}

/** 터미널 출력의 http(s) 주소를 밑줄 링크로 만들고, Ctrl+클릭하면 open 으로 넘긴다. */
export function urlLinkProvider(term: Terminal, open: (url: string) => void): ILinkProvider {
  return {
    provideLinks(y: number, callback: (links: ILink[] | undefined) => void): void {
      try {
        const line = term.buffer.active.getLine(y - 1)
        if (!line) return callback(undefined)
        const hits = findUrls(line.translateToString(true))
        if (hits.length === 0) return callback(undefined)
        callback(hits.map((h) => ({
          text: h.text,
          range: { start: { x: columnOf(term, y, h.start), y }, end: { x: columnOf(term, y, h.end) - 1, y } },
          decorations: { underline: true, pointerCursor: true },
          activate: (e: MouseEvent, text: string): void => {
            if (e.ctrlKey || e.metaKey) open(text)
          }
        })))
      } catch (e: unknown) {
        console.error('터미널 링크를 찾지 못했습니다', e)
        callback(undefined)
      }
    }
  }
}
