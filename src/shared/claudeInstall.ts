// Claude Code 설치 여부와 설치 명령. 화면과 메인이 함께 쓴다(파일 시스템은 건드리지 않는다).

/**
 * Anthropic 공식 Windows 설치 명령(PowerShell, 네이티브 설치).
 * 출처: https://code.claude.com/docs/en/setup — "Windows PowerShell: irm https://claude.ai/install.ps1 | iex"
 * 설치 위치는 %USERPROFILE%\.local\bin\claude.exe 이고, 그 폴더를 사용자 PATH 에 넣는다(이미 떠 있는 앱은 그 PATH 를 모른다).
 */
export const CLAUDE_INSTALL_COMMAND = 'irm https://claude.ai/install.ps1 | iex'
export const CLAUDE_INSTALL_DOC = 'https://code.claude.com/docs/en/setup'
/** 테스트·검증 전용: 설치 명령을 가짜 설치 스크립트로 바꾼다(KIRI_CLAUDE_HOME 과 같은 방식). 실제 사용자는 쓰지 않는다 */
export const ENV_INSTALL_CMD = 'KIRI_CLAUDE_INSTALL_CMD'
/** 테스트·검증 전용: 네이티브 설치 폴더(%USERPROFILE%\.local\bin) 대신 볼 폴더 */
export const ENV_NATIVE_DIR = 'KIRI_CLAUDE_NATIVE_DIR'
export const INSTALL_DONE_TEXT = 'Claude Code 를 설치했습니다. 이어서 로그인하세요.'
export const INSTALL_FAILED_TEXT = 'Claude Code 를 찾지 못했습니다. 아래 터미널의 안내를 확인한 뒤 다시 시도해 주세요.'
export const NOT_INSTALLED_TEXT = 'Claude Code 가 설치되어 있지 않습니다.'
export const NO_GIT_TEXT = 'Git for Windows 가 없습니다. 없어도 Claude Code 는 동작하지만(PowerShell 로 명령을 실행), 공식 문서는 설치를 권장합니다.'

export interface ClaudeInstall {
  /** 설치 여부를 아직 확인하지 않았으면 false 이고 checkedAt 이 null 이다 */
  installed: boolean
  /** 찾은 실행 파일의 경로(못 찾았으면 '') */
  path: string
  /** `claude --version` 의 첫 줄(모르면 '') */
  version: string
  /** PATH 에는 없고 네이티브 설치 폴더에서 찾아, 앱이 그 폴더를 PATH 앞에 덧붙였는지 */
  addedToPath: boolean
  /** Git for Windows 가 보이지 않는지(권장 사항 안내용) */
  gitMissing: boolean
  /** 확인하는 중인지 */
  checking: boolean
  checkedAt: number | null
}

export const EMPTY_INSTALL: ClaudeInstall = { installed: false, path: '', version: '', addedToPath: false, gitMissing: false, checking: false, checkedAt: null }

/** 실제로 쓸 설치 명령: 테스트 재정의가 있으면 그것, 아니면 공식 명령 */
export function installCommand(env: Record<string, string | undefined>): string {
  const override = (env[ENV_INSTALL_CMD] ?? '').trim()
  return override !== '' ? override : CLAUDE_INSTALL_COMMAND
}

/**
 * 설치 터미널(PowerShell)에 입력할 줄: 설치 명령이 끝나거나 실패해도(예외로 줄이 끊겨도) 셸을 닫는다.
 * 셸이 끝나면 터미널이 "종료됨"이 되고, 그때 설치 여부를 다시 확인한다. 출력은 터미널에 남는다.
 */
export function installInput(command: string): string {
  const text = command.trim()
  if (text === '') return ''
  return `try { ${text} } finally { exit }\r`
}

/** `claude --version` 출력의 첫 줄 */
export function parseVersion(stdout: string): string {
  const line = stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') ?? ''
  return line.length > 80 ? line.slice(0, 80) : line
}

/** 화면이 보는 Claude 계정 일부(설치 뒤 다음 단계를 정하는 데 필요한 것만) */
export interface AfterInstallInput {
  /** 화면에 보이는 계정(로그인 안 된 기본 계정은 빠진다) */
  visible: readonly { id: string; auth: { state: string } | null }[]
  /** 현재 계정 id */
  active: string
}

export type AfterInstallStep = { kind: 'add' } | { kind: 'login'; id: string } | { kind: 'none' }

/**
 * 설치를 마친 뒤 바로 이어 갈 단계.
 *   보이는 계정이 없다 → 계정 추가와 같은 흐름(계정을 만들고 로그인 창)
 *   현재 계정(숨은 기본 계정이면 보이는 첫 계정)이 로그인돼 있지 않다 → 그 계정의 로그인 창
 *   이미 로그인돼 있다 → 아무것도 하지 않는다
 */
export function afterInstallStep(input: AfterInstallInput): AfterInstallStep {
  if (input.visible.length === 0) return { kind: 'add' }
  // 현재 계정이 숨은 기본 계정이면 보이는 첫 계정으로 이어 간다
  const current = input.visible.find((a) => a.id === input.active) ?? input.visible[0]
  if (current.auth?.state === 'in') return { kind: 'none' }
  return { kind: 'login', id: current.id }
}
