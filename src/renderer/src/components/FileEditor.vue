<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FileWarning, LoaderCircle, TriangleAlert, X } from 'lucide-vue-next'
import type * as Monaco from 'monaco-editor/editor/editor.api.js'
import { serviceLabel } from '@shared/server'
import { FILE_MAX_BYTES, absolutePath, formatBytes, languageOf } from '@shared/files'
import { errorText } from '@shared/errorText'
import { useClients } from '@/stores/clients'
import { useSettings } from '@/stores/settings'
import { bufferId, useFiles, type BufferHost, type FileTab } from '@/stores/files'

/** 파일 탭의 오른쪽: 열린 파일 탭 줄, Monaco 편집기, 상태 줄. 글이 아닌 파일은 안내 화면을 보여 준다. */
const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ close: [key: string] }>()

type Setup = typeof import('@/monaco/setup')
interface Buffer { model: Monaco.editor.ITextModel; savedVersion: number; viewState: Monaco.editor.ICodeEditorViewState | null; sub: Monaco.IDisposable }

const clients = useClients()
const settings = useSettings()
const files = useFiles()

const holder = ref<HTMLElement | null>(null)
const stripEl = ref<HTMLElement | null>(null)
/** idle: 아직 안 불러옴 / loading / ready / error */
const monacoState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const monacoError = ref('')
const cursor = ref({ line: 1, column: 1 })

// Monaco 객체는 반응형으로 감싸지 않는다(내부 상태가 깨진다)
let setup: Setup | null = null
let loading: Promise<Setup> | null = null
let editor: Monaco.editor.IStandaloneCodeEditor | null = null
const buffers = new Map<string, Buffer>()
/** 편집기에 지금 붙어 있는 본문 */
let shownId = ''
/** 디스크 내용으로 바꾸는 동안에는 수정으로 치지 않는다 */
let resetting = false
/** 파일을 다 읽으면 편집기로 포커스를 옮기기로 한 기한(ms). 0 이면 옮기지 않는다 */
let focusUntil = 0
const FOCUS_WAIT_MS = 3000

const tab = computed<FileTab | null>(() => files.activeTab)
const activeId = computed(() => (tab.value ? bufferId(clients.selected, tab.value.key) : ''))
const showEditor = computed(() => tab.value?.view === 'text')
const rootPath = computed(() => files.roots.find((r) => r.id === tab.value?.root)?.path ?? '')
const fullPath = computed(() => (tab.value ? absolutePath(rootPath.value, tab.value.path) : ''))
const LANGUAGE_LABELS: Record<string, string> = {
  javascript: 'JavaScript', typescript: 'TypeScript', json: 'JSON', html: 'HTML', css: 'CSS', scss: 'SCSS', less: 'Less', sql: 'SQL',
  markdown: 'Markdown', yaml: 'YAML', ini: 'INI', shell: 'Shell', xml: 'XML', java: 'Java', python: 'Python', bat: 'Batch',
  powershell: 'PowerShell', dockerfile: 'Dockerfile', dotenv: '.env', plaintext: '일반 텍스트'
}
const languageLabel = computed(() => {
  const t = tab.value
  if (!t) return ''
  const id = languageOf(t.name)
  return t.name.toLowerCase().endsWith('.vue') ? 'Vue (HTML)' : LANGUAGE_LABELS[id] ?? id
})
const encodingLabel = computed(() => (tab.value?.encoding === 'utf8bom' ? 'UTF-8 BOM' : tab.value?.encoding === 'euckr' ? 'EUC-KR' : 'UTF-8'))

function tabTitle(t: FileTab): string {
  const root = files.roots.find((r) => r.id === t.root)
  const where = absolutePath(root?.path ?? '', t.path)
  const marks = [t.dirty ? '저장 안 함' : '', t.disk === 'changed' ? '디스크에서 변경됨' : t.disk === 'deleted' ? '디스크에서 사라짐' : ''].filter((x) => x !== '')
  return marks.length > 0 ? `${where}\n${marks.join(' · ')}` : where
}

// ── Monaco ──
function dropBuffer(id: string): void {
  const buf = buffers.get(id)
  if (!buf) return
  buffers.delete(id)
  if (shownId === id) {
    shownId = ''
    editor?.setModel(null)
  }
  buf.sub.dispose()
  buf.model.dispose()
}

const host: BufferHost = {
  snapshot(id) {
    const buf = buffers.get(id)
    if (!buf || !setup) return null
    return { text: buf.model.getValue(setup.monaco.editor.EndOfLinePreference.LF), version: buf.model.getAlternativeVersionId() }
  },
  reset(id, text) {
    const buf = buffers.get(id)
    if (!buf) return
    resetting = true
    try {
      // 커서와 스크롤 위치는 남기고 내용만 바꾼다
      const view = shownId === id ? editor?.saveViewState() ?? null : buf.viewState
      buf.model.setValue(text)
      buf.savedVersion = buf.model.getAlternativeVersionId()
      if (shownId === id && view) editor?.restoreViewState(view)
      else buf.viewState = view
    } finally {
      resetting = false
    }
    files.setDirty(id, false)
  },
  saved(id, version) {
    const buf = buffers.get(id)
    if (!buf) return
    buf.savedVersion = version
    files.setDirty(id, buf.model.getAlternativeVersionId() !== version)
  },
  drop: dropBuffer
}

function loadMonaco(): Promise<Setup> {
  if (loading) return loading
  monacoState.value = 'loading'
  loading = import('@/monaco/setup').then((mod) => {
    setup = mod
    monacoState.value = 'ready'
    return mod
  }).catch((e: unknown) => {
    console.error('편집기를 불러오지 못했습니다', e)
    loading = null
    monacoState.value = 'error'
    monacoError.value = errorText(e)
    throw e
  })
  return loading
}

function createEditor(mod: Setup): Monaco.editor.IStandaloneCodeEditor | null {
  if (editor) return editor
  if (!holder.value) return null
  mod.applyTheme(settings.resolvedTheme)
  editor = mod.monaco.editor.create(holder.value, {
    model: null,
    theme: mod.themeName(settings.resolvedTheme),
    fontFamily: mod.readFont(),
    fontSize: 13,
    lineHeight: 20,
    fontLigatures: false,
    automaticLayout: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    renderWhitespace: 'selection',
    renderLineHighlight: 'line',
    tabSize: 2,
    stickyScroll: { enabled: false },
    fixedOverflowWidgets: true,
    padding: { top: 8, bottom: 8 },
    scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
    overviewRulerBorder: false,
    guides: { indentation: true },
    unicodeHighlight: { ambiguousCharacters: false, invisibleCharacters: false },
    wordBasedSuggestions: 'currentDocument',
    quickSuggestions: false
  })
  editor.onDidChangeCursorPosition((e) => { cursor.value = { line: e.position.lineNumber, column: e.position.column } })
  // 글꼴 파일이 늦게 오면 글자 폭을 다시 잰다
  void document.fonts.ready.then(() => setup?.monaco.editor.remeasureFonts()).catch((e: unknown) => console.error(e))
  return editor
}

function bufferFor(mod: Setup, id: string, t: FileTab): Buffer | null {
  const found = buffers.get(id)
  if (found) return found
  const text = files.textOf(id)
  if (text === null) return null
  const uri = mod.monaco.Uri.from({ scheme: 'kiri', authority: t.root, path: `/${t.path}`, query: clients.selected })
  const model = mod.monaco.editor.createModel(text, languageOf(t.name), uri)
  model.setEOL(mod.monaco.editor.EndOfLineSequence.LF)
  const buf: Buffer = {
    model, savedVersion: model.getAlternativeVersionId(), viewState: null,
    sub: model.onDidChangeContent(() => {
      if (!resetting) files.setDirty(id, model.getAlternativeVersionId() !== buf.savedVersion)
    })
  }
  buffers.set(id, buf)
  // 본문을 디스크 내용으로 새로 만들었으므로 수정 표시가 남아 있었다면 지운다
  if (t.dirty) files.setDirty(id, false)
  return buf
}

let showSeq = 0
/** 보고 있는 탭의 본문을 편집기에 붙인다. 편집기는 글 파일을 처음 보여 줄 때 불러온다 */
async function show(): Promise<void> {
  const mine = ++showSeq
  const t = tab.value
  const id = activeId.value
  if (!props.visible || !t || t.view !== 'text') return
  try {
    const mod = await loadMonaco()
    await nextTick()
    if (mine !== showSeq) return
    const ed = createEditor(mod)
    const buf = bufferFor(mod, id, t)
    if (!ed || !buf) return
    if (shownId !== id) {
      const prev = buffers.get(shownId)
      if (prev) prev.viewState = ed.saveViewState()
      ed.setModel(buf.model)
      shownId = id
      if (buf.viewState) ed.restoreViewState(buf.viewState)
      const pos = ed.getPosition()
      cursor.value = { line: pos?.lineNumber ?? 1, column: pos?.column ?? 1 }
    }
    ed.updateOptions({ readOnly: t.encoding === 'euckr', readOnlyMessage: { value: 'EUC-KR 파일은 읽기 전용입니다.' } })
    if (Date.now() < focusUntil) ed.focus()
    focusUntil = 0
  } catch (e: unknown) {
    console.error(e)
  }
}

/** 편집기로 포커스를 옮긴다. 파일을 아직 읽는 중이면 본문이 붙은 뒤에 옮긴다 */
function focus(): void {
  focusUntil = Date.now() + FOCUS_WAIT_MS
  void nextTick(() => {
    if (!showEditor.value || !editor || shownId !== activeId.value) return
    focusUntil = 0
    editor.focus()
  })
}

function onTabClick(t: FileTab): void {
  files.activate(t.key)
  focus()
}
function onMiddle(e: MouseEvent, t: FileTab): void {
  if (e.button !== 1) return
  e.preventDefault()
  emit('close', t.key)
}
function onTabKey(e: KeyboardEvent, t: FileTab): void {
  if (e.target !== e.currentTarget) return
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    onTabClick(t)
    return
  }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  const list = files.tabs
  const idx = list.findIndex((x) => x.key === t.key)
  const next = list[(idx + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length]
  files.activate(next.key)
  void nextTick(() => stripEl.value?.querySelector<HTMLElement>(`[data-ftab="${CSS.escape(next.key)}"]`)?.focus())
}

async function reveal(): Promise<void> {
  const t = tab.value
  if (!t) return
  try {
    await window.api.fileReveal(clients.selected, t.root, t.path)
  } catch (e: unknown) {
    console.error(e)
  }
}

/** Ctrl+Enter 같은 편집기 단축키가 앱의 전역 단축키(업체 전환)까지 올라가지 않게 한다 */
function onEditorKey(e: KeyboardEvent): void {
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'Enter') e.stopPropagation()
}

watch([() => props.visible, activeId, () => tab.value?.view], () => { void show() }, { flush: 'post' })
// 보고 있는 탭이 줄에서 가려져 있으면 보이는 곳으로 옮긴다
watch(activeId, () => {
  void nextTick(() => stripEl.value?.querySelector('.etab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
})
// 앱 테마가 바뀌면 CSS 토큰이 적용된 뒤에 색을 다시 읽는다
watch(() => settings.resolvedTheme, (theme) => {
  void nextTick(() => { if (setup && editor) setup.applyTheme(theme) })
}, { flush: 'post' })

onMounted(() => {
  files.bindHost(host)
  void show()
})
onBeforeUnmount(() => {
  files.bindHost(null)
  for (const id of [...buffers.keys()]) dropBuffer(id)
  editor?.dispose()
  editor = null
})

defineExpose({ focus })
</script>

<template>
  <div class="fe">
    <div v-if="files.tabs.length > 0" ref="stripEl" class="etabs" role="tablist" aria-label="열린 파일">
      <div
        v-for="t in files.tabs"
        :key="t.key"
        class="etab"
        :class="{ on: t.key === tab?.key, preview: t.preview, dirty: t.dirty, warn: t.disk !== '' }"
        role="tab"
        :data-ftab="t.key"
        :aria-selected="t.key === tab?.key"
        :tabindex="t.key === tab?.key ? 0 : -1"
        :title="tabTitle(t)"
        @click="onTabClick(t)"
        @dblclick="files.pin(t.key)"
        @mousedown="onMiddle($event, t)"
        @keydown="onTabKey($event, t)"
      >
        <TriangleAlert v-if="t.disk !== ''" :size="12" class="ewarn" aria-label="디스크에서 변경됨" />
        <span class="ename">{{ t.name }}</span>
        <span class="eroot">{{ serviceLabel(t.root) }}</span>
        <button class="ex" type="button" tabindex="-1" :aria-label="`${t.name} 닫기`" title="닫기 (Ctrl+W)" @click.stop="emit('close', t.key)">
          <span v-if="t.dirty" class="edot" aria-label="저장 안 함"></span>
          <X :size="13" class="exi" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="files.notice" class="eband" :class="files.notice.ok ? 'ok' : 'err'" :role="files.notice.ok ? 'status' : 'alert'">
      <span>{{ files.notice.text }}</span>
      <button class="xbtn" type="button" aria-label="알림 닫기" @click="files.clearNotice()"><X :size="14" aria-hidden="true" /></button>
    </div>
    <div v-if="tab && tab.view === 'text' && files.saveBlocked !== ''" class="eband warn" role="status">
      <span>{{ files.saveBlocked }}</span>
    </div>
    <div v-if="tab && tab.disk === 'changed'" class="eband warn" role="alert">
      <span><b>디스크에서 변경됨</b> · 이 파일이 다른 곳에서 바뀌었습니다. 저장 안 한 수정이 있어 다시 읽지 않았습니다.</span>
      <button class="btn" type="button" @click="files.reload(tab.key)">디스크 내용으로 다시 읽기</button>
    </div>
    <div v-else-if="tab && tab.disk === 'deleted'" class="eband warn" role="alert">
      <span><b>디스크에서 사라짐</b> · 이 파일이 지워졌거나 지금 브랜치에 없습니다. 저장하면 다시 만듭니다.</span>
    </div>
    <div v-else-if="tab && tab.view === 'text' && tab.encoding === 'euckr'" class="eband" role="status">
      <span>EUC-KR 인코딩 파일이라 읽기 전용으로 열었습니다. 고치려면 외부 편집기를 써 주세요.</span>
    </div>

    <div class="ebody">
      <!-- 편집기 자리는 한 번 만든 뒤 계속 살려 둔다(다른 탭을 볼 때는 숨긴다) -->
      <div v-show="showEditor && monacoState === 'ready'" ref="holder" class="eholder" @keydown="onEditorKey"></div>

      <div v-if="!tab" class="eguide">
        <p>왼쪽에서 파일을 고르거나 <span class="kbd">Ctrl+P</span> 로 이름을 찾아 여세요.</p>
        <p class="dim">한 번 누르면 미리 보기, 두 번 누르면 탭으로 고정됩니다.</p>
      </div>
      <div v-else-if="tab.view === 'loading' || (showEditor && monacoState === 'loading')" class="eguide">
        <LoaderCircle :size="18" class="spin" aria-hidden="true" />
        <p class="dim">{{ tab.view === 'loading' ? '파일을 읽는 중…' : '편집기를 불러오는 중…' }}</p>
      </div>
      <div v-else-if="showEditor && monacoState === 'error'" class="eguide">
        <FileWarning :size="28" aria-hidden="true" />
        <p>편집기를 불러오지 못했습니다.</p>
        <pre class="detail">{{ monacoError }}</pre>
        <button class="btn" type="button" @click="show()">다시 시도</button>
      </div>
      <div v-else-if="tab.view === 'image'" class="eguide img">
        <img :src="tab.dataUrl" :alt="tab.name" />
        <p class="dim">{{ tab.name }} · {{ formatBytes(tab.size) }}</p>
      </div>
      <div v-else-if="tab.view === 'binary'" class="eguide">
        <FileWarning :size="28" aria-hidden="true" />
        <p>바이너리 파일이라 편집기에서 열 수 없습니다.</p>
        <p class="path mono">{{ fullPath }} · {{ formatBytes(tab.size) }}</p>
        <button class="btn" type="button" @click="reveal">탐색기에서 열기</button>
      </div>
      <div v-else-if="tab.view === 'tooLarge'" class="eguide">
        <FileWarning :size="28" aria-hidden="true" />
        <p>파일이 너무 커서 열지 않았습니다({{ formatBytes(tab.size) }}). {{ formatBytes(FILE_MAX_BYTES) }} 를 넘는 파일은 외부 편집기로 열어 주세요.</p>
        <p class="path mono">{{ fullPath }}</p>
        <button class="btn" type="button" @click="reveal">탐색기에서 열기</button>
      </div>
      <div v-else-if="tab.view === 'error'" class="eguide">
        <FileWarning :size="28" aria-hidden="true" />
        <p>파일을 열지 못했습니다.</p>
        <pre class="detail">{{ tab.error }}</pre>
        <p class="path mono">{{ fullPath }}</p>
        <button class="btn" type="button" @click="files.reload(tab.key)">다시 시도</button>
      </div>
    </div>

    <footer v-if="tab && tab.view === 'text'" class="estat">
      <span class="spath mono" :title="fullPath">{{ serviceLabel(tab.root) }} / {{ tab.path }}</span>
      <span class="spacer"></span>
      <span v-if="tab.saving">저장 중…</span>
      <span v-else-if="tab.dirty" class="sdirty">저장 안 함 (Ctrl+S)</span>
      <span>줄 {{ cursor.line }}, 열 {{ cursor.column }}</span>
      <span :title="tab.mixedEol ? 'CRLF 와 LF 가 섞여 있습니다. 저장하면 많은 쪽으로 통일됩니다.' : '줄바꿈'" :class="{ swarn: tab.mixedEol }">{{ tab.eol === 'crlf' ? 'CRLF' : 'LF' }}{{ tab.mixedEol ? ' (섞임)' : '' }}</span>
      <span title="인코딩" :class="{ swarn: tab.encoding === 'euckr' }">{{ encodingLabel }}{{ tab.encoding === 'euckr' ? ' · 읽기 전용' : '' }}</span>
      <span title="언어">{{ languageLabel }}</span>
    </footer>
  </div>
</template>

<style scoped>
.fe { display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; background: var(--app); }
.etabs {
  flex: none; display: flex; align-items: stretch; height: 34px; border-bottom: 1px solid var(--bd); background: var(--panel);
  overflow-x: auto; overflow-y: hidden; scrollbar-width: none;
}
.etabs::-webkit-scrollbar { display: none; }
.etab {
  flex: none; display: flex; align-items: center; gap: 6px; max-width: 260px; padding: 0 6px 0 12px; cursor: pointer; white-space: nowrap;
  color: var(--t2); border-right: 1px solid var(--bd); border-top: 2px solid transparent;
}
.etab:hover { color: var(--t1); background: var(--hover); }
.etab.on { color: var(--t1); background: var(--app); border-top-color: var(--ac); }
.etab:focus-visible { outline-offset: -2px; }
.etab.preview .ename { font-style: italic; }
.etab.warn .ename { color: var(--warn); }
.ename { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.eroot { flex: none; font-size: 11px; color: var(--t3); }
.ewarn { flex: none; color: var(--warn); }
.ex { flex: none; position: relative; width: 20px; height: 20px; display: grid; place-items: center; border-radius: var(--rt); color: var(--t3); }
.ex:hover { background: var(--press); color: var(--t1); }
.exi { visibility: hidden; }
.etab:hover .exi, .etab.on .exi, .etab:focus-within .exi { visibility: visible; }
.edot { position: absolute; width: 8px; height: 8px; border-radius: 50%; background: var(--t1); }
/* 수정한 탭은 점을 보여 주다가 마우스를 올리면 닫기 단추로 바꾼다 */
.etab.dirty .exi { visibility: hidden; }
.etab.dirty .ex:hover .edot { display: none; }
.etab.dirty .ex:hover .exi { visibility: visible; }

.eband {
  flex: none; display: flex; align-items: center; gap: 12px; padding: 6px 12px; font-size: var(--fss); line-height: 1.5;
  background: var(--ti-neu); color: var(--t2); border-bottom: 1px solid var(--bd); user-select: text;
}
.eband > span { flex: 1; min-width: 0; }
.eband.warn { background: var(--ti-warn); color: var(--warn); }
.eband.err { background: var(--ti-err); color: var(--err); }
.eband.ok { background: var(--ti-run); color: var(--run); }
.eband .btn { flex: none; height: 26px; padding: 0 10px; font-size: var(--fss); }
.xbtn { flex: none; width: 20px; height: 20px; display: grid; place-items: center; border-radius: var(--rt); color: inherit; }
.xbtn:hover { background: var(--press); }

.ebody { position: relative; flex: 1; min-height: 0; min-width: 0; }
.eholder { position: absolute; inset: 0; }
.eguide {
  position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px;
  text-align: center; color: var(--t2); line-height: 1.6; overflow: auto;
}
.eguide .dim, .dim { color: var(--t3); }
.eguide .kbd { margin: 0 2px; display: inline-block; }
.eguide .path { font-size: 12px; color: var(--t3); user-select: text; word-break: break-all; }
.eguide .detail {
  max-width: 640px; padding: 8px 12px; border-radius: var(--r); background: var(--ti-neu); color: var(--t2); font: 400 12px/1.6 var(--mono);
  white-space: pre-wrap; text-align: left; user-select: text; word-break: break-word;
}
.eguide.img img {
  max-width: 100%; max-height: calc(100% - 40px); object-fit: contain; border: 1px solid var(--bd); border-radius: var(--r); background: var(--panel);
  image-rendering: auto;
}
.spin { animation: fe-spin 0.9s linear infinite; }
@keyframes fe-spin { to { transform: rotate(360deg); } }

.estat {
  flex: none; display: flex; align-items: center; gap: 14px; height: 24px; padding: 0 12px; border-top: 1px solid var(--bd);
  background: var(--panel); font-size: 11.5px; color: var(--t3); white-space: nowrap;
}
.spath { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 11px; user-select: text; }
.sdirty { color: var(--t2); }
.swarn { color: var(--warn); }
</style>
