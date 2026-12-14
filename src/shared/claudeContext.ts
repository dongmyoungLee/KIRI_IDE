/**
 * Claude 에게 넘기는 "지금 업체의 작업 환경" 글.
 * 같은 저장소 폴더를 여러 업체가 브랜치만 바꿔 함께 쓰므로, Claude Code 의 폴더 메모리에 남은 다른 업체 때의 짝 저장소·브랜치가
 * 지금 업체의 것으로 읽히지 않게 한다. 앱이 Claude 를 띄울 때마다 이 글을 파일로 써서 --append-system-prompt-file 로 넘긴다.
 */

/** 글 파일을 넘기는 옵션. 본문이 아니라 파일 경로를 넘긴다(셸 따옴표 문제를 피한다) */
export const CONTEXT_FILE_OPTION = '--append-system-prompt-file'
/** 사용자가 시스템 프롬프트를 직접 정하는 옵션. 명령어에 들어 있으면 앱이 글 파일을 붙이지 않는다. */
export const SYSTEM_PROMPT_OPTIONS: readonly string[] = ['--append-system-prompt', '--append-system-prompt-file', '--system-prompt', '--system-prompt-file']

/** 탭 툴팁과 + 메뉴에 보일 짧은 한 줄(경로는 늘어놓지 않는다) */
export const CONTEXT_ON_TEXT = '업체 정보 전달'
export const CONTEXT_OFF_TEXT = '업체 정보 전달 안 됨'

export interface ContextRepo {
  /** 저장소 폴더 */
  path: string
  /** 프로필에 적힌 브랜치. 없으면 '' */
  branch: string
  /** 지금 실제 브랜치. 분리된 HEAD 면 '', 모르면 null(또는 생략) */
  current?: string | null
}

export interface ClaudeContextInput {
  client: string
  backend: ContextRepo | null
  frontend: ContextRepo | null
  /** DB 덤프 폴더. 없으면 ''. 접속 계정·비밀번호는 받지 않는다(이 글에 넣지 않는다) */
  dbDumpDir: string
  /**
   * 세션을 시작할 때 먼저 이 환경을 알리라는 지시를 넣을지. Claude 탭은 true.
   * 화면 없이 도는 할 일 실행은 false(알리고 기다리면 맡긴 일을 하지 않는다)
   */
  announce: boolean
  /**
   * 이 업체의 옵시디언 업체 폴더. 폴더가 없으면(업체 폴더 루트 미설정 포함) null 또는 생략: 노트·작업기록 구역을 넣지 않는다.
   * 폴더는 있는데 노트가 없으면(files 가 비어 있으면) 작업기록 구역만 넣는다.
   */
  notes?: ContextNotes | null
}

/** 탭 툴팁에 보일 짧은 한 줄 */
export const NOTES_ON_TEXT = '업체 노트 연결'
/** 노트 폴더 안에서 Claude 가 작업 기록을 쌓는 폴더 이름. 노트 폴더에서 유일하게 써도 되는 곳이다 */
export const WORK_LOG_DIR = '작업기록'
/** 글에 늘어놓는 노트 파일 수의 상한 */
export const NOTE_LIST_LIMIT = 50

export interface ContextNotes {
  /** 노트 폴더(절대 경로). --add-dir 로도 붙인다 */
  dir: string
  /** 노트 파일(.md)의 상대 경로. 작업기록 폴더의 파일은 들어 있지 않다 */
  files: string[]
  /** 작업기록 폴더(절대 경로). 아직 없을 수 있다 */
  logDir: string
  /** 작업기록 폴더의 파일 수 */
  logCount: number
  /** 가장 최근 작업기록의 날짜(YYYY-MM-DD). 없으면 '' */
  logLatest: string
}

/** 노트 구역(읽을 노트가 있을 때만). 노트 본문은 넣지 않는다(경로와 목록만) */
function noteLines(notes: ContextNotes, announce: boolean): string[] {
  if (notes.files.length === 0) return []
  const shown = notes.files.slice(0, NOTE_LIST_LIMIT)
  const more = notes.files.length - shown.length
  return [
    '## 업체 노트',
    '',
    `- 노트 폴더: ${oneLine(notes.dir)} (--add-dir 로 붙어 있다)`,
    `- 노트 파일 ${notes.files.length}개:`,
    ...shown.map((f) => `  - ${oneLine(f)}`),
    ...(more > 0 ? [`  - 외 ${more}개`] : []),
    '',
    '노트를 쓰는 법:',
    '- 이 폴더는 이 업체의 업무 노트(요구 사항, 커스터마이징 내역, 환경, 과거 이슈)다. 이 업체에 고유한 배경·이유·이력이 필요한 질문이나 작업이면 추측하거나 폴더 메모리를 쓰기 전에 먼저 여기서 찾아 읽는다.',
    `- 읽기 전용이다. 사용자가 명시적으로 시키지 않는 한 이 폴더의 파일을 만들거나 고치거나 지우지 않는다. 유일한 예외는 아래의 ${WORK_LOG_DIR} 폴더다.`,
    `- 세션을 시작할 때 전부 읽지는 않는다. 필요할 때 읽는다.${announce ? ` 시작 보고에는 "업체 노트 ${notes.files.length}개 연결됨" 한 줄만 더한다.` : ''}`,
    '- 노트에서 본 비밀번호·접속 계정을 답이나 명령줄에 그대로 옮기지 않는다.',
    ''
  ]
}

/** 작업기록의 틀. 옵시디언에서 보기 좋게 고정한 모양이며, 글에 그대로 실어 Claude 가 이대로 쓰게 한다 */
export function workLogTemplate(client: string): { head: string[]; entry: string[] } {
  return {
    head: [`# YYYY-MM-DD ${WORK_LOG_DIR} · ${oneLine(client)}`, '', '---', ''],
    entry: [
      '## HH:MM 한 줄 제목',
      '',
      '| 항목 | 내용 |',
      '| --- | --- |',
      '| 구분 | 기능 추가 |',
      '| 저장소 | 백엔드 · 프론트엔드 |',
      '| 브랜치 | (백엔드 브랜치) / (프론트엔드 브랜치) |',
      '| 커밋 | abc1234 |',
      '',
      '**요청**',
      '- (사용자가 시킨 것 한두 줄)',
      '',
      '**한 일**',
      '- `src/…/파일` — 무엇을 왜 바꿨는지',
      '',
      '**결과**',
      '- (확인한 것, 테스트 결과)',
      '',
      '**남은 일**',
      '- [ ] (있을 때만)',
      '',
      '> [!note] 알게 된 것',
      '> (이 업체 고유의 사실이 있을 때만)',
      '',
      '---',
      ''
    ]
  }
}

/** 작업기록 구역: 작업을 마칠 때마다 Claude 가 그날 파일에 덧붙이게 한다(앱은 쓰지 않는다) */
function workLogLines(client: string, notes: ContextNotes, announce: boolean): string[] {
  const t = workLogTemplate(client)
  const state = notes.logCount === 0 ? '아직 없음' : `파일 ${notes.logCount}개${notes.logLatest === '' ? '' : `, 가장 최근 ${oneLine(notes.logLatest)}`}`
  return [
    `## ${WORK_LOG_DIR}`,
    '',
    `- 기록 폴더: ${oneLine(notes.logDir)} (${state})`,
    '- 파일: 작업한 날(로컬 시간)의 YYYY-MM-DD.md. 폴더나 파일이 없으면 만든다.',
    '',
    '기록하는 법:',
    '- 사용자가 시킨 작업 하나(코드 수정, 조사, 설정 변경 등)를 마칠 때마다 그날 파일의 끝에 항목 하나를 덧붙인다. 이미 적힌 내용은 고치거나 지우지 않는다.',
    `- 단순 질문, 잡담, 환경 확인${announce ? '(세션 시작 보고 포함)' : ''}은 기록하지 않는다.`,
    '- 비밀번호·접속 계정·토큰은 적지 않는다.',
    '- 기록은 조용히 하고, 답에는 "작업기록에 남겼습니다" 한 줄만 더한다.',
    `- 업체 폴더(${oneLine(notes.dir)})에서 쓰거나 고쳐도 되는 곳은 이 ${WORK_LOG_DIR} 폴더뿐이다. 다른 노트와 파일은 건드리지 않는다.`,
    `- 이 업체의 과거 작업이 궁금하면 ${WORK_LOG_DIR} 을 먼저 찾아본다.`,
    '',
    '기록의 틀(이 모양 그대로 쓴다):',
    '- 그날 파일을 처음 만들 때만 맨 위에 머리말을 쓴다. 그 뒤로는 항목만 덧붙인다.',
    '- 구분은 기능 추가 / 버그 수정 / 조사 / 설정 / 배포·빌드 / 기타 가운데 하나.',
    '- 해당 없는 칸(커밋 없음 등)은 – 로 채운다. "남은 일"과 "알게 된 것"은 없으면 구역째 뺀다.',
    '- 파일 경로는 백틱으로 감싸고, 시각은 24시간 HH:MM, 항목 끝에는 구분선(---)을 둔다.',
    '',
    '머리말:',
    '',
    '```markdown',
    ...t.head,
    '```',
    '',
    '항목:',
    '',
    '```markdown',
    ...t.entry,
    '```',
    ''
  ]
}

/** 한 줄에 들어갈 값: 제어 문자(줄바꿈 포함)는 빈칸으로 */
function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
}

function branchText(repo: ContextRepo): string {
  const wanted = oneLine(repo.branch)
  const current = repo.current === undefined || repo.current === null ? null : oneLine(repo.current)
  if (current === null) return wanted === '' ? '브랜치 정보 없음' : `브랜치 ${wanted}`
  const now = current === '' ? '브랜치 없음(분리된 HEAD)' : current
  if (wanted === '') return current === '' ? now : `지금 실제 브랜치 ${now}`
  if (wanted === current) return `브랜치 ${wanted}`
  return `프로필 브랜치 ${wanted}, 지금 실제 브랜치 ${now} — 서로 다르다. 프로필과 실제가 어긋나 있음을 사용자에게 알린다`
}

function repoLine(label: string, repo: ContextRepo | null): string {
  const path = repo ? oneLine(repo.path) : ''
  if (!repo || path === '') return `- ${label}: 없음(이 업체에 등록되지 않았다)`
  return `- ${label}: ${path} (${branchText(repo)})`
}

/** 업체의 작업 환경을 알리는 글. 비밀(비밀번호, 접속 계정)은 받지도 쓰지도 않는다. */
export function claudeContextText(input: ClaudeContextInput): string {
  const client = oneLine(input.client)
  const db = oneLine(input.dbDumpDir)
  return [
    `# KIRI IDE 작업 환경: ${client}`,
    '',
    `이 세션은 KIRI IDE 가 "${client}" 업체 환경으로 연 것이다. 이 세션의 업체·저장소·브랜치·DB 는 오직 이 글이 정한다.`,
    '',
    `- 업체: ${client}`,
    repoLine('백엔드', input.backend),
    repoLine('프론트엔드', input.frontend),
    ...(db === '' ? [] : [`- DB 덤프 폴더: ${db}`]),
    '',
    '반드시 지킬 것:',
    `- 같은 저장소 폴더를 여러 업체가 브랜치만 바꿔 함께 쓴다. 폴더 메모리·CLAUDE.md·이전 대화에 다른 짝 저장소(프론트엔드/백엔드), 브랜치, DB 가 적혀 있어도 그것은 "${client}" 업체의 것이 아니다. 사용하지도 언급하지도 않는다. 이 글과 다르다는 사실만 한 줄로 알린다.`,
    '- 작업 대상 저장소는 위에 적힌 폴더뿐이다. 프론트엔드는 위에 적힌 폴더(백엔드에서 시작했다면 --add-dir 로 붙은 폴더) 하나뿐이고, 메모리에 적힌 다른 경로를 열거나 고치지 않는다.',
    ...(input.announce
      ? ['- 세션을 시작하면 먼저 이 환경(업체, 백엔드 폴더와 브랜치, 프론트엔드 폴더와 브랜치)을 3~4줄로 알려 주고, 다른 일은 하지 말고 사용자의 지시를 기다린다. 메모리와 다른 점이 있으면 그것도 한 줄로 알린다.']
      : []),
    `- 업체에 딸린 사실(짝 저장소, 브랜치, DB)을 폴더 메모리에 새로 저장할 때는 어느 업체의 것인지("${client}") 함께 적는다.`,
    '',
    ...(input.notes ? [...noteLines(input.notes, input.announce), ...workLogLines(client, input.notes, input.announce)] : [])
  ].join('\n')
}
