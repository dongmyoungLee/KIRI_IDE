import MarkdownIt from 'markdown-it'
import type { StateCore, Token } from 'markdown-it'
import { parseCheckboxLine, splitTags, tagTone } from '@shared/noteParse'

type TaskMeta = { line: number; checked: boolean; standalone: boolean }
type TagMeta = { tag: string; tone: string }

const md = new MarkdownIt({ html: false, linkify: true, breaks: true })
const esc = md.utils.escapeHtml

const CHECKBOX_PREFIX = /^\[( |x|X|[oO][kK])?\]\s?/
const BR_TEST = /<br\s*\/?>/i
const BR_SPLIT = /<br\s*\/?>/gi

function taskMeta(tok: Token): TaskMeta | null {
  const meta: unknown = tok.meta
  if (typeof meta === 'object' && meta !== null && 'checked' in meta && 'line' in meta) return meta as TaskMeta
  return null
}

function tagMeta(tok: Token): TagMeta | null {
  const meta: unknown = tok.meta
  if (typeof meta === 'object' && meta !== null && 'tag' in meta) return meta as TagMeta
  return null
}

/** 체크박스 줄(원문 기준 줄 번호를 계산해 둔다)과 [태그] 를 토큰 단계에서 바꾼다. */
function noteRule(state: StateCore): void {
  const lineOffset = typeof state.env === 'object' && state.env !== null && 'lineOffset' in state.env
    ? Number((state.env as { lineOffset: number }).lineOffset)
    : 0
  const lines = state.src.split('\n')
  const tokens = state.tokens

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.type !== 'list_item_open' || !tok.map) continue
    const cb = parseCheckboxLine(lines[tok.map[0]] ?? '')
    if (!cb) continue

    const inline = tokens[i + 2]
    const hasLabel = tokens[i + 1]?.type === 'paragraph_open' && inline?.type === 'inline'
    const meta: TaskMeta = { line: lineOffset + tok.map[0], checked: cb.checked, standalone: !hasLabel }
    tok.meta = meta
    tok.attrJoin('class', 'task')

    // 이 항목을 담은 목록에는 점(불릿)을 숨기는 표시를 단다
    for (let k = i - 1; k >= 0; k--) {
      if (tokens[k].level === tok.level - 1 && tokens[k].type === 'bullet_list_open') {
        if (tokens[k].attrGet('class') !== 'task-list') tokens[k].attrSet('class', 'task-list')
        break
      }
    }
    if (!hasLabel) continue

    // 첫 문단은 라벨 안에 넣는다(느슨한 목록이어도 <p> 를 쓰지 않는다). 하위 목록은 라벨 밖에 둔다.
    tokens[i + 1].hidden = true
    if (tokens[i + 3]?.type === 'paragraph_close') tokens[i + 3].hidden = true
    inline.content = inline.content.replace(CHECKBOX_PREFIX, '')
    const first = inline.children?.[0]
    if (first && first.type === 'text') first.content = first.content.replace(CHECKBOX_PREFIX, '')

    const end = new state.Token('si_todo_end', '', 0)
    tokens.splice(i + 3, 0, end)
  }

  for (const tok of tokens) {
    if (tok.type !== 'inline' || !tok.children) continue
    const next: Token[] = []
    for (const child of tok.children) {
      if (child.type !== 'text') {
        next.push(child)
        continue
      }
      // 글은 적힌 순서 그대로 두고 [태그] 와 <br> 만 제자리에서 바꾼다(글을 옮기거나 띄어쓰기를 줄이지 않는다)
      const parts = splitTags(child.content)
      if (parts.every((p) => 'text' in p) && !BR_TEST.test(child.content)) {
        next.push(child)
        continue
      }
      for (const part of parts) {
        if ('tag' in part) {
          const t = new state.Token('si_tag', '', 0)
          const meta: TagMeta = { tag: part.tag, tone: tagTone(part.tag) }
          t.meta = meta
          next.push(t)
          continue
        }
        // 표 칸 등에서 줄을 나누려고 적는 <br> 은 줄바꿈으로 그린다(다른 HTML 은 지금처럼 글자로 보인다)
        part.text.split(BR_SPLIT).forEach((piece, k) => {
          if (k > 0) next.push(new state.Token('hardbreak', 'br', 0))
          if (piece === '') return
          const t = new state.Token('text', '', 0)
          t.content = piece
          next.push(t)
        })
      }
    }
    tok.children = next
  }
}

md.core.ruler.push('si_note', noteRule)

md.renderer.rules.list_item_open = (tokens, idx, options, _env, self) => {
  const meta = taskMeta(tokens[idx])
  if (!meta) return self.renderToken(tokens, idx, options)
  const input = `<input type="checkbox" class="cbx" data-line="${meta.line}"${meta.checked ? ' checked' : ''}>`
  const label = `<label class="todo">${input}<span>`
  return `<li class="task">${label}${meta.standalone ? '</span></label>' : ''}`
}

md.renderer.rules.si_todo_end = () => '</span></label>'

md.renderer.rules.si_tag = (tokens, idx) => {
  const meta = tagMeta(tokens[idx])
  if (!meta) return ''
  const tone = meta.tone === 'neutral' ? '' : ` ${meta.tone}`
  return `<span class="tag${tone}">${esc(meta.tag)}</span>`
}

md.renderer.rules.link_open = (tokens, idx) => {
  const href = String(tokens[idx].attrGet('href') ?? '')
  return `<a data-href="${esc(href)}" role="link" tabindex="0">`
}

md.renderer.rules.table_open = () => '<div class="tbl"><table>'
md.renderer.rules.table_close = () => '</table></div>'

/** 마크다운을 HTML 문자열로. 체크박스의 data-line 은 lineOffset 을 더한 원문 줄 번호(0 기준). */
export function renderMarkdown(src: string, lineOffset: number): string {
  return md.render(src, { lineOffset })
}

/** 제목 한 줄을 HTML 로(문단 태그 없이). 굵게·코드·링크·[태그] 가 본문과 같게 나온다 */
export function renderInline(src: string): string {
  return md.renderInline(src, { lineOffset: 0 })
}

/**
 * 파일 맨 앞의 머리말(---) 두 줄을 코드 울타리로 바꿔 보여 준다. 줄 수는 그대로라 줄 번호가 어긋나지 않는다.
 * 머리말이 없으면 원문 그대로.
 */
export function fenceFrontmatter(text: string): string {
  const lines = text.split('\n')
  if (lines[0].replace(/^﻿/, '').trimEnd() !== '---') return text
  for (let j = 1; j < lines.length; j++) {
    if (lines[j].trimEnd() === '---') {
      lines[0] = '```yaml'
      lines[j] = '```'
      return lines.join('\n')
    }
  }
  return text
}
