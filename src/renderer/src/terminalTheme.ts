import type { ITheme } from '@xterm/xterm'

type ThemeKey = Exclude<keyof ITheme, 'extendedAnsi'>

/** xterm 테마 항목과 tokens.css 의 변수 이름. 색 값은 여기 두지 않고 화면의 CSS 변수에서 읽는다. */
export const TERMINAL_THEME_VARS: Partial<Record<ThemeKey, string>> = {
  background: '--term-bg',
  foreground: '--term-fg',
  cursor: '--term-cursor',
  cursorAccent: '--term-bg',
  selectionBackground: '--term-sel',
  selectionInactiveBackground: '--term-sel',
  black: '--term-black',
  red: '--term-red',
  green: '--term-green',
  yellow: '--term-yellow',
  blue: '--term-blue',
  magenta: '--term-magenta',
  cyan: '--term-cyan',
  white: '--term-white',
  brightBlack: '--term-bright-black',
  brightRed: '--term-bright-red',
  brightGreen: '--term-bright-green',
  brightYellow: '--term-bright-yellow',
  brightBlue: '--term-bright-blue',
  brightMagenta: '--term-bright-magenta',
  brightCyan: '--term-bright-cyan',
  brightWhite: '--term-bright-white'
}

/** 지금 적용된 앱 테마(다크/라이트)의 색으로 xterm 테마를 만든다 */
export function readTerminalTheme(root: HTMLElement = document.documentElement): ITheme {
  const css = getComputedStyle(root)
  const theme: ITheme = {}
  for (const [key, name] of Object.entries(TERMINAL_THEME_VARS) as [ThemeKey, string][]) {
    const value = css.getPropertyValue(name).trim()
    if (value !== '') theme[key] = value
  }
  return theme
}

/** 터미널 글꼴(tokens.css 의 --mono) */
export function readTerminalFont(root: HTMLElement = document.documentElement): string {
  const style = getComputedStyle(root)
  const value = style.getPropertyValue('--term-font').trim() || style.getPropertyValue('--mono').trim()
  return value === '' ? 'monospace' : value
}
