import { isAuthTerminal, isSessionId } from './claudeAccount'
import { stripAnsi } from './serverLog'
import { TERMINAL_WHERES, nextTitle, type TerminalInfo, type TerminalWhere } from './terminal'

/**
 * 앱을 껐다 켜도 되살릴 Claude 탭 하나. 다시 여는 데 필요한 것만 담는다(계정은 담지 않는다: 켤 때의 현재 계정으로 연다).
 * 목록의 순서가 탭 순서다.
 */
export interface SavedClaudeTab {
  client: string
  /** 앱이 붙인 세션 ID. --resume 으로 이어 연다 */
  sessionId: string
  title: string
  /** 시작 폴더. 대화 기록이 이 폴더에 묶여 있으므로 프로필에서 다시 읽지 않고 그대로 쓴다 */
  cwd: string
  where: TerminalWhere
  /** --add-dir 로 함께 연 폴더. 없으면 '' */
  addDir: string
}

/** 이어 연 탭의 화면에 남길 한 줄 */
export const RESUME_NOTE = '이전 대화 이어 열기'
/** 이어 열지 못해 새 대화로 다시 띄운 탭의 화면에 남길 한 줄 */
export const RESUME_FAILED_NOTE = '이 대화를 이어 열지 못해 새 대화로 엽니다'
/** 이어 열지 못한 탭에 보일 문구 */
export const RESUME_FAILED_TEXT = '이 대화를 이어 열지 못했습니다'

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 저장된 값을 읽는다. 깨진 항목(업체·세션 ID·폴더가 없거나 형식이 다른 것)과 같은 세션이 두 번 나온 것은 버린다. */
export function readSavedTabs(v: unknown): SavedClaudeTab[] {
  if (!Array.isArray(v)) return []
  const out: SavedClaudeTab[] = []
  const seen = new Set<string>()
  for (const x of v as unknown[]) {
    if (!isRecord(x)) continue
    if (typeof x.client !== 'string' || x.client === '' || !isSessionId(x.sessionId) || typeof x.cwd !== 'string' || x.cwd === '') continue
    if (seen.has(x.sessionId)) continue
    seen.add(x.sessionId)
    out.push({
      client: x.client, sessionId: x.sessionId, title: typeof x.title === 'string' ? x.title : '', cwd: x.cwd,
      where: TERMINAL_WHERES.find((w) => w === x.where) ?? 'backend', addDir: typeof x.addDir === 'string' ? x.addDir : ''
    })
  }
  return out
}

/**
 * 열려 있는 터미널 가운데 저장할 Claude 탭(연 순서). 셸 탭, 로그인 창의 터미널, 세션 ID 를 모르는 탭(명령어에 세션 옵션이 있는 탭)은 뺀다.
 * 아직 이어 열지 않은 대기 탭과 스스로 끝난 탭은 화면에 남아 있으므로 그대로 저장한다.
 */
export function savedTabsOf(list: readonly TerminalInfo[]): SavedClaudeTab[] {
  return list
    .filter((t) => t.kind === 'claude' && !isAuthTerminal(t) && isSessionId(t.sessionId))
    .map((t) => ({ client: t.client, sessionId: t.sessionId, title: t.title, cwd: t.cwd, where: t.where, addDir: t.addDir }))
}

export function sameSavedTabs(a: readonly SavedClaudeTab[], b: readonly SavedClaudeTab[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * 저장된 탭 가운데 되살릴 것. 업체가 없어졌거나 시작 폴더가 없어진 탭은 뺀다.
 * 함께 열던 폴더만 없어졌으면 그 폴더 없이 되살린다. 이름이 겹치면(저장 파일을 손댄 경우) 번호를 다시 매긴다.
 */
export function restorableTabs(
  saved: readonly SavedClaudeTab[], hasClient: (client: string) => boolean, isDirectory: (path: string) => boolean
): SavedClaudeTab[] {
  const out: SavedClaudeTab[] = []
  for (const t of saved) {
    if (!hasClient(t.client) || !isDirectory(t.cwd)) continue
    const titles = out.filter((x) => x.client === t.client).map((x) => x.title)
    const title = t.title !== '' && !titles.includes(t.title) ? t.title : nextTitle('claude', titles)
    out.push({ ...t, title, addDir: t.addDir !== '' && isDirectory(t.addDir) ? t.addDir : '' })
  }
  return out
}

const ESC = String.fromCharCode(27)
// 줄 첫 칸으로 가는 커서 이동(ESC [ 행 H, ESC [ 행 ; 1 H). 콘솔은 줄바꿈 대신 이것으로 다음 줄을 그리기도 한다
const LINE_HOME = new RegExp(`${ESC}\\[\\d*(?:;1)?[Hf]`, 'g')

/**
 * Claude 가 "그 세션의 대화 기록이 없다"며 바로 끝났는지. 이어 연 직후의 터미널 출력에서 줄 머리의 문구로 알아챈다.
 * 줄 머리만 보는 이유: 이어 열린 대화 화면에 같은 글이 들어 있어도(들여쓰기·머리 기호가 붙는다) 실패로 오해하지 않게.
 * 줄바꿈(또는 줄 첫 칸으로 가는 커서 이동) 바로 뒤만 줄 머리로 친다. 출력의 맨 앞은 잘린 조각일 수 있으므로 줄 머리로 보지 않는다.
 */
export function isResumeFailure(output: string): boolean {
  const text = stripAnsi(output.replace(LINE_HOME, '\n'))
  return /\nNo conversation found\b/i.test(text)
}

/** 이어 연 뒤 실패 문구를 지켜보는 시간(ms). 이 안에 없으면 이어 열린 것으로 본다(셸이 명령줄을 다시 그리는 양이 많아 글자 수로는 세지 않는다) */
export const RESUME_WATCH_MS = 60_000
/** 지켜보는 동안 붙들고 있는 최근 출력의 길이(글자). 문구가 조각 경계에 걸려도 놓치지 않을 만큼 */
export const RESUME_WATCH_TAIL = 4000
