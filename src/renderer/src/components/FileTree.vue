<script setup lang="ts">
import { computed, nextTick, ref, type Component } from 'vue'
import { ContextMenuContent, ContextMenuItem, ContextMenuPortal, ContextMenuRoot, ContextMenuSeparator, ContextMenuTrigger } from 'reka-ui'
import {
  Braces, ChevronDown, ChevronRight, Database, File, FileCode, FileImage, FileKey, FileTerminal, FileText, Folder, FolderOpen, FolderX
} from 'lucide-vue-next'
import { serviceLabel } from '@shared/server'
import { FILE_CODE_LABELS, FILE_CODE_LETTERS, type GitFileCode } from '@shared/git'
import { absolutePath, dirName, imageMime, isEnvName, languageOf, type FileRootInfo } from '@shared/files'
import { errorText } from '@shared/errorText'
import { useClients } from '@/stores/clients'
import { useSettings } from '@/stores/settings'
import { useTerminals } from '@/stores/terminals'
import { tabKey, useFiles } from '@/stores/files'

/** 파일 트리: 백엔드·프론트엔드 두 루트를 한 트리에 나란히 보여 준다. 폴더는 펼칠 때 그 폴더만 읽는다. */
const emit = defineEmits<{ opened: []; 'edit-profile': [] }>()

const clients = useClients()
const settings = useSettings()
const terminals = useTerminals()
const files = useFiles()

type RowKind = 'root' | 'dir' | 'file' | 'note'
interface Row {
  id: string
  kind: RowKind
  root: FileRootInfo
  /** 루트 기준 상대 경로(루트 자신은 '') */
  path: string
  name: string
  depth: number
  open: boolean
  heavy: boolean
  /** 안내 줄의 문구, 루트 줄의 폴더 경로 */
  note: string
  bad: boolean
}

const listEl = ref<HTMLElement | null>(null)
const focusId = ref('')
const menuRow = ref<Row | null>(null)
const menuError = ref('')

function rootLabel(r: FileRootInfo): string {
  return r.services.map(serviceLabel).join(' · ')
}

const rows = computed<Row[]>(() => {
  const st = files.cur
  const out: Row[] = []
  if (!st) return out
  const walk = (root: FileRootInfo, dir: string, depth: number): void => {
    const key = tabKey(root.id, dir)
    const note = (text: string, bad = false): void => {
      out.push({ id: `${key}#note`, kind: 'note', root, path: dir, name: '', depth, open: false, heavy: false, note: text, bad })
    }
    if (st.dirErrors[key]) return note(st.dirErrors[key], true)
    const list = st.children[key]
    if (!list) return note('읽는 중…')
    if (list.length === 0) return note('(비어 있음)')
    for (const e of list) {
      const id = tabKey(root.id, e.path)
      const open = e.dir && st.expanded[id] === true
      out.push({ id, kind: e.dir ? 'dir' : 'file', root, path: e.path, name: e.name, depth, open, heavy: e.heavy, note: '', bad: false })
      if (open) walk(root, e.path, depth + 1)
    }
  }
  for (const root of st.roots ?? []) {
    if (root.state === 'same') continue
    const id = tabKey(root.id, '')
    const ok = root.state === 'ok'
    const open = ok && st.expanded[id] === true
    const why = root.state === 'unregistered' ? '폴더가 등록되지 않았습니다' : root.state === 'noFolder' ? `폴더를 찾지 못했습니다: ${root.path}` : root.path
    out.push({ id, kind: 'root', root, path: '', name: rootLabel(root), depth: 0, open, heavy: false, note: why, bad: !ok })
    if (open) walk(root, '', 1)
  }
  return out
})

const focusable = computed(() => rows.value.filter((r) => r.kind !== 'note'))
/** 탭으로 들어왔을 때 포커스를 받을 줄 */
const tabStop = computed(() => (focusable.value.some((r) => r.id === focusId.value) ? focusId.value : focusable.value[0]?.id ?? ''))

const ICON_BY_LANG: Record<string, Component> = {
  javascript: FileCode, typescript: FileCode, html: FileCode, css: FileCode, scss: FileCode, less: FileCode, java: FileCode, python: FileCode, xml: FileCode,
  json: Braces, yaml: Braces, ini: Braces, sql: Database, markdown: FileText, shell: FileTerminal, bat: FileTerminal, powershell: FileTerminal,
  dockerfile: FileTerminal, dotenv: FileKey
}
function iconOf(row: Row): Component {
  if (row.kind === 'root') return row.bad ? FolderX : row.open ? FolderOpen : Folder
  if (row.kind === 'dir') return row.open ? FolderOpen : Folder
  if (isEnvName(row.name)) return FileKey
  if (imageMime(row.name) !== '') return FileImage
  if (/\.(txt|log)$/i.test(row.name)) return FileText
  return ICON_BY_LANG[languageOf(row.name)] ?? File
}

function mark(row: Row): GitFileCode | null {
  return row.kind === 'file' || row.kind === 'dir' ? files.gitMarks.files.get(row.id) ?? null : null
}
/** 색을 정하는 이름(? 는 클래스 이름으로 쓸 수 없다) */
function tone(code: GitFileCode | null): string {
  return code === null ? '' : `g-${code === '?' ? 'q' : code.toLowerCase()}`
}
function hasChanges(row: Row): boolean {
  return row.kind === 'dir' && files.gitMarks.dirs.has(row.id)
}

function rowTitle(row: Row): string {
  if (row.kind === 'root') return row.note
  const code = mark(row)
  const base = absolutePath(row.root.path, row.path)
  return code ? `${base}\n${FILE_CODE_LABELS[code]}` : row.heavy ? `${base}\n무거운 폴더라 검색에서 빠집니다` : base
}

function activate(row: Row, pin: boolean): void {
  focusId.value = row.id
  if (row.kind === 'file') {
    void files.open(row.root.id, row.path, pin)
    if (pin) emit('opened')
  } else if (row.kind === 'root' && row.bad) {
    emit('edit-profile')
  } else if (row.kind === 'root' || row.kind === 'dir') {
    void files.toggleDir(row.root.id, row.path)
  }
}

function focusRow(id: string): void {
  focusId.value = id
  void nextTick(() => {
    const el = listEl.value?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)
    el?.focus()
    el?.scrollIntoView({ block: 'nearest' })
  })
}

function onKey(e: KeyboardEvent, row: Row): void {
  if (e.ctrlKey || e.altKey || e.metaKey) return
  const list = focusable.value
  const idx = list.findIndex((r) => r.id === row.id)
  const canOpen = (row.kind === 'dir' || row.kind === 'root') && !row.bad
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const next = list[idx + (e.key === 'ArrowDown' ? 1 : -1)]
    if (next) focusRow(next.id)
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    if (canOpen && !row.open) void files.toggleDir(row.root.id, row.path, true)
    else if (canOpen && list[idx + 1] && list[idx + 1].depth > row.depth) focusRow(list[idx + 1].id)
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    if (canOpen && row.open) void files.toggleDir(row.root.id, row.path, false)
    else if (row.kind !== 'root') focusRow(tabKey(row.root.id, dirName(row.path)))
  } else if (e.key === 'Enter') {
    e.preventDefault()
    activate(row, true)
  } else if (e.key === ' ') {
    e.preventDefault()
    activate(row, false)
  } else if (e.key === 'Home' || e.key === 'End') {
    e.preventDefault()
    const next = e.key === 'Home' ? list[0] : list[list.length - 1]
    if (next) focusRow(next.id)
  }
}

// ── 우클릭 메뉴(트리 전체에 메뉴 하나를 두고, 누른 줄만 기억한다) ──
function onMenu(row: Row): void {
  menuRow.value = row.kind === 'note' || (row.kind === 'root' && row.bad) ? null : row
  if (menuRow.value) focusId.value = row.id
}
/** 터미널을 열 폴더: 폴더는 자신, 파일은 들어 있는 폴더 */
const menuDir = computed(() => {
  const row = menuRow.value
  return row === null ? '' : row.kind === 'file' ? dirName(row.path) : row.path
})

async function reveal(row: Row): Promise<void> {
  try {
    await window.api.fileReveal(clients.selected, row.root.id, row.path)
  } catch (e: unknown) {
    console.error(e)
    menuError.value = errorText(e)
  }
}
async function copy(text: string): Promise<void> {
  try {
    await window.api.writeClipboard(text)
  } catch (e: unknown) {
    console.error(e)
    menuError.value = errorText(e)
  }
}
function openTerminal(row: Row): void {
  const shell = settings.data?.terminal.defaultShell === 'cmd' ? 'cmd' : 'powershell'
  void terminals.openAt(clients.selected, shell, row.root.id, menuDir.value)
}

defineExpose({ focus: (): void => focusRow(tabStop.value) })
</script>

<template>
  <ContextMenuRoot>
    <ContextMenuTrigger as-child>
      <div ref="listEl" class="ft" role="tree" aria-label="파일" @contextmenu.capture="menuRow = null; menuError = ''">
        <p v-if="menuError" class="ft-err" role="alert">{{ menuError }}</p>
        <div
          v-for="row in rows"
          :key="row.id"
          class="ft-row"
          :class="[row.kind, tone(mark(row)), { on: row.kind === 'file' && files.cur?.active === row.id, heavy: row.heavy, bad: row.bad }]"
          :style="{ paddingLeft: `${8 + row.depth * 14}px` }"
          :data-row="row.kind === 'note' ? undefined : row.id"
          :role="row.kind === 'note' ? 'presentation' : 'treeitem'"
          :aria-expanded="row.kind === 'dir' || (row.kind === 'root' && !row.bad) ? row.open : undefined"
          :aria-level="row.depth + 1"
          :aria-selected="row.kind === 'file' ? files.cur?.active === row.id : undefined"
          :tabindex="row.kind === 'note' ? undefined : row.id === tabStop ? 0 : -1"
          :title="row.kind === 'note' ? undefined : rowTitle(row)"
          @click="row.kind !== 'note' && activate(row, false)"
          @dblclick="row.kind === 'file' && activate(row, true)"
          @keydown="row.kind !== 'note' && onKey($event, row)"
          @contextmenu="onMenu(row)"
        >
          <template v-if="row.kind === 'note'">
            <span class="ft-note" :class="{ bad: row.bad }">{{ row.note }}</span>
          </template>
          <template v-else>
            <component :is="row.open ? ChevronDown : ChevronRight" v-if="row.kind !== 'file'" :size="14" class="ft-chev" :class="{ hide: row.bad }" aria-hidden="true" />
            <span v-else class="ft-chev" aria-hidden="true"></span>
            <component :is="iconOf(row)" :size="14" class="ft-ico" aria-hidden="true" />
            <span class="ft-name">{{ row.name }}</span>
            <span v-if="row.kind === 'root'" class="ft-path">{{ row.bad ? row.note : row.root.path }}</span>
            <span v-if="mark(row)" class="ft-code" :aria-label="FILE_CODE_LABELS[mark(row)!]">{{ FILE_CODE_LETTERS[mark(row)!] }}</span>
            <span v-else-if="hasChanges(row)" class="ft-dot" aria-label="바뀐 파일이 있음"></span>
          </template>
        </div>
      </div>
    </ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent class="menu" aria-label="파일 메뉴">
        <template v-if="menuRow">
          <ContextMenuItem v-if="menuRow.kind === 'file'" class="menu-item" @select="activate(menuRow, true)">열기</ContextMenuItem>
          <ContextMenuItem class="menu-item" @select="reveal(menuRow)">탐색기에서 열기</ContextMenuItem>
          <ContextMenuSeparator class="menu-sep" />
          <ContextMenuItem class="menu-item" @select="copy(absolutePath(menuRow.root.path, menuRow.path))">경로 복사</ContextMenuItem>
          <ContextMenuItem class="menu-item" @select="copy(menuRow.path === '' ? '.' : menuRow.path)">상대 경로 복사</ContextMenuItem>
          <ContextMenuSeparator class="menu-sep" />
          <ContextMenuItem class="menu-item" :title="absolutePath(menuRow.root.path, menuDir)" @select="openTerminal(menuRow)">
            {{ menuRow.kind === 'file' ? '이 파일의 폴더에서 터미널 열기' : '이 폴더에서 터미널 열기' }}
          </ContextMenuItem>
          <ContextMenuSeparator class="menu-sep" />
        </template>
        <ContextMenuItem class="menu-item" @select="files.sync(clients.selected)">새로 고침</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>

<style scoped>
.ft { flex: 1; min-height: 0; overflow: auto; padding: 4px 0 12px; }
.ft-row {
  --fc: var(--t1); display: flex; align-items: center; gap: 4px; height: 24px; padding-right: 10px; min-width: 0; cursor: pointer;
  white-space: nowrap; color: var(--fc);
}
.ft-row:hover { background: var(--hover); }
.ft-row.on { background: var(--sel); }
.ft-row:focus-visible { outline-offset: -2px; }
.ft-row.note { cursor: default; }
.ft-row.note:hover { background: transparent; }
.ft-row.root { font-weight: 600; height: 28px; }
.ft-row.heavy, .ft-row.bad { --fc: var(--t3); }
.ft-row.g-m, .ft-row.g-t { --fc: var(--git-m); }
.ft-row.g-a, .ft-row.g-q, .ft-row.g-c { --fc: var(--git-a); }
.ft-row.g-d, .ft-row.g-u { --fc: var(--git-d); }
.ft-row.g-r { --fc: var(--git-r); }
.ft-chev { flex: none; width: 14px; color: var(--t3); }
.ft-chev.hide { visibility: hidden; }
.ft-ico { flex: none; color: var(--t3); }
.ft-row.root .ft-ico, .ft-row.dir .ft-ico { color: var(--t2); }
.ft-row.heavy .ft-ico, .ft-row.bad .ft-ico { color: var(--t3); }
.ft-name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ft-path { flex: 1 1 0; min-width: 0; margin-left: 4px; overflow: hidden; text-overflow: ellipsis; font: 400 11px/1 var(--mono); color: var(--t3); }
.ft-row.bad .ft-path { font-family: var(--ui); font-size: var(--fss); }
.ft-code { flex: none; margin-left: auto; width: 14px; text-align: center; font: 600 12px/1 var(--mono); color: var(--fc); }
.ft-dot { flex: none; margin-left: auto; width: 6px; height: 6px; margin-right: 4px; border-radius: 50%; background: var(--git-m); opacity: .8; }
.ft-note { padding-left: 22px; font-size: var(--fss); color: var(--t3); overflow: hidden; text-overflow: ellipsis; }
.ft-note.bad { color: var(--err); white-space: normal; }
.ft-err { margin: 4px 10px; padding: 6px 8px; border-radius: var(--r); background: var(--ti-err); color: var(--err); font-size: var(--fss); user-select: text; }
</style>
