import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  FILE_ROOT_IDS, baseName, toLf,
  type FileContent, type FileEncoding, type FileEntry, type FileEol, type FileHit, type FileRootId, type FileRootInfo
} from '@shared/files'
import type { GitFileCode, GitRepoView } from '@shared/git'
import { errorText } from '@shared/errorText'
import { useClients } from '@/stores/clients'
import { useSwitch } from '@/stores/switch'
import { useGit } from '@/stores/git'

/** loading: 읽는 중 / text: 편집기 / image·binary·tooLarge: 안내 화면 / error: 읽지 못함 */
export type FileTabView = 'loading' | 'text' | 'image' | 'binary' | 'tooLarge' | 'error'

export interface FileTab {
  /** 업체 안에서 탭을 가리키는 값: "backend:src/a.js" */
  key: string
  root: FileRootId
  path: string
  name: string
  view: FileTabView
  error: string
  /** 한 번 눌러 연 미리 보기 탭(다음에 누른 파일이 이 자리를 차지한다). 고치거나 두 번 누르면 고정된다 */
  preview: boolean
  dirty: boolean
  /** 열어 둔 사이 디스크에서 바뀌었는데 저장 안 한 수정이 있어 다시 읽지 않은 상태 */
  disk: '' | 'changed' | 'deleted'
  mtimeMs: number | null
  size: number
  eol: FileEol
  mixedEol: boolean
  encoding: FileEncoding
  /** 이미지 미리 보기 */
  dataUrl: string
  saving: boolean
}

interface ClientFiles {
  roots: FileRootInfo[] | null
  rootsError: string
  /** 폴더별 바로 아래 항목. 키는 "backend:src/routes"(루트는 "backend:") */
  children: Record<string, FileEntry[]>
  dirErrors: Record<string, string>
  expanded: Record<string, boolean>
  tabs: FileTab[]
  active: string
  /** 전환이 끝난 뒤 아직 디스크와 다시 맞추지 않았으면 true */
  stale: boolean
}

/** 편집 중인 본문을 쥐고 있는 쪽(Monaco 모델). 편집기 화면이 등록한다 */
export interface BufferHost {
  /** 지금 본문(LF)과 그 시점의 판 번호. 모델이 없으면 null */
  snapshot(id: string): { text: string; version: number } | null
  /** 디스크에서 다시 읽은 본문으로 바꾼다(수정 표시도 지운다) */
  reset(id: string, text: string): void
  /** 그 판까지 저장됐음을 알린다 */
  saved(id: string, version: number): void
  drop(id: string): void
}

export interface FileConflict { client: string; key: string; reason: 'changed' | 'deleted' }
export interface FileNotice { ok: boolean; text: string }

export const tabKey = (root: FileRootId, path: string): string => `${root}:${path}`
/** 업체까지 넣은 값(편집기 모델과 디스크 본문을 가리킨다) */
export const bufferId = (client: string, key: string): string => `${client}\n${key}`

const NOTICE_HIDE_MS = 5000
const SEARCH_WAIT_MS = 120

function emptyClient(): ClientFiles {
  return { roots: null, rootsError: '', children: {}, dirErrors: {}, expanded: {}, tabs: [], active: '', stale: false }
}

/** 경로를 비교할 수 있게 다듬는다(슬래시 방향, 대소문자, 끝의 구분자) */
function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

export const useFiles = defineStore('files', () => {
  const clients = useClients()
  const sw = useSwitch()
  const git = useGit()

  const byClient = ref<Record<string, ClientFiles>>({})
  const conflict = ref<FileConflict | null>(null)
  const notice = ref<FileNotice | null>(null)
  const query = ref('')
  const hits = ref<FileHit[]>([])
  const searching = ref(false)
  const loadingRoots = ref(false)

  // 본문은 크기가 커서 반응형 상태에 담지 않는다
  const diskText = new Map<string, string>()
  let host: BufferHost | null = null
  let noticeTimer: ReturnType<typeof setTimeout> | null = null
  let searchTimer: ReturnType<typeof setTimeout> | null = null
  let searchSeq = 0

  function stateOf(client: string): ClientFiles {
    if (!byClient.value[client]) byClient.value[client] = emptyClient()
    return byClient.value[client]
  }

  const cur = computed<ClientFiles | null>(() => (clients.selected === '' ? null : byClient.value[clients.selected] ?? null))
  const roots = computed<FileRootInfo[]>(() => cur.value?.roots ?? [])
  /** 트리에 펼쳐 볼 수 있는 루트 */
  const usableRoots = computed(() => roots.value.filter((r) => r.state === 'ok'))
  const tabs = computed<FileTab[]>(() => cur.value?.tabs ?? [])
  const activeTab = computed<FileTab | null>(() => tabs.value.find((t) => t.key === cur.value?.active) ?? null)
  /** 모든 업체의 저장 안 한 파일 수(전환 확인 창의 경고) */
  const dirtyTotal = computed(() => Object.values(byClient.value).reduce((n, c) => n + c.tabs.filter((t) => t.dirty).length, 0))
  const dirtyHere = computed(() => tabs.value.filter((t) => t.dirty).length)
  /** 저장을 막는 이유. 저장할 수 있으면 '' */
  const saveBlocked = computed(() => (
    sw.busy ? '업체 전환이 진행 중이라 저장할 수 없습니다. 전환이 끝난 뒤에 저장해 주세요.'
      : sw.todoRunning ? '할 일 실행 중이라 저장할 수 없습니다. 끝나거나 중단한 뒤에 저장해 주세요.' : ''
  ))

  function setNotice(next: FileNotice | null): void {
    if (noticeTimer !== null) clearTimeout(noticeTimer)
    noticeTimer = null
    notice.value = next
    if (next) noticeTimer = setTimeout(() => { noticeTimer = null; notice.value = null }, next.ok ? NOTICE_HIDE_MS : NOTICE_HIDE_MS * 2)
  }

  function findTab(client: string, key: string): FileTab | null {
    return byClient.value[client]?.tabs.find((t) => t.key === key) ?? null
  }

  // ── 트리 ──
  async function loadDir(client: string, root: FileRootId, dir: string): Promise<void> {
    const st = stateOf(client)
    const key = tabKey(root, dir)
    try {
      st.children[key] = await window.api.fileList(client, root, dir)
      delete st.dirErrors[key]
    } catch (e: unknown) {
      console.error(e)
      delete st.children[key]
      st.dirErrors[key] = errorText(e)
    }
  }

  /** 루트 목록을 읽고, 펼쳐 둔 폴더를 모두 다시 읽는다(처음에는 루트만 펼친다) */
  async function loadTree(client: string): Promise<void> {
    if (client === '') return
    const st = stateOf(client)
    const first = st.roots === null
    loadingRoots.value = true
    try {
      const next = await window.api.fileRoots(client)
      st.roots = next
      st.rootsError = ''
      if (first) for (const r of next) if (r.state === 'ok') st.expanded[tabKey(r.id, '')] = true
      const open = Object.keys(st.expanded).filter((k) => st.expanded[k])
      await Promise.all(open.map((k) => {
        const at = k.indexOf(':')
        const root = k.slice(0, at) as FileRootId
        // 없어진 루트 아래의 폴더는 접는다
        if (!next.some((r) => r.id === root && r.state === 'ok')) {
          delete st.expanded[k]
          delete st.children[k]
          return Promise.resolve()
        }
        return loadDir(client, root, k.slice(at + 1))
      }))
      // 브랜치가 바뀌어 사라진 폴더는 접어 둔다
      for (const k of Object.keys(st.dirErrors)) if (!k.endsWith(':')) { delete st.expanded[k]; delete st.dirErrors[k] }
    } catch (e: unknown) {
      console.error(e)
      st.rootsError = errorText(e)
    } finally {
      loadingRoots.value = false
    }
  }

  function isExpanded(root: FileRootId, dir: string): boolean {
    return cur.value?.expanded[tabKey(root, dir)] === true
  }

  async function toggleDir(root: FileRootId, dir: string, open?: boolean): Promise<void> {
    const client = clients.selected
    if (client === '') return
    const st = stateOf(client)
    const key = tabKey(root, dir)
    const next = open ?? !st.expanded[key]
    if (!next) {
      delete st.expanded[key]
      return
    }
    st.expanded[key] = true
    await loadDir(client, root, dir)
  }

  // ── 탭 ──
  function applyContent(client: string, tab: FileTab, content: FileContent): void {
    tab.error = ''
    tab.disk = ''
    tab.mtimeMs = content.mtimeMs
    tab.size = content.size
    tab.dataUrl = content.kind === 'image' ? content.dataUrl : ''
    const id = bufferId(client, tab.key)
    if (content.kind === 'text') {
      tab.eol = content.eol
      tab.mixedEol = content.mixedEol
      tab.encoding = content.encoding
      const text = toLf(content.text)
      diskText.set(id, text)
      host?.reset(id, text)
      tab.dirty = false
    } else {
      diskText.delete(id)
      host?.drop(id)
      tab.dirty = false
    }
    tab.view = content.kind
  }

  /** 디스크에서 읽어 탭에 담는다. 저장 안 한 수정은 버려진다 */
  async function loadTab(client: string, key: string): Promise<void> {
    const tab = findTab(client, key)
    if (!tab) return
    try {
      const content = await window.api.fileRead(client, tab.root, tab.path)
      const still = findTab(client, key)
      if (still) applyContent(client, still, content)
    } catch (e: unknown) {
      console.error(e)
      const still = findTab(client, key)
      if (!still) return
      still.view = 'error'
      still.error = errorText(e)
      still.dirty = false
      still.disk = ''
      diskText.delete(bufferId(client, key))
      host?.drop(bufferId(client, key))
    }
  }

  function dropTab(client: string, key: string): void {
    const st = byClient.value[client]
    if (!st) return
    const idx = st.tabs.findIndex((t) => t.key === key)
    if (idx < 0) return
    st.tabs.splice(idx, 1)
    if (st.active === key) st.active = st.tabs[Math.min(idx, st.tabs.length - 1)]?.key ?? ''
    diskText.delete(bufferId(client, key))
    host?.drop(bufferId(client, key))
  }

  /** 파일을 탭으로 연다. pin 이 아니면 미리 보기 탭으로 열어, 이미 있는 미리 보기 탭의 자리를 차지한다 */
  async function open(root: FileRootId, path: string, pin = false): Promise<void> {
    const client = clients.selected
    if (client === '') return
    const st = stateOf(client)
    const key = tabKey(root, path)
    const existing = st.tabs.find((t) => t.key === key)
    if (existing) {
      if (pin) existing.preview = false
      st.active = key
      return
    }
    const tab: FileTab = {
      key, root, path, name: baseName(path), view: 'loading', error: '', preview: !pin, dirty: false, disk: '',
      mtimeMs: null, size: 0, eol: 'lf', mixedEol: false, encoding: 'utf8', dataUrl: '', saving: false
    }
    const old = st.tabs.findIndex((t) => t.preview && !t.dirty)
    if (old >= 0) {
      const gone = st.tabs[old].key
      st.tabs.splice(old, 1, tab)
      diskText.delete(bufferId(client, gone))
      host?.drop(bufferId(client, gone))
    } else st.tabs.push(tab)
    st.active = key
    await loadTab(client, key)
  }

  function activate(key: string): void {
    const st = cur.value
    if (st && st.tabs.some((t) => t.key === key)) st.active = key
  }

  function pin(key: string): void {
    const tab = findTab(clients.selected, key)
    if (tab) tab.preview = false
  }

  /** 탭을 닫는다(저장 안 한 수정이 있는지는 부르는 쪽이 확인한다) */
  function close(key: string): void {
    dropTab(clients.selected, key)
  }

  /** 편집기가 알려 주는 수정 여부 */
  function setDirty(id: string, dirty: boolean): void {
    const at = id.indexOf('\n')
    const tab = findTab(id.slice(0, at), id.slice(at + 1))
    if (!tab || tab.dirty === dirty) return
    tab.dirty = dirty
    if (dirty) tab.preview = false
  }

  function textOf(id: string): string | null {
    return diskText.get(id) ?? null
  }

  function bindHost(next: BufferHost | null): void {
    host = next
  }

  // ── 저장 ──
  /** 탭을 저장한다. 디스크에서 바뀌었으면 저장하지 않고 conflict 에 남긴다(force 면 덮어쓴다). 성공하면 true */
  async function save(key: string, force = false): Promise<boolean> {
    const client = clients.selected
    const tab = findTab(client, key)
    if (!tab || tab.view !== 'text' || tab.saving) return false
    if (tab.encoding === 'euckr') {
      setNotice({ ok: false, text: 'EUC-KR 파일은 읽기 전용입니다. 외부 편집기에서 고쳐 주세요.' })
      return false
    }
    if (!tab.dirty && !force) return true
    // 전환 중에는 저장하지 않는다(편집기 위의 띠가 이유를 알려 준다)
    if (saveBlocked.value !== '') return false
    const id = bufferId(client, key)
    const snap = host?.snapshot(id) ?? null
    if (snap === null) return false
    tab.saving = true
    try {
      const r = await window.api.fileSave(client, tab.root, tab.path, {
        text: snap.text, eol: tab.eol, bom: tab.encoding === 'utf8bom', expectedMtimeMs: tab.mtimeMs, force
      })
      const still = findTab(client, key)
      if (!r.ok) {
        if (still) still.disk = r.reason
        conflict.value = { client, key, reason: r.reason }
        return false
      }
      diskText.set(id, snap.text)
      if (still) {
        still.mtimeMs = r.mtimeMs
        still.size = r.size
        still.disk = ''
        still.mixedEol = false
        still.preview = false
      }
      host?.saved(id, snap.version)
      setNotice(null)
      // 트리의 git 상태 글자를 맞춘다
      if (client === clients.selected) void git.refresh({ withLog: false, quiet: true })
      return true
    } catch (e: unknown) {
      console.error(e)
      setNotice({ ok: false, text: `저장하지 못했습니다. ${errorText(e)}` })
      return false
    } finally {
      const still = findTab(client, key)
      if (still) still.saving = false
    }
  }

  /** 디스크에서 바뀐 파일을 덮어쓸지 묻는 창의 답 */
  async function resolveConflict(overwrite: boolean): Promise<void> {
    const c = conflict.value
    conflict.value = null
    if (c && overwrite && c.client === clients.selected) await save(c.key, true)
  }

  /** 디스크의 내용으로 되돌린다(저장 안 한 수정은 버린다) */
  function reload(key: string): Promise<void> {
    return loadTab(clients.selected, key)
  }

  /**
   * 열어 둔 파일이 디스크에서 바뀌었는지 본다. 수정하지 않은 탭은 조용히 다시 읽고,
   * 저장 안 한 수정이 있는 탭은 덮어쓰지 않고 "디스크에서 변경됨"으로 표시한다.
   */
  async function checkDisk(client: string): Promise<void> {
    const st = byClient.value[client]
    if (!st || st.tabs.length === 0) return
    for (const root of FILE_ROOT_IDS) {
      const mine = st.tabs.filter((t) => t.root === root && t.view !== 'loading' && !t.saving)
      if (mine.length === 0) continue
      try {
        const stats = await window.api.fileStat(client, root, mine.map((t) => t.path))
        await Promise.all(mine.map((snapshot, i) => {
          const tab = findTab(client, snapshot.key)
          const stat = stats[i]
          if (!tab || tab.saving) return Promise.resolve()
          if (tab.view === 'error') return stat ? loadTab(client, tab.key) : Promise.resolve()
          if (stat === null) {
            if (!tab.dirty) return loadTab(client, tab.key)
            tab.disk = 'deleted'
          } else if (stat.mtimeMs !== tab.mtimeMs) {
            if (!tab.dirty) return loadTab(client, tab.key)
            tab.disk = 'changed'
          } else if (tab.disk !== '') tab.disk = ''
          return Promise.resolve()
        }))
      } catch (e: unknown) {
        // 루트 폴더가 사라진 경우 등: 탭은 그대로 두고 다음 확인 때 다시 본다
        console.error(e)
      }
    }
  }

  /** 트리와 열린 파일을 디스크와 다시 맞춘다 */
  async function sync(client: string): Promise<void> {
    if (client === '') return
    stateOf(client).stale = false
    await Promise.all([loadTree(client), checkDisk(client)])
  }

  /** 전환이 끝났을 때: 브랜치가 바뀌었으므로 모든 업체의 상태를 낡은 것으로 표시하고, 보고 있는 업체는 바로 맞춘다 */
  function afterSwitch(): void {
    for (const st of Object.values(byClient.value)) st.stale = true
    if (clients.selected !== '') void sync(clients.selected)
  }

  /** 파일 탭이 보이거나 업체가 바뀔 때. 처음이거나 낡았으면 트리까지, 아니면 열린 파일만 확인한다 */
  async function enter(client: string, full: boolean): Promise<void> {
    if (client === '') return
    const st = stateOf(client)
    if (full || st.roots === null || st.stale) await sync(client)
    else await checkDisk(client)
  }

  // ── 빠른 열기 ──
  function setQuery(text: string): void {
    query.value = text
    if (searchTimer !== null) clearTimeout(searchTimer)
    searchTimer = null
    const mine = ++searchSeq
    if (text.trim() === '') {
      hits.value = []
      searching.value = false
      return
    }
    searching.value = true
    searchTimer = setTimeout(() => {
      searchTimer = null
      const client = clients.selected
      window.api.fileSearch(client, text).then((next) => {
        if (mine !== searchSeq) return
        hits.value = next
        searching.value = false
      }).catch((e: unknown) => {
        if (mine !== searchSeq) return
        console.error(e)
        hits.value = []
        searching.value = false
        setNotice({ ok: false, text: errorText(e) })
      })
    }, SEARCH_WAIT_MS)
  }

  // ── git 상태 글자 ──
  function marksOf(view: GitRepoView | null, rootPath: string): Map<string, GitFileCode> {
    const out = new Map<string, GitFileCode>()
    if (!view?.ok) return out
    const repoRoot = normPath(view.repo.root)
    const mine = normPath(rootPath)
    // 루트가 저장소의 하위 폴더면 그 아래 파일만 본다
    let prefix: string
    if (mine === repoRoot) prefix = ''
    else if (mine.startsWith(`${repoRoot}/`)) prefix = `${mine.slice(repoRoot.length + 1)}/`
    else return out
    for (const f of [...view.repo.staged, ...view.repo.unstaged]) {
      const path = f.path.replace(/\/$/, '')
      if (prefix === '') out.set(path, f.code)
      else if (path.toLowerCase().startsWith(prefix)) out.set(path.slice(prefix.length), f.code)
    }
    return out
  }
  /** 트리에 표시할 git 상태: "backend:src/a.js" → 상태 글자, 바뀐 파일이 들어 있는 폴더 */
  const gitMarks = computed(() => {
    const files = new Map<string, GitFileCode>()
    const dirs = new Set<string>()
    for (const r of usableRoots.value) {
      for (const [path, code] of marksOf(git.views[r.id], r.path)) {
        files.set(tabKey(r.id, path), code)
        for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) dirs.add(tabKey(r.id, path.slice(0, at)))
      }
    }
    return { files, dirs }
  })

  return {
    byClient, conflict, notice, query, hits, searching, loadingRoots,
    cur, roots, usableRoots, tabs, activeTab, dirtyTotal, dirtyHere, saveBlocked, gitMarks,
    loadTree, isExpanded, toggleDir, open, activate, pin, close, setDirty, textOf, bindHost, save, resolveConflict, reload,
    checkDisk, sync, afterSwitch, enter, setQuery,
    clearNotice: (): void => setNotice(null)
  }
})
