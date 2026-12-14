import { beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listClientNotes } from '../src/main/clientNotes'
import { contextFilePath, createClaudeContextWriter } from '../src/main/claudeContextFile'
import { ProfileStore } from '../src/main/profileStore'
import { NOTE_LIST_LIMIT, NOTES_ON_TEXT, claudeContextText, workLogTemplate, type ContextNotes } from '../src/shared/claudeContext'
import { claudeTabLine } from '../src/shared/claudeAccount'
import { addDirsFor, claudeCommandLine, tabTooltip } from '../src/shared/terminal'
import { planTodoLaunch } from '../src/shared/todo'
import type { ClientProfile } from '../src/shared/client'

// 옵시디언 업체 폴더 흉내는 모두 임시 폴더에 만든다(실제 노트 폴더는 읽지도 쓰지도 않는다)
const SID = '11111111-2222-4333-8444-555555555555'
const profile: ClientProfile = {
  backend: { path: 'C:\\work\\shared-be', branch: 'client-a', command: 'npm run dev', cwd: '.', url: '' },
  frontend: { path: 'C:\\work\\a-fe', branch: 'client-a-fe', command: 'npm run dev', cwd: '.', url: '' },
  favorite: false
}
const PROFILE_TEXT = '---\nbackend:\n  path: C:\\work\\shared-be\n  branch: client-a\n  command: npm run dev\nfavorite: false\n---\n## 메모\n'

let root: string
let clientsDir: string
function note(client: string, rel: string, text = '# 노트\n'): void {
  const file = join(clientsDir, client, rel)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kiri-notes-'))
  clientsDir = join(root, 'clients')
  mkdirSync(clientsDir)
})

describe('listClientNotes', () => {
  it('업체 폴더의 노트(.md)를 상대 경로로 모은다. 프로필 파일, 점 폴더, 다른 종류의 파일은 뺀다', () => {
    note('A업체', 'A업체_개발환경.md', PROFILE_TEXT)
    note('A업체', 'A업체_기획및요구사항.md')
    note('A업체', '이슈\\2026 로그인 오류.md')
    note('A업체', '.obsidian\\설정.md')
    note('A업체', '첨부\\화면.png', 'x')
    const notes = listClientNotes(clientsDir, 'A업체')
    expect(notes).toEqual({
      dir: join(clientsDir, 'A업체'), files: ['A업체_기획및요구사항.md', '이슈\\2026 로그인 오류.md'],
      logDir: join(clientsDir, 'A업체', '작업기록'), logCount: 0, logLatest: ''
    })
  })
  it('작업기록의 날짜 파일은 늘어놓지 않고 개수와 가장 최근 날짜만 센다', () => {
    note('A업체', '요구사항.md')
    for (const d of ['2026-11-30', '2026-12-04', '2026-12-01']) note('A업체', `작업기록\\${d}.md`)
    note('A업체', '작업기록\\메모.md')
    expect(listClientNotes(clientsDir, 'A업체')).toMatchObject({ files: ['요구사항.md'], logCount: 4, logLatest: '2026-12-04' })
  })
  it('노트가 없는 업체(프로필 파일만 있는 폴더)도 작업기록 위치는 같은 업체 폴더 아래다', () => {
    note('B업체', 'B업체_개발환경.md', PROFILE_TEXT)
    expect(listClientNotes(clientsDir, 'B업체')).toEqual({ dir: join(clientsDir, 'B업체'), files: [], logDir: join(clientsDir, 'B업체', '작업기록'), logCount: 0, logLatest: '' })
    // 첫 기록이 생긴 뒤에는 그 기록이 잡힌다
    note('B업체', '작업기록\\2026-12-04.md')
    expect(listClientNotes(clientsDir, 'B업체')).toMatchObject({ files: [], logCount: 1, logLatest: '2026-12-04' })
  })
  it('업체 폴더 루트가 설정되지 않았거나 폴더가 없거나 이름이 루트 밖을 가리키면 null', () => {
    note('A업체', '요구사항.md')
    expect(listClientNotes('', 'A업체')).toBeNull()
    expect(listClientNotes(clientsDir, '없는업체')).toBeNull()
    expect(listClientNotes(clientsDir, '')).toBeNull()
    expect(listClientNotes(clientsDir, '..')).toBeNull()
    expect(listClientNotes(join(clientsDir, 'A업체'), '..\\A업체')).toBeNull()
  })
  it('목록을 읽기만 한다: 폴더에 아무것도 만들지 않는다', () => {
    note('A업체', '요구사항.md')
    listClientNotes(clientsDir, 'A업체')
    expect(readdirSync(join(clientsDir, 'A업체'))).toEqual(['요구사항.md'])
  })
})

describe('업체를 지워도 작업기록은 남는다', () => {
  // 휴지통 흉내: 받은 경로를 실제로 지운다
  const trash = async (path: string): Promise<void> => rmSync(path, { recursive: true, force: true })
  it('업체 삭제(등록 해제)는 프로필 파일만 지우고 작업기록과 노트는 그대로 둔다', async () => {
    const store = new ProfileStore(() => ({ clientsDir, dataDir: join(root, 'data') }), trash)
    note('A업체', 'A업체_개발환경.md', PROFILE_TEXT)
    note('A업체', '요구사항.md')
    note('A업체', '작업기록\\2026-12-04.md', '# 2026-12-04 작업기록 · A업체\n')
    // 노트 없이 작업기록만 쌓인 업체
    note('B업체', 'B업체_개발환경.md', PROFILE_TEXT)
    note('B업체', '작업기록\\2026-12-03.md', '기록')
    await store.unregister('A업체')
    await store.unregister('B업체')
    expect(existsSync(join(clientsDir, 'A업체', 'A업체_개발환경.md'))).toBe(false)
    expect(readFileSync(join(clientsDir, 'A업체', '작업기록', '2026-12-04.md'), 'utf8')).toBe('# 2026-12-04 작업기록 · A업체\n')
    expect(existsSync(join(clientsDir, 'A업체', '요구사항.md'))).toBe(true)
    expect(readFileSync(join(clientsDir, 'B업체', '작업기록', '2026-12-03.md'), 'utf8')).toBe('기록')
  })
  it('작업기록 폴더가 생겨도 업체 목록에 중복이나 새 업체가 생기지 않고 상태도 그대로다', () => {
    const store = new ProfileStore(() => ({ clientsDir, dataDir: join(root, 'data') }), trash)
    note('A업체', 'A업체_개발환경.md', PROFILE_TEXT)
    const before = store.list().map((c) => [c.name, c.status])
    note('A업체', '작업기록\\2026-12-04.md')
    expect(store.list().map((c) => [c.name, c.status])).toEqual(before)
    expect(before).toEqual([['A업체', 'registered']])
  })
})

describe('업체 정보 글의 노트·작업기록 구역', () => {
  const base = { client: 'A업체', backend: { path: 'C:\\work\\shared-be', branch: 'client-a' }, frontend: null, dbDumpDir: '', announce: true }
  const notes: ContextNotes = { dir: 'D:\\vault\\업체\\A업체', files: ['요구사항.md', '이슈\\로그인.md'], logDir: 'D:\\vault\\업체\\A업체\\작업기록', logCount: 3, logLatest: '2026-12-04' }

  it('연결된 폴더가 없는 업체의 글은 예전과 같다(노트·작업기록 구역 없음)', () => {
    const plain = claudeContextText(base)
    expect(claudeContextText({ ...base, notes: null })).toBe(plain)
    expect(plain).not.toContain('업체 노트')
    expect(plain).not.toContain('작업기록')
  })
  it('노트 구역: 폴더 경로, 파일 목록, 먼저 찾아 읽으라는 지시, 읽기 전용과 그 예외, 비밀 주의', () => {
    const text = claudeContextText({ ...base, notes })
    expect(text).toContain('## 업체 노트')
    expect(text).toContain('- 노트 폴더: D:\\vault\\업체\\A업체 (--add-dir 로 붙어 있다)')
    expect(text).toContain('- 노트 파일 2개:\n  - 요구사항.md\n  - 이슈\\로그인.md\n')
    expect(text).toContain('추측하거나 폴더 메모리를 쓰기 전에 먼저 여기서 찾아 읽는다')
    expect(text).toContain('읽기 전용이다. 사용자가 명시적으로 시키지 않는 한 이 폴더의 파일을 만들거나 고치거나 지우지 않는다. 유일한 예외는 아래의 작업기록 폴더다.')
    expect(text).toContain('시작 보고에는 "업체 노트 2개 연결됨" 한 줄만 더한다.')
    expect(text).toContain('노트에서 본 비밀번호·접속 계정을 답이나 명령줄에 그대로 옮기지 않는다.')
    // 화면 없는 할 일 실행에는 시작 보고 지시가 없다
    const todo = claudeContextText({ ...base, announce: false, notes })
    expect(todo).toContain('## 업체 노트')
    expect(todo).not.toContain('연결됨')
    expect(todo).toContain('## 작업기록')
  })
  it('노트 목록은 상한까지만 늘어놓고 나머지는 개수로 줄인다', () => {
    const many = Array.from({ length: NOTE_LIST_LIMIT + 7 }, (_, i) => `노트${String(i).padStart(3, '0')}.md`)
    const text = claudeContextText({ ...base, notes: { ...notes, files: many } })
    expect(text).toContain(`- 노트 파일 ${NOTE_LIST_LIMIT + 7}개:`)
    expect(text).toContain(`  - 노트${String(NOTE_LIST_LIMIT - 1).padStart(3, '0')}.md\n  - 외 7개\n`)
    expect(text).not.toContain(`노트${String(NOTE_LIST_LIMIT).padStart(3, '0')}.md`)
  })
  it('작업기록 구역: 절대 경로, 날짜 파일, 끝에 덧붙이기, 기록하지 않는 것, 쓸 수 있는 유일한 곳', () => {
    const text = claudeContextText({ ...base, notes })
    expect(text).toContain('- 기록 폴더: D:\\vault\\업체\\A업체\\작업기록 (파일 3개, 가장 최근 2026-12-04)')
    expect(text).toContain('작업한 날(로컬 시간)의 YYYY-MM-DD.md. 폴더나 파일이 없으면 만든다.')
    expect(text).toContain('마칠 때마다 그날 파일의 끝에 항목 하나를 덧붙인다. 이미 적힌 내용은 고치거나 지우지 않는다.')
    expect(text).toContain('단순 질문, 잡담, 환경 확인(세션 시작 보고 포함)은 기록하지 않는다.')
    expect(text).toContain('비밀번호·접속 계정·토큰은 적지 않는다.')
    expect(text).toContain('답에는 "작업기록에 남겼습니다" 한 줄만 더한다.')
    expect(text).toContain('업체 폴더(D:\\vault\\업체\\A업체)에서 쓰거나 고쳐도 되는 곳은 이 작업기록 폴더뿐이다. 다른 노트와 파일은 건드리지 않는다.')
    expect(text).toContain('과거 작업이 궁금하면 작업기록 을 먼저 찾아본다.')
    // 날짜 파일은 하나씩 늘어놓지 않는다
    expect(text).not.toContain('2026-12-04.md')
  })
  it('기록의 틀을 그대로 싣는다: 머리말, 표, 구역 이름, 구분 값, 빈 칸 규칙', () => {
    const text = claudeContextText({ ...base, notes })
    const t = workLogTemplate('A업체')
    expect(t.head[0]).toBe('# YYYY-MM-DD 작업기록 · A업체')
    expect(text).toContain(['```markdown', ...t.head, '```'].join('\n'))
    expect(text).toContain(['```markdown', ...t.entry, '```'].join('\n'))
    for (const part of ['## HH:MM 한 줄 제목', '| 항목 | 내용 |', '| --- | --- |', '| 구분 |', '| 저장소 |', '| 브랜치 |', '| 커밋 |', '**요청**', '**한 일**', '**결과**', '**남은 일**', '- [ ]', '> [!note] 알게 된 것']) {
      expect(t.entry.join('\n')).toContain(part)
    }
    expect(t.entry.at(-2)).toBe('---')
    expect(text).toContain('그날 파일을 처음 만들 때만 맨 위에 머리말을 쓴다. 그 뒤로는 항목만 덧붙인다.')
    expect(text).toContain('구분은 기능 추가 / 버그 수정 / 조사 / 설정 / 배포·빌드 / 기타 가운데 하나.')
    expect(text).toContain('해당 없는 칸(커밋 없음 등)은 – 로 채운다. "남은 일"과 "알게 된 것"은 없으면 구역째 뺀다.')
    expect(text).toContain('파일 경로는 백틱으로 감싸고, 시각은 24시간 HH:MM')
  })
  it('노트가 없는 업체: 노트 구역은 없고 작업기록 구역만 그 업체 이름의 폴더 아래로 들어간다', () => {
    const text = claudeContextText({ ...base, client: 'B업체', notes: { dir: 'D:\\vault\\업체\\B업체', files: [], logDir: 'D:\\vault\\업체\\B업체\\작업기록', logCount: 0, logLatest: '' } })
    expect(text).not.toContain('## 업체 노트')
    expect(text).not.toContain('연결됨')
    expect(text).toContain('## 작업기록')
    expect(text).toContain('- 기록 폴더: D:\\vault\\업체\\B업체\\작업기록 (아직 없음)')
    expect(text).toContain('# YYYY-MM-DD 작업기록 · B업체')
  })
  it('글 파일을 쓸 때 그 업체의 노트 폴더를 읽어 넣고, 노트 폴더 경로를 따로 알려 준다', async () => {
    note('A업체', '요구사항.md')
    note('A업체', '작업기록\\2026-12-04.md')
    const userData = join(root, 'userData')
    const write = createClaudeContextWriter({
      userData, profileOf: (c) => (c === 'A업체' || c === 'C업체' ? profile : null), currentBranch: async () => null,
      dumpDir: () => '', notesOf: (c) => listClientNotes(clientsDir, c)
    })
    const text = readFileSync(await write('A업체'), 'utf8')
    expect(text).toContain(`- 노트 폴더: ${join(clientsDir, 'A업체')}`)
    expect(text).toContain(`- 기록 폴더: ${join(clientsDir, 'A업체', '작업기록')} (파일 1개, 가장 최근 2026-12-04)`)
    expect(write.notesDir('A업체')).toBe(join(clientsDir, 'A업체'))
    // 할 일용 글에도 같은 기록 지시가 들어간다
    expect(readFileSync(await write('A업체', 'todo'), 'utf8')).toContain('## 작업기록')
    // 업체 폴더가 없는 업체와 등록되지 않은 업체는 붙이지 않는다
    expect(readFileSync(await write('C업체'), 'utf8')).not.toContain('작업기록')
    expect(write.notesDir('C업체')).toBe('')
    expect(write.notesDir('없는업체')).toBe('')
    expect(existsSync(contextFilePath(userData, '없는업체'))).toBe(false)
    // 노트 폴더를 알려 주지 않는 구성(notesOf 없음)은 예전과 같다
    const plain = createClaudeContextWriter({ userData, profileOf: () => profile, currentBranch: async () => null, dumpDir: () => '' })
    expect(plain.notesDir('A업체')).toBe('')
    expect(readFileSync(await plain('A업체'), 'utf8')).not.toContain('작업기록')
  })
})

describe('노트 폴더를 --add-dir 로 함께 붙인다', () => {
  const NOTES = 'D:\\my vault\\업체\\A업체'
  const opt = { addDir: 'C:\\w\\a fe', sessionId: SID, session: 'new' as const, settingsFile: '', contextFile: '', firstPrompt: false }

  it('다른 쪽 저장소와 노트 폴더 두 개를 각각 따옴표로 묶어 붙인다', () => {
    expect(claudeCommandLine('claude', 'powershell', ['C:\\w\\a fe', NOTES])).toBe(`claude --add-dir 'C:\\w\\a fe' --add-dir '${NOTES}'`)
    expect(claudeCommandLine('claude', 'cmd', ['C:\\w\\a fe', NOTES])).toBe(`claude --add-dir "C:\\w\\a fe" --add-dir "${NOTES}"`)
    expect(claudeTabLine('claude', 'cmd', { ...opt, notesDir: NOTES }))
      .toEqual({ line: `claude --add-dir "C:\\w\\a fe" --add-dir "${NOTES}" --session-id ${SID}`, sessionId: SID, usage: false, context: false, notes: true })
    // 이어 열 때도 같다
    expect(claudeTabLine('claude', 'powershell', { ...opt, session: 'resume', notesDir: NOTES }).line)
      .toBe(`claude --add-dir 'C:\\w\\a fe' --add-dir '${NOTES}' --resume ${SID}`)
  })
  it('노트 폴더만 있으면 그것만, 없으면 예전과 같다', () => {
    expect(claudeTabLine('claude', 'cmd', { ...opt, addDir: '', notesDir: NOTES })).toMatchObject({ line: `claude --add-dir "${NOTES}" --session-id ${SID}`, notes: true })
    expect(claudeTabLine('claude', 'cmd', opt)).toEqual({ line: `claude --add-dir "C:\\w\\a fe" --session-id ${SID}`, sessionId: SID, usage: false, context: false, notes: false })
    expect(claudeTabLine('claude', 'cmd', { ...opt, notesDir: '' }).line).toBe(claudeTabLine('claude', 'cmd', opt).line)
    expect(claudeCommandLine('claude', 'cmd', 'C:\\w\\a fe')).toBe('claude --add-dir "C:\\w\\a fe"')
    expect(claudeCommandLine('claude', 'cmd', ['', ''])).toBe('claude')
  })
  it('사용자가 명령어에 --add-dir 를 직접 넣었으면 노트 폴더도 붙이지 않는다', () => {
    const own = 'claude --add-dir C:\\mine'
    expect(claudeTabLine(own, 'cmd', { ...opt, notesDir: NOTES })).toMatchObject({ line: `${own} --session-id ${SID}`, notes: false })
    expect(addDirsFor(own, 'cmd', ['C:\\w\\a fe', NOTES])).toEqual([])
  })
  it('같은 폴더는 한 번만, 안전하게 묶을 수 없는 경로는 그 폴더만 뺀다', () => {
    expect(addDirsFor('claude', 'cmd', ['C:\\w\\fe', 'c:/w/fe/', NOTES])).toEqual(['C:\\w\\fe', NOTES])
    expect(claudeTabLine('claude', 'cmd', { ...opt, notesDir: 'D:\\100%\\A업체' })).toMatchObject({ line: `claude --add-dir "C:\\w\\a fe" --session-id ${SID}`, notes: false })
  })
  it('탭 툴팁에 "업체 노트 연결" 한 줄을 더한다', () => {
    const tab = { kind: 'claude' as const, title: 'Claude Code', where: 'backend' as const, addDir: '', cwd: 'C:\\be', context: true }
    expect(tabTooltip({ ...tab, notes: true })).toBe(`Claude Code · 백엔드\nC:\\be\n업체 정보 전달\n${NOTES_ON_TEXT}`)
    expect(tabTooltip({ ...tab, notes: false })).toBe('Claude Code · 백엔드\nC:\\be\n업체 정보 전달')
    expect(tabTooltip({ ...tab, kind: 'powershell', notes: true })).toBe('Claude Code · 백엔드\nC:\\be')
  })
  it('할 일 실행 계획도 두 폴더를 붙인다(실행 파일이면 인자 배열, 셸이면 따옴표)', () => {
    const exe = planTodoLaunch('claude', ['C:\\w\\a fe', NOTES], 'C:\\bin\\claude.exe', 'C:\\ctx\\A업체.todo.md')
    expect(exe).toMatchObject({ shell: false, args: ['-p', '--output-format', 'stream-json', '--verbose', '--add-dir', 'C:\\w\\a fe', '--add-dir', NOTES, '--append-system-prompt-file', 'C:\\ctx\\A업체.todo.md'], warnings: [] })
    const cmd = planTodoLaunch('claude', ['C:\\w\\a fe', NOTES], 'C:\\npm\\claude.cmd')
    expect(cmd).toMatchObject({ shell: true, commandLine: `claude -p --output-format stream-json --verbose --add-dir "C:\\w\\a fe" --add-dir "${NOTES}"`, warnings: [] })
    // 노트 폴더만, 하나도 없음, 예전처럼 문자열 하나
    expect(planTodoLaunch('claude', ['', NOTES], 'c.exe')).toMatchObject({ args: ['-p', '--output-format', 'stream-json', '--verbose', '--add-dir', NOTES] })
    expect(planTodoLaunch('claude', ['', ''], 'c.exe')).toMatchObject({ args: ['-p', '--output-format', 'stream-json', '--verbose'] })
    expect(planTodoLaunch('claude', 'C:\\w\\fe', 'c.exe')).toMatchObject({ args: ['-p', '--output-format', 'stream-json', '--verbose', '--add-dir', 'C:\\w\\fe'] })
    // 명령어에 --add-dir 가 이미 있으면 붙이지 않는다
    expect(planTodoLaunch('claude --add-dir C:\\mine', ['C:\\w\\fe', NOTES], 'c.exe')).toMatchObject({ args: ['--add-dir', 'C:\\mine', '-p', '--output-format', 'stream-json', '--verbose'] })
    // 셸에 안전하게 넣을 수 없는 폴더는 그 폴더만 빼고 알린다
    const bad = planTodoLaunch('claude', ['C:\\w\\fe', 'D:\\100%\\A업체'], '')
    expect(bad).toMatchObject({ commandLine: 'claude -p --output-format stream-json --verbose --add-dir "C:\\w\\fe"' })
    expect('warnings' in bad ? bad.warnings : []).toEqual(['폴더 경로를 명령줄에 안전하게 넣을 수 없어 --add-dir 를 붙이지 않았습니다: D:\\100%\\A업체'])
  })
})
