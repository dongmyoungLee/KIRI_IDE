// Monaco 는 크기가 커서 파일 탭을 처음 열 때 이 모듈을 동적 import 로 불러온다.
// 언어는 필요한 것만 넣는다(TypeScript·CSS·HTML 언어 서비스와 그 워커는 넣지 않고 문법 색상만 쓴다).
// 편집기 기능은 모두 넣는다: JSON 언어 서비스가 어차피 전부 끌어오는데, 편집기를 만든 뒤에 늦게 등록되면
// 그 기능이 쓰는 서비스를 찾지 못해 오류가 난다. 그래서 처음부터 함께 등록해 둔다.
import * as monaco from 'monaco-editor/editor/editor.api.js'
import 'monaco-editor/features/register.all.js'
import 'monaco-editor/languages/definitions/javascript/register.js'
import 'monaco-editor/languages/definitions/typescript/register.js'
import 'monaco-editor/languages/definitions/html/register.js'
import 'monaco-editor/languages/definitions/css/register.js'
import 'monaco-editor/languages/definitions/scss/register.js'
import 'monaco-editor/languages/definitions/less/register.js'
import 'monaco-editor/languages/definitions/sql/register.js'
import 'monaco-editor/languages/definitions/markdown/register.js'
import 'monaco-editor/languages/definitions/yaml/register.js'
import 'monaco-editor/languages/definitions/ini/register.js'
import 'monaco-editor/languages/definitions/shell/register.js'
import 'monaco-editor/languages/definitions/xml/register.js'
import 'monaco-editor/languages/definitions/java/register.js'
import 'monaco-editor/languages/definitions/python/register.js'
import 'monaco-editor/languages/definitions/bat/register.js'
import 'monaco-editor/languages/definitions/powershell/register.js'
import 'monaco-editor/languages/definitions/dockerfile/register.js'
import 'monaco-editor/languages/features/json/register.js'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker'

export { monaco }

/** 앱 테마(다크/라이트)마다 정의해 두는 Monaco 테마 이름 */
export type AppTheme = 'dark' | 'light'
export const themeName = (theme: AppTheme): string => `kiri-${theme}`

// Vite 의 ?worker 로 묶은 워커를 같은 출처에서 띄운다(CSP 의 default-src 'self' 안에서 돈다)
self.MonacoEnvironment = {
  getWorker(_id: string, label: string): Worker {
    return label === 'json' ? new JsonWorker() : new EditorWorker()
  }
}

// .env: KEY=값, 주석, 따옴표, ${변수}
monaco.languages.register({ id: 'dotenv', aliases: ['dotenv', '.env'] })
monaco.languages.setLanguageConfiguration('dotenv', { comments: { lineComment: '#' } })
monaco.languages.setMonarchTokensProvider('dotenv', {
  tokenizer: {
    root: [
      [/^\s*#.*$/, 'comment'],
      [/^(\s*export\s+)([A-Za-z_][\w.-]*)(\s*=)/, ['keyword', 'variable', 'delimiter']],
      [/^(\s*[A-Za-z_][\w.-]*)(\s*=)/, ['variable', 'delimiter']],
      [/"(?:[^"\\]|\\.)*"/, 'string'],
      [/'[^']*'/, 'string'],
      [/\s#.*$/, 'comment'],
      [/\$\{[^}]*\}/, 'type'],
      [/[^\s"'#$]+/, 'string'],
      [/./, 'string']
    ]
  }
})

/** Monaco 색 항목 → tokens.css 의 변수(뒤의 두 글자는 투명도). 색 값은 여기 두지 않고 화면의 CSS 변수에서 읽는다 */
const COLOR_VARS: Record<string, [name: string, alpha?: string]> = {
  'editor.background': ['--app'],
  'editor.foreground': ['--t1'],
  'editorGutter.background': ['--app'],
  'editorLineNumber.foreground': ['--t3'],
  'editorLineNumber.activeForeground': ['--t1'],
  'editorCursor.foreground': ['--t1'],
  'editor.selectionBackground': ['--term-sel'],
  'editor.inactiveSelectionBackground': ['--term-sel', '80'],
  'editor.selectionHighlightBackground': ['--term-sel', '55'],
  'editor.wordHighlightBackground': ['--bd2', '80'],
  'editor.lineHighlightBackground': ['--hover'],
  'editor.lineHighlightBorder': ['--hover'],
  'editor.findMatchBackground': ['--warn', '70'],
  'editor.findMatchHighlightBackground': ['--warn', '38'],
  'editorBracketMatch.background': ['--bd2', '80'],
  'editorBracketMatch.border': ['--t3'],
  'editorIndentGuide.background1': ['--bd'],
  'editorIndentGuide.activeBackground1': ['--bd2'],
  'editorWhitespace.foreground': ['--bd2'],
  'editorLink.activeForeground': ['--ac'],
  'editorError.foreground': ['--err'],
  'editorWarning.foreground': ['--warn'],
  'editorInfo.foreground': ['--info'],
  'editorWidget.background': ['--float'],
  'editorWidget.foreground': ['--t1'],
  'editorWidget.border': ['--bd2'],
  'editorHoverWidget.background': ['--float'],
  'editorHoverWidget.border': ['--bd2'],
  'editorSuggestWidget.background': ['--float'],
  'editorSuggestWidget.border': ['--bd2'],
  'editorSuggestWidget.foreground': ['--t1'],
  'editorSuggestWidget.selectedBackground': ['--sel'],
  'editorSuggestWidget.highlightForeground': ['--ac'],
  'input.background': ['--app'],
  'input.foreground': ['--t1'],
  'input.border': ['--bd2'],
  'inputOption.activeBorder': ['--ac'],
  'inputOption.activeBackground': ['--sel'],
  'inputOption.activeForeground': ['--t1'],
  focusBorder: ['--ac'],
  'menu.background': ['--float'],
  'menu.foreground': ['--t1'],
  'menu.selectionBackground': ['--hover'],
  'menu.selectionForeground': ['--t1'],
  'menu.separatorBackground': ['--bd'],
  'menu.border': ['--bd2'],
  'list.hoverBackground': ['--hover'],
  'list.activeSelectionBackground': ['--sel'],
  'list.activeSelectionForeground': ['--t1'],
  'list.focusBackground': ['--sel'],
  'quickInput.background': ['--float'],
  'quickInput.foreground': ['--t1'],
  'scrollbarSlider.background': ['--bd2', '99'],
  'scrollbarSlider.hoverBackground': ['--t3', '99'],
  'scrollbarSlider.activeBackground': ['--t3'],
  'editorOverviewRuler.border': ['--bd'],
  'widget.shadow': ['--app', '80']
}

/** 문법 색상: 터미널 색(tokens.css 의 --term-*)과 같은 계열을 쓴다 */
const TOKEN_VARS: { token: string; name: string; fontStyle?: string }[] = [
  { token: '', name: '--t1' },
  { token: 'comment', name: '--t3', fontStyle: 'italic' },
  { token: 'keyword', name: '--term-magenta' },
  { token: 'string', name: '--term-green' },
  { token: 'string.key.json', name: '--term-blue' },
  { token: 'string.value.json', name: '--term-green' },
  { token: 'number', name: '--term-yellow' },
  { token: 'regexp', name: '--term-red' },
  { token: 'type', name: '--term-cyan' },
  { token: 'variable', name: '--term-blue' },
  { token: 'variable.predefined', name: '--term-cyan' },
  { token: 'tag', name: '--term-blue' },
  { token: 'metatag', name: '--term-magenta' },
  { token: 'attribute.name', name: '--term-yellow' },
  { token: 'attribute.value', name: '--term-green' },
  { token: 'delimiter', name: '--t2' },
  { token: 'operator', name: '--t2' },
  { token: 'annotation', name: '--term-yellow' },
  { token: 'constant', name: '--term-yellow' },
  { token: 'predefined', name: '--term-cyan' },
  { token: 'key', name: '--term-blue' },
  { token: 'emphasis', name: '--t1', fontStyle: 'italic' },
  { token: 'strong', name: '--t1', fontStyle: 'bold' }
]

const HEX = /^#[0-9a-f]{6}$/i

/** 지금 화면에 적용된 CSS 토큰으로 Monaco 테마를 (다시) 정의하고 적용한다 */
export function applyTheme(theme: AppTheme, root: HTMLElement = document.documentElement): void {
  const css = getComputedStyle(root)
  const read = (name: string): string | null => {
    const value = css.getPropertyValue(name).trim()
    return HEX.test(value) ? value : null
  }
  const colors: Record<string, string> = {}
  for (const [key, [name, alpha]] of Object.entries(COLOR_VARS)) {
    const value = read(name)
    if (value !== null) colors[key] = value + (alpha ?? '')
  }
  const rules: monaco.editor.ITokenThemeRule[] = []
  for (const t of TOKEN_VARS) {
    const value = read(t.name)
    if (value !== null) rules.push({ token: t.token, foreground: value.slice(1), fontStyle: t.fontStyle })
  }
  monaco.editor.defineTheme(themeName(theme), { base: theme === 'dark' ? 'vs-dark' : 'vs', inherit: true, rules, colors })
  monaco.editor.setTheme(themeName(theme))
}

/** 편집기 글꼴(tokens.css 의 --mono) */
export function readFont(root: HTMLElement = document.documentElement): string {
  const value = getComputedStyle(root).getPropertyValue('--mono').trim()
  return value === '' ? 'monospace' : value
}
