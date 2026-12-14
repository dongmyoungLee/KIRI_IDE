<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import BrandArt from './BrandArt.vue'
import type { NoteContent } from '@shared/client'
import type { NoteSection } from '@shared/noteParse'
import { errorText } from '@shared/errorText'
import { splitSections } from '@shared/noteParse'
import NoteSectionCard from './NoteSectionCard.vue'
import NoteFindBar from './NoteFindBar.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { useClients } from '@/stores/clients'
import { fenceFrontmatter, renderInline, renderMarkdown } from '@/markdown'
import {
  countOpenCheckboxes, extractTitle, fileStem, foldAll, foldStorageKey, isCardOpen, isNoteFile, normalizeNewlines, parseFolds,
  pickDefaultFile, relativeTime, restoreNewlines, viewBlocks
} from '@/noteView'
import { countLabel, findInSegments, findRanges, firstIndexFrom, stepIndex, type TextRange } from '@/noteFind'

const emit = defineEmits<{ 'open-settings': [] }>()

const clients = useClients()

const file = ref('')
const note = ref<NoteContent | null>(null)
const loadError = ref('')
const banner = ref('')
const conflict = ref(false)
const editing = ref(false)
const draft = ref('')
const saving = ref(false)
const now = ref(Date.now())
const rootEl = ref<HTMLElement | null>(null)
const editorEl = ref<HTMLTextAreaElement | null>(null)
const folds = ref<Record<string, boolean>>({})
/** 찾기 때문에 잠시 펼친 카드(접힘 기억에는 저장하지 않는다) */
const forced = ref<Set<string>>(new Set())
const confirmOpen = ref(false)

type ViewState = 'loading' | 'nodir' | 'empty' | 'none' | 'nonotes' | 'ready'
const viewState = computed<ViewState>(() => {
  if (clients.clientsDir === '') return 'nodir'
  if (!clients.loaded) return 'loading'
  if (clients.list.length === 0) return 'empty'
  const c = clients.selectedClient
  if (!c) return 'none'
  return c.notes.filter(isNoteFile).length === 0 ? 'nonotes' : 'ready'
})

/** 노트 목록. 앱이 설정을 담아 두는 *_개발환경.md 는 노트가 아니므로 뺀다 */
const notes = computed(() => (clients.selectedClient?.notes ?? []).filter(isNoteFile))

// ----- 파일 선택과 읽기 -----

function scroller(): HTMLElement | null {
  return rootEl.value?.closest<HTMLElement>('.pane') ?? null
}

function applyNote(res: NoteContent): void {
  const sameDoc = note.value !== null && note.value.client === res.client && note.value.file === res.file
  const sc = scroller()
  const top = sc?.scrollTop ?? 0
  note.value = res
  if (sameDoc && sc) void nextTick(() => { sc.scrollTop = top })
}

let loadSeq = 0
async function load(): Promise<void> {
  const c = clients.selectedClient
  const f = file.value
  if (!c || f === '') {
    note.value = null
    return
  }
  const mine = ++loadSeq
  try {
    const res = await window.api.readNote(c.name, f)
    if (mine !== loadSeq) return
    loadError.value = ''
    const cur = note.value
    if (cur && cur.client === res.client && cur.file === res.file && cur.mtimeMs === res.mtimeMs) return
    applyNote(res)
  } catch (e: unknown) {
    if (mine !== loadSeq) return
    console.error(e)
    loadError.value = errorText(e)
    note.value = null
  }
}

function resetView(): void {
  loadSeq++
  note.value = null
  editing.value = false
  draft.value = ''
  banner.value = ''
  conflict.value = false
  loadError.value = ''
}

watch(
  () => clients.selectedClient?.name ?? '',
  () => {
    resetView()
    file.value = pickDefaultFile(notes.value)
  },
  { immediate: true }
)
// 폴더 감시로 파일 목록이 바뀌었을 때, 보던 파일이 사라지면 기본 파일로 돌아간다
watch(
  () => notes.value.join('\n'),
  () => {
    if (!notes.value.includes(file.value)) {
      resetView()
      file.value = pickDefaultFile(notes.value)
    }
  }
)
watch([() => clients.selectedClient?.name ?? '', file], () => {
  folds.value = readFolds()
  forced.value = new Set()
  void load()
}, { immediate: true })

// ----- 카드 접힘 상태(업체·파일별로 기억) -----

function readFolds(): Record<string, boolean> {
  try {
    return parseFolds(localStorage.getItem(foldStorageKey(clients.selected, file.value)))
  } catch (e: unknown) {
    console.error(e)
    return {}
  }
}

function saveFolds(): void {
  try {
    localStorage.setItem(foldStorageKey(clients.selected, file.value), JSON.stringify(folds.value))
  } catch (e: unknown) {
    console.error(e)
  }
}

/** 기본은 모두 펼침. 사용자가 직접 접은 카드만 접히고, 찾기 결과가 든 카드는 접혀 있어도 펼쳐 보인다 */
function cardOpen(key: string): boolean {
  return forced.value.has(key) || isCardOpen(key, folds.value)
}

function toggleCard(key: string): void {
  const next = !cardOpen(key)
  if (forced.value.has(key)) {
    const rest = new Set(forced.value)
    rest.delete(key)
    forced.value = rest
  }
  folds.value = { ...folds.value, [key]: next }
  saveFolds()
}

// ----- 화면에 보일 내용 -----

/** 원문에서 줄바꿈만 맞추고, 맨 앞 머리말(---)은 코드 블록으로 보이게 한 글 */
const fenced = computed(() => {
  const n = note.value
  return n ? fenceFrontmatter(normalizeNewlines(n.text).replace(/^﻿/, '')) : null
})
const prepared = computed(() => {
  const n = note.value
  return n && fenced.value !== null ? extractTitle(fenced.value, fileStem(n.file)) : null
})
const parsed = computed(() => (prepared.value ? splitSections(prepared.value.text) : null))
/** 제목이 문서의 첫 줄(# 제목)이면 본문처럼 그린 HTML. 파일 이름을 대신 쓰는 경우는 빈 글 */
const titleHtml = computed(() => {
  const p = prepared.value
  return p && p.text !== fenced.value ? renderInline(p.title) : ''
})

type Item =
  | { kind: 'text'; key: string; html: string }
  | { kind: 'section'; key: string; section: NoteSection; bodyId: string; headHtml: string; html: string }
/** 화면에 그릴 조각들. 순서는 파일에 적힌 그대로이고, 원문의 모든 줄이 어느 한 조각에 들어 있다 */
const items = computed<Item[]>(() => {
  const p = parsed.value
  if (!p) return []
  return viewBlocks(p.blocks).map((b, i): Item => (b.kind === 'text'
    ? { kind: 'text', key: b.key, html: renderMarkdown(b.body, b.startLine) }
    : {
        kind: 'section',
        key: b.key,
        section: b.section,
        bodyId: `card-body-${i}`,
        headHtml: renderInline(b.section.heading),
        html: renderMarkdown(b.section.body, b.section.bodyStartLine)
      }))
})
const sectionKeys = computed(() => items.value.filter((x) => x.kind === 'section').map((x) => x.key))
const anyOpen = computed(() => sectionKeys.value.some(cardOpen))

/** 모두 접기 / 모두 펼치기: 하나라도 펼쳐져 있으면 모두 접고, 다 접혀 있으면 모두 펼친다 */
function toggleAll(): void {
  const open = !anyOpen.value
  forced.value = new Set()
  folds.value = foldAll(sectionKeys.value, open)
  saveFolds()
}
const openCount = computed(() => (note.value ? countOpenCheckboxes(note.value.text) : 0))
const lead = computed(() => (note.value ? `미완료 ${openCount.value}건 · 마지막 수정 ${relativeTime(note.value.mtimeMs, now.value)}` : ''))

// ----- 체크박스와 링크 -----

let queue: Promise<void> = Promise.resolve()

async function toggle(input: HTMLInputElement, checked: boolean): Promise<void> {
  const n = note.value
  const line = Number(input.dataset.line)
  const expected = n ? n.text.split(/\r?\n/)[line] : undefined
  if (!n || expected === undefined) {
    input.checked = !checked
    await load()
    return
  }
  try {
    banner.value = ''
    const res = await window.api.toggleCheckbox(n.client, n.file, line, expected, checked)
    if (note.value && note.value.client === res.client && note.value.file === res.file) applyNote(res)
  } catch (e: unknown) {
    console.error(e)
    input.checked = !checked
    banner.value = errorText(e)
    conflict.value = false
    await load()
  }
}

async function openLink(href: string): Promise<void> {
  if (!/^https?:\/\//i.test(href)) return
  try {
    await window.api.openExternal(href)
  } catch (e: unknown) {
    console.error(e)
    banner.value = errorText(e)
    conflict.value = false
  }
}

function onDocClick(e: MouseEvent): void {
  const t = e.target
  if (!(t instanceof Element)) return
  if (t instanceof HTMLInputElement && t.type === 'checkbox' && t.dataset.line !== undefined) {
    // 브라우저가 이미 체크 상태를 바꿨다(화면에 먼저 반영). 파일 쓰기는 순서대로 처리한다.
    const checked = t.checked
    queue = queue.then(() => toggle(t, checked))
    return
  }
  const a = t.closest<HTMLElement>('a[data-href]')
  if (a?.dataset.href) {
    e.preventDefault()
    void openLink(a.dataset.href)
  }
}

function onDocKey(e: KeyboardEvent): void {
  // 찾기 줄이 떠 있으면 노트 어디에서든 Esc 로 닫는다
  if (e.key === 'Escape' && findOpen.value && !e.defaultPrevented) {
    e.preventDefault()
    e.stopPropagation()
    closeFind()
    return
  }
  if (e.key !== 'Enter') return
  const t = e.target
  if (t instanceof HTMLElement && t.dataset.href) {
    e.preventDefault()
    void openLink(t.dataset.href)
  }
}

// ----- 편집 -----

const dirty = computed(() => editing.value && note.value !== null && draft.value !== normalizeNewlines(note.value.text))

let resolver: ((ok: boolean) => void) | null = null
function ask(): Promise<boolean> {
  confirmOpen.value = true
  return new Promise<boolean>((resolve) => { resolver = resolve })
}
function answer(ok: boolean): void {
  confirmOpen.value = false
  resolver?.(ok)
  resolver = null
}

/** 저장하지 않은 변경이 있으면 물어보고, 계속 가도 되는지 돌려준다 */
async function canLeave(): Promise<boolean> {
  return dirty.value ? ask() : true
}

async function switchFile(name: string): Promise<void> {
  if (name === file.value) return
  if (!(await canLeave())) return
  resetView()
  file.value = name
}

function startEdit(): void {
  if (!note.value) return
  draft.value = normalizeNewlines(note.value.text)
  editing.value = true
  banner.value = ''
  conflict.value = false
  void nextTick(() => editorEl.value?.focus())
}

async function cancelEdit(): Promise<void> {
  if (!(await canLeave())) return
  editing.value = false
  banner.value = ''
  conflict.value = false
}

async function save(): Promise<void> {
  const n = note.value
  if (!n || saving.value || !editing.value) return
  saving.value = true
  try {
    const res = await window.api.writeNote(n.client, n.file, restoreNewlines(draft.value, n.text), n.mtimeMs)
    applyNote(res)
    editing.value = false
    banner.value = ''
    conflict.value = false
  } catch (e: unknown) {
    console.error(e)
    banner.value = errorText(e)
    conflict.value = banner.value.includes('다른 곳에서 파일이 수정되었습니다')
  } finally {
    saving.value = false
  }
}

function onEditorKey(e: KeyboardEvent): void {
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyS') {
    e.preventDefault()
    void save()
  }
}

/** 충돌 후: 디스크의 최신 내용을 다시 불러와 편집 내용도 그것으로 바꾼다 */
async function reloadAfterConflict(): Promise<void> {
  const n = note.value
  if (!n) return
  try {
    const res = await window.api.readNote(n.client, n.file)
    applyNote(res)
    draft.value = normalizeNewlines(res.text)
    banner.value = ''
    conflict.value = false
  } catch (e: unknown) {
    console.error(e)
    banner.value = errorText(e)
  }
}

// ----- 노트 안에서 찾기 (Ctrl+F) -----
// 읽기 화면은 CSS Custom Highlight API 로 텍스트 노드의 범위만 칠한다(v-html 로 그린 DOM 은 건드리지 않는다).
// 편집 화면은 textarea 안의 일치 위치를 선택한다.

const HL_ALL = 'note-find'
const HL_CUR = 'note-find-cur'
/** 찾기 줄이 위쪽을 가리는 높이(현재 결과가 그 밑에 숨지 않게 띄울 여백) */
const FIND_BAR_SPACE = 64

const findOpen = ref(false)
const findQuery = ref('')
const findTotal = ref(0)
const findCur = ref(-1)
const findBar = ref<InstanceType<typeof NoteFindBar> | null>(null)
const findLabel = computed(() => countLabel(findCur.value, findTotal.value, findQuery.value))

/** 읽기 화면의 일치 범위(문서 순서)와 그 범위가 든 카드의 key(카드 밖이면 '') */
let readHits: { range: Range; card: string }[] = []
/** 편집 화면의 일치 범위(draft 안의 위치) */
let editHits: TextRange[] = []
/** 마지막으로 찾은 문서. 파일이나 업체가 바뀌면 처음부터 다시 찾는다 */
let findDoc = ''

function clearHighlights(): void {
  try {
    CSS.highlights.delete(HL_ALL)
    CSS.highlights.delete(HL_CUR)
  } catch (e: unknown) {
    console.error(e)
  }
}

/** 화면의 글(제목·카드 밖 글·카드 제목·카드 본문)에서 일치 범위를 모은다. 접힌 카드의 글도 포함한다 */
function collectReadHits(): { range: Range; card: string }[] {
  const root = rootEl.value
  const out: { range: Range; card: string }[] = []
  if (!root || findQuery.value === '') return out
  for (const scope of root.querySelectorAll<HTMLElement>('[data-find]')) {
    const nodes: Text[] = []
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
      if (n instanceof Text) nodes.push(n)
    }
    const card = scope.closest<HTMLElement>('[data-card]')?.dataset.card ?? ''
    for (const m of findInSegments(nodes.map((n) => n.data), findQuery.value)) {
      const range = document.createRange()
      range.setStart(nodes[m.startSeg], m.startOffset)
      range.setEnd(nodes[m.endSeg], m.endOffset)
      out.push({ range, card })
    }
  }
  return out
}

/** 일치하는 글자를 모두 칠하고 현재 것은 더 진하게 칠한다 */
function paint(): void {
  clearHighlights()
  if (!findOpen.value || editing.value || readHits.length === 0) return
  try {
    const all = new Highlight()
    for (const h of readHits) all.add(h.range)
    CSS.highlights.set(HL_ALL, all)
    const cur = readHits[findCur.value]
    if (cur) {
      const one = new Highlight(cur.range)
      one.priority = 1
      CSS.highlights.set(HL_CUR, one)
    }
  } catch (e: unknown) {
    console.error(e)
  }
}

/** textarea 내용 안에서의 상자(내용의 왼쪽 위 기준 px) */
interface EditorBox { top: number; left: number; width: number; height: number }

/**
 * textarea 안의 범위가 내용의 어디에 그려지는지 잰다. 같은 글꼴·너비의 숨은 상자에 같은 글을 넣어 잰다(줄바꿈 포함).
 * textarea 는 초점이 없으면 선택한 글자를 칠하지 않으므로, 현재 결과를 이 상자 자리에 따로 표시한다.
 */
function measureEditor(ta: HTMLTextAreaElement, range: TextRange): EditorBox {
  const cs = getComputedStyle(ta)
  const box = document.createElement('div')
  const mark = document.createElement('span')
  box.style.cssText = 'position:absolute;visibility:hidden;left:-9999px;top:0;white-space:pre-wrap;overflow-wrap:break-word;box-sizing:border-box;'
  box.style.width = `${ta.clientWidth}px`
  box.style.padding = cs.padding
  box.style.font = cs.font
  box.style.lineHeight = cs.lineHeight
  box.style.letterSpacing = cs.letterSpacing
  box.style.tabSize = cs.tabSize
  box.textContent = ta.value.slice(0, range.start)
  mark.textContent = ta.value.slice(range.start, range.end)
  box.appendChild(mark)
  document.body.appendChild(box)
  const out: EditorBox = { top: mark.offsetTop, left: mark.offsetLeft, width: mark.offsetWidth, height: mark.offsetHeight }
  box.remove()
  return out
}

/** 편집 화면의 현재 결과 표시(내용 기준 위치). 없으면 null */
const editMark = ref<EditorBox | null>(null)
/** 편집 칸의 스크롤 위치와 테두리 안쪽 시작점(표시가 글을 따라 움직이게) */
const editView = ref({ top: 0, left: 0, x: 0, y: 0 })
function syncEditView(): void {
  const ta = editorEl.value
  if (ta) editView.value = { top: ta.scrollTop, left: ta.scrollLeft, x: ta.offsetLeft + ta.clientLeft, y: ta.offsetTop + ta.clientTop }
}
const editMarkStyle = computed(() => {
  const m = editMark.value
  const v = editView.value
  return m ? { top: `${v.y + m.top - v.top}px`, left: `${v.x + m.left - v.left}px`, width: `${m.width}px`, height: `${m.height}px` } : {}
})

/** 편집 화면의 현재 결과 표시를 다시 잰다(글이 바뀌면 자리가 달라진다) */
function markEditor(): void {
  const ta = editorEl.value
  const hit = editHits[findCur.value]
  if (!findOpen.value || !editing.value || !ta || !hit) {
    editMark.value = null
    return
  }
  try {
    editMark.value = measureEditor(ta, hit)
    syncEditView()
  } catch (e: unknown) {
    console.error(e)
    editMark.value = null
  }
}

/** 현재 결과를 화면에 보이게 한다: 접힌 카드는 펼치고, 그 자리로 스크롤한다 */
async function reveal(): Promise<void> {
  const i = findCur.value
  if (i < 0) return
  try {
    if (editing.value) {
      const ta = editorEl.value
      const hit = editHits[i]
      if (!ta || !hit) return
      // 선택도 해 둔다(찾기 줄을 닫고 편집 칸으로 돌아가면 그 글자가 선택돼 있다)
      ta.setSelectionRange(hit.start, hit.end)
      markEditor()
      const m = editMark.value
      if (m && (m.top < ta.scrollTop || m.top + m.height > ta.scrollTop + ta.clientHeight)) {
        ta.scrollTop = Math.max(0, m.top - ta.clientHeight / 2)
      }
      syncEditView()
      // 편집 칸이 화면 밖에 있으면 그 칸까지 스크롤한다
      ta.scrollIntoView({ block: 'nearest' })
      return
    }
    const hit = readHits[i]
    if (!hit) return
    if (hit.card !== '' && !cardOpen(hit.card)) {
      forced.value = new Set([...forced.value, hit.card])
      await nextTick()
    }
    paint()
    const sc = scroller()
    if (!sc) return
    // 표·코드 블록처럼 가로로 스크롤되는 상자 안이면 그 상자도 옮긴다
    for (let p = hit.range.startContainer.parentElement; p !== null && p !== sc; p = p.parentElement) {
      if (p.scrollWidth <= p.clientWidth + 1) continue
      const pr = p.getBoundingClientRect()
      const rr = hit.range.getBoundingClientRect()
      if (rr.left < pr.left || rr.right > pr.right) p.scrollLeft += rr.left - pr.left - p.clientWidth / 2
    }
    const r = hit.range.getBoundingClientRect()
    const box = sc.getBoundingClientRect()
    if (r.top < box.top + FIND_BAR_SPACE || r.bottom > box.bottom - 16) sc.scrollTop += r.top - box.top - sc.clientHeight / 2
  } catch (e: unknown) {
    console.error(e)
  }
}

/**
 * 일치 범위를 다시 계산한다.
 * reset: 검색어가 바뀌었거나 찾기 줄을 열었다. 첫 결과로 가서 보여 준다.
 * keep: 노트 내용이 바뀌었다(체크박스, 편집, 다른 곳의 수정). 보던 번호를 지키고 스크롤하지 않는다.
 * 파일이나 업체가 바뀐 경우는 처음부터 다시 세되 스크롤은 하지 않는다.
 */
async function refreshFind(mode: 'reset' | 'keep'): Promise<void> {
  if (!findOpen.value) return
  await nextTick()
  if (!findOpen.value) return
  const doc = note.value ? `${note.value.client}\n${note.value.file}` : ''
  const fresh = mode === 'reset' || doc !== findDoc
  findDoc = doc
  let first = 0
  if (editing.value) {
    readHits = []
    editHits = findRanges(draft.value, findQuery.value)
    findTotal.value = editHits.length
    // 편집 화면에서는 커서 뒤의 첫 결과부터 본다
    first = firstIndexFrom(editHits, editorEl.value?.selectionStart ?? 0)
    // 편집 중에 글이 바뀌면 앞서 표시한 자리가 어긋나므로 지운다(다음·이전으로 다시 표시된다)
    editMark.value = null
  } else {
    editHits = []
    editMark.value = null
    readHits = collectReadHits()
    findTotal.value = readHits.length
    // 결과가 든 카드는 접혀 있어도 펼쳐 보여 준다(접힘 기억에는 저장하지 않는다)
    if (fresh) forced.value = new Set(readHits.map((h) => h.card).filter((c) => c !== ''))
  }
  const total = findTotal.value
  if (total === 0) findCur.value = -1
  else if (fresh) findCur.value = first
  else findCur.value = Math.min(Math.max(findCur.value, 0), total - 1)
  await nextTick()
  paint()
  if (mode === 'reset') await reveal()
}

function findStep(dir: 1 | -1): void {
  if (findTotal.value === 0) return
  findCur.value = stepIndex(findCur.value, findTotal.value, dir)
  void reveal()
}

function openFind(): void {
  if (findOpen.value) {
    findBar.value?.focus()
    return
  }
  findOpen.value = true
}

function closeFind(): void {
  findOpen.value = false
  clearHighlights()
  readHits = []
  editHits = []
  editMark.value = null
  forced.value = new Set()
  findTotal.value = 0
  findCur.value = -1
  if (editing.value) editorEl.value?.focus()
}

watch(findOpen, (open) => { if (open) void refreshFind('reset') })
watch(findQuery, () => { void refreshFind('reset') })
// 노트 내용·보는 파일·읽기/편집 화면이 바뀌면 다시 계산한다
watch([items, editing, draft], () => { void refreshFind('keep') }, { flush: 'post' })

/** Ctrl+F: 노트 탭이 실제로 보일 때만 찾기 줄을 연다 */
function onWindowKey(e: KeyboardEvent): void {
  if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || e.code !== 'KeyF' || e.defaultPrevented) return
  const root = rootEl.value
  // 다른 탭·설정·시작 화면·전환 화면에서는 이 화면이 숨어 있다(display: none 이면 상자가 없다)
  if (!root || root.getClientRects().length === 0 || viewState.value !== 'ready') return
  // 대화 상자나 메뉴가 떠 있으면 그쪽의 입력을 방해하지 않는다
  if (document.querySelector('.dlg, [role=menu]')) return
  // 노트 밖의 입력란·터미널·코드 편집기에 초점이 있으면 그쪽의 Ctrl+F 다
  const t = e.target
  if (t instanceof Element && !root.contains(t) && t.closest('input, textarea, select, [contenteditable], .xterm, .monaco-editor')) return
  e.preventDefault()
  openFind()
}

// ----- 연결 -----

let unsubscribe: () => void = () => undefined
let timer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  window.addEventListener('keydown', onWindowKey)
  clients.setLeaveGuard(canLeave)
  unsubscribe = window.api.onClientsChanged(() => {
    if (!editing.value) void load()
  })
  timer = setInterval(() => { now.value = Date.now() }, 60_000)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKey)
  clearHighlights()
  clients.setLeaveGuard(null)
  unsubscribe()
  if (timer) clearInterval(timer)
})
</script>

<template>
  <div ref="rootEl" class="note" @click="onDocClick" @keydown="onDocKey">
    <div v-if="viewState === 'nodir'" class="empty-state">
      <BrandArt name="clients" :size="112" />
      <p>옵시디언 업체 폴더가 설정되지 않았습니다. 설정에서 폴더를 지정해 주세요.</p>
      <button class="btn pri" type="button" @click="emit('open-settings')">설정 열기</button>
    </div>
    <div v-else-if="viewState === 'empty'" class="empty-state">
      <BrandArt name="clients" :size="112" />
      <p>업체를 추가하세요.</p>
      <button class="btn pri" type="button" @click="clients.openDialog('create')">업체 추가</button>
    </div>
    <!-- 'none'(업체 미선택)은 App 이 이 화면 대신 시작 화면(WelcomeView)을 보여 준다 -->
    <div v-else-if="viewState === 'nonotes'" class="empty-state">
      <BrandArt name="notes" :size="112" />
      <p>이 업체 폴더에 노트(.md)가 없습니다.</p>
    </div>

    <div v-else-if="viewState === 'ready'" class="doc">
      <NoteFindBar
        v-if="findOpen"
        ref="findBar"
        v-model="findQuery"
        :label="findLabel"
        :disabled="findTotal === 0"
        @next="findStep(1)"
        @prev="findStep(-1)"
        @close="closeFind"
      />
      <div class="doc-files">
        <button
          v-for="f in notes"
          :key="f"
          class="chip"
          :class="{ on: f === file }"
          type="button"
          :aria-pressed="f === file"
          :title="f"
          @click="switchFile(f)"
        >{{ fileStem(f) }}</button>
        <span class="spacer"></span>
        <template v-if="!editing">
          <button
            v-if="sectionKeys.length > 0"
            class="btn ghost"
            type="button"
            :title="anyOpen ? '모든 구역을 접습니다' : '모든 구역을 펼칩니다'"
            @click="toggleAll"
          >{{ anyOpen ? '모두 접기' : '모두 펼치기' }}</button>
          <button class="btn ghost" type="button" :disabled="!note" @click="startEdit">편집</button>
        </template>
        <template v-else>
          <button class="btn ghost" type="button" @click="cancelEdit">취소</button>
          <button class="btn pri" type="button" :disabled="saving || !dirty" title="저장 (Ctrl S)" @click="save">저장</button>
        </template>
      </div>

      <div v-if="banner" class="banner-err" role="alert">
        <span class="msg">{{ banner }}</span>
        <button v-if="conflict" class="btn" type="button" @click="reloadAfterConflict">다시 불러오기</button>
        <button class="x" type="button" aria-label="닫기" @click="banner = ''; conflict = false"><X :size="14" aria-hidden="true" /></button>
      </div>
      <p v-if="loadError" class="load-err" role="alert">{{ loadError }}</p>

      <div v-if="editing" class="editor-wrap">
        <textarea
          ref="editorEl"
          v-model="draft"
          class="editor"
          spellcheck="false"
          aria-label="노트 원문 편집"
          @keydown="onEditorKey"
          @scroll="syncEditView"
        ></textarea>
        <!-- 찾기의 현재 결과(초점이 찾기 줄에 있으면 textarea 가 선택을 칠하지 않아 따로 표시한다) -->
        <div v-if="editMark" class="find-mark" :style="editMarkStyle" aria-hidden="true"></div>
      </div>

      <template v-else-if="note && prepared && parsed">
        <!-- 제목: 문서 첫 줄의 # 제목(없으면 파일 이름). 그 아래 한 줄은 앱이 덧붙이는 정보이고 본문을 대신하지 않는다 -->
        <h1 v-if="titleHtml" class="title md-inline" data-find v-html="titleHtml"></h1>
        <h1 v-else class="title">{{ prepared.title }}</h1>
        <p class="lead">{{ lead }}</p>
        <!-- 본문: 파일에 적힌 순서 그대로. ### 구역은 카드로, 그 밖의 글은 그대로 그린다 -->
        <template v-for="x in items" :key="x.key">
          <div v-if="x.kind === 'text'" class="md blk" data-find v-html="x.html"></div>
          <NoteSectionCard
            v-else
            :section="x.section"
            :head-html="x.headHtml"
            :html="x.html"
            :open="cardOpen(x.key)"
            :body-id="x.bodyId"
            :card-key="x.key"
            @toggle="toggleCard(x.key)"
          />
        </template>
      </template>
    </div>

    <ConfirmDialog
      v-if="confirmOpen"
      title="저장하지 않은 변경이 있습니다. 버릴까요?"
      message="버리면 편집한 내용이 사라집니다."
      confirm-label="버리기"
      cancel-label="계속 편집"
      @confirm="answer(true)"
      @cancel="answer(false)"
    />
  </div>
</template>

<style scoped>
.note { min-height: 100%; display: flex; flex-direction: column; }
.empty-state {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px;
  color: var(--t2); text-align: center;
}
.doc { width: 100%; max-width: var(--docw); margin: 0 auto; flex: 1; display: flex; flex-direction: column; min-width: 0; }
.doc-files { display: flex; align-items: center; gap: 6px; margin-bottom: 18px; flex-wrap: wrap; }
.chip {
  display: inline-flex; align-items: center; height: 26px; padding: 0 10px; border-radius: var(--r);
  border: 1px solid var(--bd); color: var(--t2); font-size: var(--fss); transition: background-color 120ms ease-out;
}
.chip:hover { background: var(--hover); }
.chip:active { background: var(--press); }
.chip.on { background: var(--ti-neu); color: var(--t1); border-color: var(--bd2); font-weight: 500; }
.title { font-size: var(--h1); font-weight: 700; line-height: 1.35; margin-bottom: 6px; letter-spacing: -.01em; user-select: text; }
.lead { color: var(--t2); margin-bottom: 20px; }
.blk { margin-bottom: 16px; }
.blk:not(:first-of-type) { margin-top: 20px; }
.banner-err {
  display: flex; align-items: center; gap: 10px; margin-bottom: 14px; padding: 8px 12px; border-radius: var(--r);
  background: var(--ti-err); color: var(--err); font-size: var(--fss); line-height: 1.5;
}
.banner-err .msg { flex: 1; user-select: text; }
.banner-err .btn { height: 26px; padding: 0 10px; color: var(--t1); }
.banner-err .x { width: 22px; height: 22px; display: grid; place-items: center; border-radius: var(--rt); color: var(--err); }
.banner-err .x:hover { background: var(--press); }
.load-err { color: var(--err); margin-bottom: 14px; user-select: text; }
.editor-wrap { position: relative; flex: 1; min-height: 360px; display: flex; overflow: hidden; border-radius: var(--r); }
.find-mark {
  position: absolute; pointer-events: none; border-radius: 2px;
  background: color-mix(in srgb, var(--warn) 45%, transparent); outline: 1px solid var(--warn);
}
.editor {
  flex: 1; min-height: 0; width: 100%; resize: none; padding: 14px 16px; border: 1px solid var(--bd2);
  border-radius: var(--r); background: transparent; font-family: var(--mono); font-size: 13px; line-height: 1.65;
  tab-size: 2; user-select: text;
}
</style>
