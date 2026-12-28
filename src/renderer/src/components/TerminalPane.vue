<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Terminal, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { FONT_SIZE_RANGE, freshPart, type TerminalChunk, type TerminalInfo } from '@shared/terminal'
import { RESUME_FAILED_TEXT } from '@shared/claudeTabs'
import { useSettings } from '@/stores/settings'
import { useTerminals } from '@/stores/terminals'
import { useClients } from '@/stores/clients'
import { useSwitch } from '@/stores/switch'
import { branchMismatchText } from '@/branchCheck'
import { appShortcut, clipboardKey, terminalShortcut, zoomKey, zoomedSize, type ZoomAction } from '@/terminalKeys'
import { readTerminalFont, readTerminalTheme } from '@/terminalTheme'
import { urlLinkProvider } from '@/terminalLinks'
import { readRecolorRules, recolor, type RecolorRule } from '@/terminalRecolor'
import SkinDecor from '@/terminalSkins/SkinDecor.vue'
import FxLayer from '@/terminalSkins/FxLayer.vue'
import { skinFont, skinOf, skinRecolorRules, skinTheme, type SkinDef } from '@/terminalSkins/skins'
import { SkinActivity, isTypingData, type SkinEvent } from '@/terminalSkins/activity'
import { playSkinSound } from '@/terminalSkins/sounds'
import type { SkinFx } from '@/terminalSkins/fx'
import ClaudeIntro from './ClaudeIntro.vue'
import { claimClaudeIntro } from '@/claudeIntro'

/** 터미널 하나의 화면. 탭을 바꿔도 없애지 않고 숨기기만 하므로 내용과 스크롤 위치가 유지된다. */
// plain: 끝났을 때의 "다시 시작" 줄을 보이지 않는다(로그인 창처럼 한 번 쓰고 닫는 터미널)
const props = defineProps<{ info: TerminalInfo; visible: boolean; plain?: boolean }>()

const settings = useSettings()
const terminals = useTerminals()
const clients = useClients()
const sw = useSwitch()

const host = ref<HTMLElement | null>(null)
const endedText = computed(() => (props.info.exitCode === null ? '종료됨' : `종료됨(코드 ${props.info.exitCode})`))

let term: Terminal | null = null
let fit: FitAddon | null = null
let observer: ResizeObserver | null = null
let detach: () => void = () => undefined
let frame = 0
let opening = false
/** 되살린 탭을 이어 여는 중 */
const waking = ref(false)
/** 이어 열기 전에 알릴 브랜치 불일치 문구. 없으면 '' */
const branchWarn = ref('')
const switchBlocked = computed(() => sw.blockedReason(clients.list.find((c) => c.name === props.info.client) ?? null))
let disposed = false
/** 지금까지 화면에 쓴 출력의 끝 위치. 보관 출력을 받기 전에는 -1 */
let pos = -1

/*
 * Shift+Enter 와 한글 조합: IME 에 따라 (1) 조합 중인 키(keyCode 229)로 오거나 (2) 조합을 먼저 끝내고 보통 Enter 로 온다.
 * 어느 쪽이든 확정된 마지막 글자는 xterm 이 compositionend 뒤에 한 박자 늦게(setTimeout) 보내므로,
 * 줄바꿈을 바로 보내면 그 글자가 다음 줄로 내려간다. 그래서 조합 상태를 직접 따라가다가 글자가 실제로 나간 뒤에 줄바꿈을 보낸다.
 */
let composing = false
/** 마지막 compositionend 시각(performance.now). 직후에는 확정된 글자가 아직 안 나갔을 수 있다 */
let compositionEndAt = -Infinity
/** 확정된 글자를 기다리는 줄바꿈이 있는지 */
let newlineWaiting = false
let newlineTimer: ReturnType<typeof setTimeout> | undefined
/** compositionend 직후 이 시간 안의 Shift+Enter 는 글자가 나갈 때까지 기다린다 */
const JUST_COMPOSED_MS = 150

function sendNewline(): void {
  if (newlineTimer !== undefined) clearTimeout(newlineTimer)
  newlineTimer = undefined
  newlineWaiting = false
  if (!disposed && props.info.state === 'running') window.api.writeTerminal(props.info.id, '\x1b\r')
}

/** 확정된 글자가 나가면(onData) 바로, 안 나오면 ms 뒤에 줄바꿈을 보낸다 */
function waitNewline(ms: number): void {
  newlineWaiting = true
  if (newlineTimer !== undefined) clearTimeout(newlineTimer)
  newlineTimer = setTimeout(sendNewline, ms)
}

/* ── 터미널 스킨: 색·글꼴·커서와 둘레 장식. 바뀌면 다시 켜지 않고 바로 적용한다 ── */
const skin = computed<SkinDef>(() => skinOf(settings.data?.terminal.skin))
const reducedMotion = ref(false)
let motionQuery: MediaQueryList | null = null
function onMotionChange(e: MediaQueryListEvent): void {
  reducedMotion.value = e.matches
}
/** 반응 효과를 보일지(설정이 켜져 있고 시스템이 "동작 줄이기"가 아닐 때) */
/*
 * KIRI 인트로: 앱을 켠 뒤 처음 화면에 보이는 Claude 탭에 한 번만 띄운다.
 * 되살린 탭(waiting)도 이어 열기 전에 지난 화면이 먼저 보이지 않도록, 탭이 처음 그려지는 순간부터 덮는다.
 * 설정을 아직 못 읽었으면 켜진 것으로 보고 띄웠다가, 읽어 보니 꺼져 있으면 바로 걷는다.
 * 움직임 줄이기를 켰으면 띄우지 않는다.
 */
const showIntro = ref(false)
watch(
  () => props.visible && props.info.kind === 'claude' && !props.plain && props.info.state !== 'exited',
  (ready) => {
    if (!ready || settings.data?.terminal.claudeIntro === false) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (claimClaudeIntro()) showIntro.value = true
  },
  { immediate: true }
)
watch(() => settings.data?.terminal.claudeIntro, (on) => { if (on === false) showIntro.value = false })
const effects = computed(() => skin.value.palette !== null && (settings.data?.terminal.skinEffects ?? true) && !reducedMotion.value)
const fx = reactive<SkinFx>({ type: 0, enter: 0, responding: false, done: 0, cursorX: 0, cursorY: 0 })
/** 글 한 줄의 높이(px). 줄 공책처럼 줄에 맞춰 그리는 장식이 쓴다. 아직 모르면 0 */
const cellH = ref(0)
/** 글자 한 칸의 너비(px). 커서 위치를 계산할 때 쓴다 */
let cellW = 0
const wrapStyle = computed<Record<string, string>>(() => {
  const p = skin.value.padding
  const style: Record<string, string> = { '--pt': `${p.top}px`, '--pr': `${p.right}px`, '--pb': `${p.bottom}px`, '--pl': `${p.left}px` }
  if (cellH.value > 0) style['--cell-h'] = `${cellH.value}px`
  return style
})

function themeNow(): ITheme {
  return skinTheme(skin.value) ?? readTerminalTheme()
}
function fontNow(): string {
  return skinFont(skin.value, readTerminalFont())
}
function recolorNow(): RecolorRule[] {
  return skinRecolorRules(skin.value) ?? readRecolorRules()
}

/** 글 한 칸의 크기를 화면에서 잰다(xterm 이 줄마다 높이를 정해 두고, 화면 너비는 칸 수 × 칸 너비다) */
function measureCell(): void {
  const row = host.value?.querySelector<HTMLElement>('.xterm-rows > div')
  const h = row?.getBoundingClientRect().height ?? 0
  if (h > 0 && Math.abs(h - cellH.value) > 0.01) cellH.value = h
  const screen = host.value?.querySelector<HTMLElement>('.xterm-screen')
  if (screen && term && term.cols > 0) cellW = screen.getBoundingClientRect().width / term.cols
}

/** 지금 커서의 위치(터미널 영역 기준, 세로는 줄 가운데)를 반응 신호에 적는다 */
function markCursor(): void {
  if (!term) return
  if (cellW === 0 || cellH.value === 0) measureCell()
  const b = term.buffer.active
  const p = skin.value.padding
  fx.cursorX = p.left + Math.min(b.cursorX, term.cols - 1) * cellW
  fx.cursorY = p.top + b.cursorY * cellH.value + cellH.value / 2
}

function onSkinEvent(e: SkinEvent): void {
  if (e === 'type') {
    // 친 글자가 화면에 찍혀 커서가 옮겨 간 뒤의 자리에서 터뜨린다
    if (typeTimer === undefined) {
      typeTimer = setTimeout(() => {
        typeTimer = undefined
        markCursor()
        fx.type++
      }, 40)
    }
  } else if (e === 'enter') {
    markCursor()
    fx.enter++
  } else if (e === 'respondStart') fx.responding = true
  else if (e === 'respondEnd') fx.responding = false
  else fx.done++
  // 효과음: 스킨을 쓰고, 설정이 켜져 있고, 이 터미널이 보일 때만(뒤에 숨은 탭이 소리를 내지 않게)
  if (skin.value.palette === null || !props.visible || !(settings.data?.terminal.skinSounds ?? false)) return
  if (e === 'type') playSkinSound('click')
  else if (e === 'enter') playSkinSound('chime')
  else if (e === 'done') playSkinSound(skin.value.id === 'pixelNight' ? 'jingle' : 'chime')
}
let typeTimer: ReturnType<typeof setTimeout> | undefined
const activity = new SkinActivity(onSkinEvent)

function fontSize(): number {
  const n = settings.data?.terminal.fontSize ?? 13
  return Number.isFinite(n) ? Math.min(FONT_SIZE_RANGE.max, Math.max(FONT_SIZE_RANGE.min, n)) : 13
}

/** 글자 크기를 바꾼다(설정에 저장되어 모든 터미널에 적용된다) */
function zoom(action: ZoomAction): void {
  const next = zoomedSize(fontSize(), action, FONT_SIZE_RANGE)
  if (next === fontSize()) return
  settings.update({ terminal: { fontSize: next } }).catch((e: unknown) => console.error('글자 크기를 바꾸지 못했습니다', e))
}

/** Ctrl + 휠로도 확대·축소한다 */
function onWheel(e: WheelEvent): void {
  if (!e.ctrlKey || e.deltaY === 0) return
  e.preventDefault()
  zoom(e.deltaY < 0 ? 'in' : 'out')
}

function refit(): void {
  const el = host.value
  if (!term || !fit || !el || el.clientWidth === 0 || el.clientHeight === 0) return
  try {
    fit.fit()
    measureCell()
  } catch (e: unknown) {
    console.error('터미널 크기를 맞추지 못했습니다', e)
  }
}

/** 크기 변경이 연달아 올 때 한 프레임에 한 번만 맞춘다 */
function scheduleFit(): void {
  if (frame !== 0) return
  frame = requestAnimationFrame(() => {
    frame = 0
    refit()
  })
}

function copySelection(): void {
  if (!term) return
  const text = term.getSelection()
  term.clearSelection()
  if (text === '') return
  window.api.writeClipboard(text).catch((e: unknown) => console.error('복사하지 못했습니다', e))
}

/**
 * 클립보드의 이미지를 임시 PNG 로 저장하고 그 경로를 붙여 넣는다(터미널에는 글만 들어가므로).
 * Claude Code 는 붙여 넣은 이미지 경로를 이미지로 받아들인다. 이미지가 없으면 아무것도 하지 않는다.
 */
async function pasteImage(): Promise<void> {
  try {
    const image = await window.api.saveClipboardImage()
    if (!image || !term || props.info.state !== 'running') return
    const file = image.path
    pasted.value = [...pasted.value, { path: file, url: image.dataUrl }]
    // 경로에 빈칸이 있을 때만 따옴표로 감싼다. 뒤에 빈칸을 하나 붙여 이어서 글을 쓰기 쉽게 한다
    term.paste(/\s/.test(file) ? `"${file}" ` : `${file} `)
  } catch (e: unknown) {
    console.error('이미지를 붙여넣지 못했습니다', e)
  }
}

/** 붙여 넣은 이미지의 미리보기(터미널 아래쪽 띠). 메시지를 보내면(Enter) 비운다 */
const pasted = ref<{ path: string; url: string }[]>([])
/** 크게 보고 있는 미리보기. 없으면 null */
const viewing = ref<{ path: string; url: string } | null>(null)

/** 우클릭 붙여넣기: 글이 있으면 글, 없으면 이미지. 키(Ctrl+V, Shift+Insert)는 브라우저의 붙여넣기를 쓴다(onPaste). */
async function paste(): Promise<void> {
  try {
    const text = await window.api.readClipboard()
    if (text !== '') {
      if (term && props.info.state === 'running') term.paste(text)
    } else await pasteImage()
  } catch (e: unknown) {
    console.error('붙여넣지 못했습니다', e)
  }
}

/** Ctrl+V 등 브라우저 붙여넣기: 글이 없고 이미지만 있으면 xterm 대신 이미지 경로를 넣는다 */
function onPaste(e: ClipboardEvent): void {
  const data = e.clipboardData
  if (!data || data.getData('text/plain') !== '') return
  if (![...data.items].some((i) => i.kind === 'file' && i.type.startsWith('image/'))) return
  e.preventDefault()
  e.stopPropagation()
  void pasteImage()
}

/** false 를 돌려주면 xterm 이 그 키를 처리하지 않는다(앱 단축키는 window 의 처리기로 올라간다) */
/** 터미널에 나온 주소를 기본 브라우저로 연다(http, https 만) */
function openLink(url: string): void {
  if (!/^https?:\/\//i.test(url)) return
  window.api.openExternal(url).catch((e: unknown) => console.error('링크를 열지 못했습니다', e))
}

function onKey(e: KeyboardEvent): boolean {
  // 앱 단축키(Ctrl+K, Ctrl+B, Ctrl+`, Ctrl+Enter, Ctrl+1..4)는 셸로 보내지 않는다. keypress 로도 새지 않게 모든 종류의 키 이벤트를 막는다.
  if (appShortcut(e) !== null) return false
  const z = zoomKey(e)
  if (z !== null) {
    if (e.type === 'keydown') {
      e.preventDefault()
      zoom(z)
    }
    return false
  }
  // Enter(보내기): 붙여 넣은 이미지 미리보기를 비운다
  if (e.type === 'keydown' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && pasted.value.length > 0) {
    pasted.value = []
    viewing.value = null
  }
  // Shift+Enter: 줄바꿈(Claude Code 입력창). 터미널은 Shift+Enter 와 Enter 를 구분해 보내지 못하므로 ESC+Enter 를 대신 보낸다.
  if ((e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
    if (e.type === 'keydown' && props.info.state === 'running') {
      // 이미 기다리는 줄바꿈이 있으면(같은 키가 229 와 Enter 로 두 번 오는 IME) 한 번만 보낸다
      if (newlineWaiting) return false
      if (composing || e.isComposing || e.keyCode === 229) waitNewline(1000)
      else if (performance.now() - compositionEndAt < JUST_COMPOSED_MS) waitNewline(80)
      else sendNewline()
    }
    return false
  }
  if (e.type !== 'keydown') return true
  if (terminalShortcut(e) !== null) return false
  const action = clipboardKey(e, term?.hasSelection() ?? false)
  if (action === null) return true
  // 붙여넣기: xterm 이 키를 삼키지 않게만 하면 브라우저가 붙여넣기를 일으키고 xterm 이 그 내용을 받아 넣는다
  if (action === 'paste') return false
  e.preventDefault()
  copySelection()
  return false
}

let recolorRules: RecolorRule[] = []

function write(chunk: TerminalChunk): void {
  const part = freshPart(pos, chunk)
  pos = Math.max(pos, chunk.offset + chunk.data.length)
  if (part === '') return
  term?.write(recolor(part, recolorRules))
  activity.output()
}

/** 처음 보일 때 한 번: 화면을 만들고 지금까지의 출력을 되살린 뒤 실시간 출력을 잇는다 */
async function open(): Promise<void> {
  if (opening || term || !host.value) return
  opening = true
  const id = props.info.id
  try {
    const size = fontSize()
    try {
      // 글꼴이 준비되기 전에 열면 글자 폭을 잘못 재서 칸이 어긋난다
      await Promise.all([document.fonts.load(`${size}px "D2Coding"`), document.fonts.load(`700 ${size}px "D2Coding"`)])
    } catch (e: unknown) {
      console.error('터미널 글꼴을 불러오지 못했습니다', e)
    }
    if (disposed || !host.value) return

    recolorRules = recolorNow()
    const t = new Terminal({
      fontFamily: fontNow(),
      fontSize: size,
      fontWeightBold: '600',
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 10000,
      theme: themeNow(),
      cursorStyle: skin.value.cursorStyle,
      // 흐린 글자·색 배경 위 글자도 읽히도록 글자색 대비를 자동으로 올린다
      minimumContrastRatio: 4.5,
      // 프로그램이 직접 건 링크(OSC 8): Ctrl+클릭으로 연다
      linkHandler: { activate: (e, uri) => { if (e.ctrlKey || e.metaKey) openLink(uri) } },
      windowsPty: window.api.osBuild > 0 ? { backend: 'conpty', buildNumber: window.api.osBuild } : undefined
    })
    const f = new FitAddon()
    t.loadAddon(f)
    t.open(host.value)
    term = t
    fit = f
    t.attachCustomKeyEventHandler(onKey)
    t.registerLinkProvider(urlLinkProvider(t, openLink))
    t.onData((data) => {
      if (props.info.state === 'running') window.api.writeTerminal(id, data)
      // 스킨 반응 효과: Enter 는 xterm 이 실제로 보낸 '\r' 로 본다(한글 조합 중 Enter 처럼 키 이벤트만으로는 알 수 없는 경우까지)
      if (props.info.state === 'running') {
        if (data === '\r') activity.submitted()
        else if (isTypingData(data)) activity.typed()
      }
      // 조합이 끝나 확정된 글자가 나갔으면 기다리던 줄바꿈을 그 뒤에 보낸다
      if (newlineWaiting && !composing) sendNewline()
    })
    const input = t.textarea
    if (input) {
      input.addEventListener('compositionstart', () => {
        composing = true
      })
      input.addEventListener('compositionend', () => {
        composing = false
        compositionEndAt = performance.now()
        // 확정된 글자가 비어 onData 가 오지 않는 경우를 위해 짧게 다시 건다
        if (newlineWaiting) waitNewline(80)
      })
    }
    t.onResize((next) => {
      terminals.rememberSize(next)
      window.api.resizeTerminal(id, next.cols, next.rows)
    })
    refit()
    // 맞춘 크기가 기본값과 같으면 onResize 가 오지 않으므로 한 번은 직접 알린다
    terminals.rememberSize({ cols: t.cols, rows: t.rows })
    window.api.resizeTerminal(id, t.cols, t.rows)

    const queue: TerminalChunk[] = []
    detach = terminals.attach(id, (chunk) => {
      if (pos < 0) queue.push(chunk)
      else write(chunk)
    })
    const replay = await window.api.terminalReplay(id)
    if (disposed) return
    t.write(recolor(replay.data, recolorRules))
    pos = replay.offset + replay.data.length
    for (const chunk of queue) write(chunk)

    observer = new ResizeObserver(scheduleFit)
    observer.observe(host.value)
    if (props.visible) t.focus()
    // 앱을 켤 때 되살린 탭: 처음 화면에 보이는 지금, 맞춘 크기로 저장된 대화를 이어 연다
    if (props.info.state === 'waiting' && !sw.busy) await resume()
  } catch (e: unknown) {
    console.error('터미널 화면을 만들지 못했습니다', e)
    terminals.error = '터미널 화면을 만들지 못했습니다. 탭을 닫고 다시 열어 주세요.'
  } finally {
    opening = false
  }
}

/** 되살린 탭을 띄운다(저장된 대화를 이어 연다). 띄우지 못하면 탭은 대기 상태로 남고 아래 줄의 단추로 다시 시도할 수 있다 */
async function resume(force = false): Promise<void> {
  if (waking.value || props.info.state !== 'waiting') return
  waking.value = true
  try {
    // 새 터미널을 열 때와 같은 규칙: 저장소가 이 업체의 브랜치가 아니면(다른 업체로 전환해 둔 동안) 조용히 이어 열지 않고 먼저 묻는다
    if (!force) {
      const text = await branchMismatchText(clients.list.find((c) => c.name === props.info.client)?.profile ?? null)
      branchWarn.value = text
      if (text !== '') return
    }
    branchWarn.value = ''
    await terminals.wake(props.info.id, { cols: term?.cols ?? 80, rows: term?.rows ?? 24 })
    term?.focus()
  } finally {
    waking.value = false
  }
}

async function restart(): Promise<void> {
  await terminals.restart(props.info.id, { cols: term?.cols ?? 80, rows: term?.rows ?? 24 })
  term?.focus()
}

watch(() => props.visible, (visible) => {
  if (!visible) return
  if (!term) {
    void nextTick(open)
    return
  }
  void nextTick(() => {
    refit()
    term?.focus()
    // 업체 전환으로 멈춰 둔 탭을 다시 보게 됐다: 같은 대화를 이어 연다(전환이 도는 중에는 기다린다)
    if (props.info.state === 'waiting' && !sw.busy) void resume()
  })
})

function switchHere(): void {
  sw.request('switch', props.info.client)
}

// 앱 테마가 바뀌면 열려 있는 터미널의 색도 바꾼다(문서의 data-theme 이 바뀐 뒤에 읽는다)
watch(() => settings.resolvedTheme, () => {
  // 스킨은 제 색이 있으므로 기본 스킨일 때만 앱 테마를 따른다
  if (term && skin.value.palette === null) term.options.theme = readTerminalTheme()
}, { flush: 'post' })

// 스킨을 바꾸면 열려 있는 터미널에 바로 적용한다. 여백이 바뀌어 화면 크기가 달라지므로(ResizeObserver 도 잡지만) 한 번 더 맞춘다
watch(skin, (s) => {
  if (!term) return
  term.options.theme = themeNow()
  term.options.fontFamily = fontNow()
  term.options.cursorStyle = s.cursorStyle
  recolorRules = recolorNow()
  void nextTick(scheduleFit)
}, { flush: 'post' })

watch(fontSize, (size) => {
  if (!term) return
  term.options.fontSize = size
  scheduleFit()
})

onMounted(() => {
  motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  reducedMotion.value = motionQuery.matches
  motionQuery.addEventListener('change', onMotionChange)
  if (props.visible) void open()
})

onBeforeUnmount(() => {
  disposed = true
  if (newlineTimer !== undefined) clearTimeout(newlineTimer)
  activity.dispose()
  if (typeTimer !== undefined) clearTimeout(typeTimer)
  motionQuery?.removeEventListener('change', onMotionChange)
  detach()
  observer?.disconnect()
  if (frame !== 0) cancelAnimationFrame(frame)
  try {
    term?.dispose()
  } catch (e: unknown) {
    console.error('터미널 화면을 정리하지 못했습니다', e)
  }
  term = null
  fit = null
})
</script>

<template>
  <div class="term-pane">
    <div
      class="term-wrap"
      :class="[`skin-${skin.id}`, { skinned: skin.palette !== null }]"
      :style="wrapStyle"
      @contextmenu.prevent="paste"
      @paste.capture="onPaste"
      @wheel.capture="onWheel"
    >
      <SkinDecor :skin="skin.id" :fx="fx" :effects="effects" />
      <div ref="host" class="term-host"></div>
      <FxLayer v-if="effects" :skin="skin.id" :fx="fx" />
      <div v-if="pasted.length > 0" class="pasted" aria-label="붙여 넣은 이미지">
        <button v-for="(p, i) in pasted" :key="p.path" class="pasted-img" type="button" :title="`${p.path} (눌러서 크게 보기)`" @click="viewing = p">
          <img :src="p.url" :alt="`붙여 넣은 이미지 ${i + 1}`" />
          <span class="pasted-n">{{ i + 1 }}</span>
        </button>
        <button class="pasted-x" type="button" title="미리보기 닫기(이미지는 그대로 Claude 에 전달됩니다)" aria-label="미리보기 닫기" @click="pasted = []">×</button>
      </div>
      <div v-if="viewing" class="pasted-view" role="dialog" aria-label="이미지 크게 보기" @click="viewing = null">
        <img :src="viewing.url" alt="붙여 넣은 이미지" />
      </div>
      <ClaudeIntro v-if="showIntro" @done="showIntro = false" />
    </div>
    <div v-if="info.state === 'waiting' && !plain" class="term-ended" role="status">
      <span v-if="waking">이전 대화를 이어 여는 중</span>
      <template v-else-if="branchWarn !== ''">
        <span class="warn">{{ branchWarn }}. 전환해야 브랜치가 바뀝니다.</span>
        <button class="btn pri" type="button" :disabled="switchBlocked !== ''" :title="switchBlocked" @click="switchHere">이 업체로 전환</button>
        <button class="btn" type="button" @click="resume(true)">그대로 이어 열기</button>
      </template>
      <template v-else>
        <span>이어 열기 대기</span>
        <button class="btn" type="button" @click="resume()">이어 열기</button>
        <button class="btn" type="button" @click="restart">새 대화로 열기</button>
      </template>
    </div>
    <div v-else-if="info.resumeFailed && !plain" class="term-ended" role="status">
      <span>{{ RESUME_FAILED_TEXT }}</span>
      <!-- 떠 있는 동안에는 앱이 새 대화로 다시 띄우는 중이다. 그것도 못 했을 때만 단추를 보인다 -->
      <button v-if="info.state === 'exited'" class="btn" type="button" @click="restart">새 대화로 열기</button>
    </div>
    <div v-else-if="info.state === 'exited' && !plain" class="term-ended" role="status">
      <span>{{ endedText }}</span>
      <button class="btn" type="button" @click="restart">다시 시작</button>
    </div>
  </div>
</template>

<style scoped>
.term-pane { height: 100%; display: grid; grid-template-rows: 1fr auto; min-height: 0; min-width: 0; background: var(--term-bg); }
.term-wrap { position: relative; min-height: 0; min-width: 0; overflow: hidden; isolation: isolate; }
/*
 * 크기 맞춤이 안쪽 여백을 계산에 넣지 못하므로 여백은 위치로 준다. 내용 높이에 끌려가지 않게 절대 위치로 둔다.
 * 여백은 스킨이 정한다(--pt 등, 기본 스킨은 8px 4px 8px 12px). 스킨 장식(z-index 없음)보다 위, 붙여 넣은 이미지(5)보다 아래.
 */
.term-host { position: absolute; inset: var(--pt) var(--pr) var(--pb) var(--pl); overflow: hidden; z-index: 1; }
.term-ended {
  display: flex; align-items: center; gap: 12px; padding: 8px var(--pad); border-top: 1px solid var(--bd);
  color: var(--t2); font-size: var(--fss);
}
.term-ended .btn { height: 26px; padding: 0 12px; }
.term-ended .warn { color: var(--warn); user-select: text; }
/* 붙여 넣은 이미지 미리보기: 터미널 오른쪽 아래에 띄운다 */
.pasted {
  position: absolute; right: 16px; bottom: 12px; z-index: 5; display: flex; align-items: flex-start; gap: 6px;
  padding: 6px; border: 1px solid var(--bd); border-radius: 8px; background: var(--app); box-shadow: var(--card-sh);
}
.pasted-img { position: relative; padding: 0; border: 1px solid var(--bd); border-radius: 6px; overflow: hidden; cursor: zoom-in; background: var(--term-bg); }
.pasted-img img { display: block; height: 72px; max-width: 160px; object-fit: contain; }
.pasted-img:hover { border-color: var(--ac); }
.pasted-n { position: absolute; left: 3px; top: 3px; min-width: 16px; padding: 0 4px; border-radius: 4px; background: var(--scrim); color: var(--t1); font-size: 11px; line-height: 16px; text-align: center; }
.pasted-x { width: 20px; height: 20px; border-radius: 4px; color: var(--t2); line-height: 1; }
.pasted-x:hover { background: var(--hover); color: var(--t1); }
.pasted-view { position: absolute; inset: 0; z-index: 6; display: grid; place-items: center; padding: 24px; background: var(--scrim); cursor: zoom-out; }
.pasted-view img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 6px; box-shadow: var(--card-sh); }
</style>
