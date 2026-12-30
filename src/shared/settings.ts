import type { ShellKind } from './terminal'
import type { StoredAccount } from './claudeAccount'
import { DEFAULT_RUNTIME_PATTERNS } from './runtimeFiles'

export type ThemeMode = 'dark' | 'light' | 'system'

export interface ServiceDefaults { path: string; command: string; cwd: string; url: string }

export interface Settings {
  theme: ThemeMode
  obsidianClientsDir: string
  dataDir: string
  mysql: { host: string; port: number; user: string; database: string; passwordEnc: string }
  tools: { mysql: string; mysqldump: string; git: string }
  defaults: { frontend: ServiceDefaults; backend: ServiceDefaults }
  layout: { sidebarWidth: number; sidebarCollapsed: boolean; bottomHeight: number; bottomCollapsed: boolean; todoWidth: number }
  /**
   * 터미널 탭. claudeCommand 는 Claude 탭이 기본 셸 안에서 실행할 명령어
   *   skin: 터미널 스킨(색·글꼴·둘레 장식). 'default' 는 앱 테마 색을 그대로 쓴다
   *   skinEffects: 입력·응답에 맞춰 스킨 장식이 움직이는 반응 효과
   *   skinSounds: 반응 효과에 곁들이는 짧은 효과음
   *   claudeIntro: 앱을 켠 뒤 처음 여는 Claude 탭에 KIRI 인트로를 보여 준다
   */
  terminal: { claudeCommand: string; defaultShell: ShellKind; fontSize: number; skin: TerminalSkinId; skinEffects: boolean; skinSounds: boolean; claudeIntro: boolean }
  /**
   * 실행형 할 일(작업 대기열).
   *   command: 할 일 전용 명령어. 비어 있으면 terminal.claudeCommand 를 쓴다.
   *   switchDb: 업체가 바뀔 때 DB 까지 교체(작업본 저장 포함). 기본은 브랜치만 바꾸는 가벼운 전환이다.
   *   startServers: 업체가 바뀔 때 서버도 시작
   *   onFailure: 항목이 실패했을 때 멈출지(stop) 건너뛰고 다음으로 갈지(skip)
   *   timeoutMin: 항목별 제한 시간(분). 0 이면 제한 없음
   */
  todo: { command: string; switchDb: boolean; startServers: boolean; onFailure: TodoFailurePolicy; timeoutMin: number }
  /**
   * Claude 계정.
   *   accounts: 추가한 계정(기본 계정은 이름을 바꿨을 때만 들어 있다). 로그인 정보는 여기에 없고 각 계정 폴더 안에서 Claude Code 가 관리한다.
   *   activeAccount: 현재 계정의 id
   *   collectUsage: 앱이 여는 Claude 탭에 상태 표시줄을 주입해 사용량을 모을지
   */
  claude: { accounts: StoredAccount[]; activeAccount: string; collectUsage: boolean }
  /**
   * 백엔드 DB 비밀번호(모든 업체 공통).
   *   passwordEnc: safeStorage 로 암호화한 값(base64). 비어 있으면 넘기지 않아 프로젝트 파일의 기본값이 쓰인다.
   *   envName: 백엔드 서버 프로세스에 넘길 환경 변수 이름
   */
  backendDb: { passwordEnc: string; envName: string }
  /** 전환 확인 창에서 마지막으로 고른 선택(다음 창에서 그대로 체크해 둔다). allowAllIps: IP 모두 허용 */
  switchPrefs: { allowAllIps: boolean }
  /** 현황 탭 "모두 빌드"에서 마지막으로 고른 선택. includeDb: 납품 폴더에 현재 DB 도 내보내기(DB 포함) */
  buildPrefs: { includeDb: boolean }
  /**
   * 전환할 때 버리는 파일. patterns: 저장소 루트 기준 glob(줄마다 하나).
   * 수정사항을 보관하기 전에 여기에 맞는, Git 이 추적하지 않는 파일만 휴지통으로 보낸다(서버가 만드는 SQLite 버퍼 등)
   */
  switchCleanup: { patterns: string[] }
}

/** 백엔드 DB 비밀번호를 넘길 환경 변수의 기본 이름 */
export const DEFAULT_DB_ENV_NAME = 'DB_PASSWORD'

/** 환경 변수 이름이 쓸 수 있는 모양인지 확인한다. 쓸 수 있으면 '', 아니면 사용자에게 보일 이유 */
export function envNameError(name: string): string {
  if (name === '') return '환경 변수 이름을 입력해 주세요.'
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? '' : '환경 변수 이름은 영문·숫자·밑줄만 쓸 수 있고 숫자로 시작할 수 없습니다.'
}

/** 터미널 스킨 id. 순서는 설정 화면의 카드 순서다 */
export const TERMINAL_SKIN_IDS = ['default', 'hanji', 'pixelCat', 'garden', 'doodle', 'voxelCave', 'pixelNight', 'rainCafe', 'hanokNight', 'aquarium', 'retroOs', 'maineCoon'] as const
export type TerminalSkinId = typeof TERMINAL_SKIN_IDS[number]

export function isTerminalSkin(v: unknown): v is TerminalSkinId {
  return typeof v === 'string' && (TERMINAL_SKIN_IDS as readonly string[]).includes(v)
}

export type TodoFailurePolicy = 'stop' | 'skip'
export const TODO_TIMEOUT_RANGE = { min: 0, max: 1440 }

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] }

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  obsidianClientsDir: '',
  dataDir: '',
  mysql: { host: 'localhost', port: 3306, user: 'root', database: '', passwordEnc: '' },
  tools: { mysql: '', mysqldump: '', git: '' },
  defaults: {
    frontend: { path: '', command: 'npm run serve', cwd: '.', url: 'http://localhost:8080' },
    backend: { path: '', command: 'npm run dev', cwd: '.', url: 'http://localhost:3000' }
  },
  layout: { sidebarWidth: 264, sidebarCollapsed: false, bottomHeight: 240, bottomCollapsed: false, todoWidth: 780 },
  terminal: { claudeCommand: 'claude --dangerously-skip-permissions', defaultShell: 'powershell', fontSize: 13, skin: 'default', skinEffects: true, skinSounds: false, claudeIntro: true },
  todo: { command: '', switchDb: false, startServers: false, onFailure: 'stop', timeoutMin: 30 },
  claude: { accounts: [], activeAccount: 'default', collectUsage: true },
  backendDb: { passwordEnc: '', envName: DEFAULT_DB_ENV_NAME },
  switchPrefs: { allowAllIps: true },
  buildPrefs: { includeDb: false },
  switchCleanup: { patterns: [...DEFAULT_RUNTIME_PATTERNS] }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * 저장돼 있던 설정에서 더는 쓰지 않는 항목을 뺀다(원본은 바꾸지 않는다).
 *   terminal.claudeAddOtherDir: Claude 탭은 이제 항상 백엔드와 프론트엔드를 함께 연다.
 */
export function dropRetiredSettings(raw: unknown): unknown {
  if (!isPlainObject(raw) || !isPlainObject(raw.terminal) || !('claudeAddOtherDir' in raw.terminal)) return raw
  const terminal = { ...raw.terminal }
  delete terminal.claudeAddOtherDir
  return { ...raw, terminal }
}

/**
 * 합친 설정에서 모양이 맞지 않는 값을 기본값으로 되돌린다(원본은 바꾸지 않는다).
 *   terminal.skin: 모르는 스킨(지워졌거나 손으로 고친 값)이면 기본 스킨
 *   terminal.skinEffects / skinSounds / claudeIntro: 참·거짓이 아니면 기본값
 */
export function normalizeSettings(s: Settings): Settings {
  const t = s.terminal
  const skin = isTerminalSkin(t.skin) ? t.skin : DEFAULT_SETTINGS.terminal.skin
  const skinEffects = typeof t.skinEffects === 'boolean' ? t.skinEffects : DEFAULT_SETTINGS.terminal.skinEffects
  const skinSounds = typeof t.skinSounds === 'boolean' ? t.skinSounds : DEFAULT_SETTINGS.terminal.skinSounds
  const claudeIntro = typeof t.claudeIntro === 'boolean' ? t.claudeIntro : DEFAULT_SETTINGS.terminal.claudeIntro
  if (skin === t.skin && skinEffects === t.skinEffects && skinSounds === t.skinSounds && claudeIntro === t.claudeIntro) return s
  return { ...s, terminal: { ...t, skin, skinEffects, skinSounds, claudeIntro } }
}

export function deepMerge<T>(base: T, patch: DeepPartial<T>): T {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === undefined) continue
    const current = out[key]
    out[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value
  }
  return out as T
}
