export interface KeyLike { code: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }

export type TerminalShortcut = 'newClaude' | 'newPowerShell' | 'close'

/** 터미널에 포커스가 있어도 앱이 가져가는 단축키. 해당 없으면 null */
export function terminalShortcut(e: KeyLike): TerminalShortcut | null {
  if (!e.ctrlKey || e.altKey || e.metaKey) return null
  if (e.shiftKey && e.code === 'KeyT') return 'newClaude'
  if (e.shiftKey && e.code === 'Backquote') return 'newPowerShell'
  if (!e.shiftKey && e.code === 'KeyW') return 'close'
  return null
}

export type ClipboardAction = 'copy' | 'paste'

/** 터미널 안에서의 복사·붙여넣기 키. Ctrl+C 는 선택 영역이 있을 때만 복사이고, 없으면 프로세스로 간다(null). */
export function clipboardKey(e: KeyLike, hasSelection: boolean): ClipboardAction | null {
  if (e.altKey || e.metaKey) return null
  if (e.ctrlKey && !e.shiftKey && e.code === 'KeyC') return hasSelection ? 'copy' : null
  if (e.ctrlKey && !e.shiftKey && e.code === 'KeyV') return 'paste'
  if (e.shiftKey && !e.ctrlKey && e.code === 'Insert') return 'paste'
  return null
}

export type ZoomAction = 'in' | 'out' | 'reset'

/** 터미널 글자 크기 키: Ctrl + '+'(= 키, Shift 와 함께여도, 숫자판 +) 확대, Ctrl + '-' 축소, Ctrl + 0 원래대로 */
export function zoomKey(e: KeyLike): ZoomAction | null {
  if (!e.ctrlKey || e.altKey || e.metaKey) return null
  if (e.code === 'Equal' || e.code === 'NumpadAdd') return 'in'
  if (e.shiftKey) return null
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') return 'out'
  if (e.code === 'Digit0' || e.code === 'Numpad0') return 'reset'
  return null
}

/** 확대·축소 뒤의 글자 크기. 범위를 벗어나지 않는다 */
export function zoomedSize(size: number, action: ZoomAction, range: { min: number; max: number }, base = 13): number {
  const next = action === 'reset' ? base : size + (action === 'in' ? 1 : -1)
  return Math.min(range.max, Math.max(range.min, next))
}

export type AppShortcut = 'palette' | 'sidebar' | 'bottom' | 'switch' | 'tab1' | 'tab2' | 'tab3' | 'tab4'

const APP_KEYS: Record<string, AppShortcut> = {
  KeyK: 'palette', KeyB: 'sidebar', Backquote: 'bottom', Enter: 'switch', NumpadEnter: 'switch',
  Digit1: 'tab1', Digit2: 'tab2', Digit3: 'tab3', Digit4: 'tab4'
}

/** Ctrl 만 누른 앱 단축키(팔레트, 업체 목록, 하단 패널, 전환, 탭 이동). 터미널에 포커스가 있어도 셸로 보내지 않고 앱이 처리한다. */
export function appShortcut(e: KeyLike): AppShortcut | null {
  if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return null
  return APP_KEYS[e.code] ?? null
}
