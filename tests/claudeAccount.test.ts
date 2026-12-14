import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import {
  CLAUDE_AUTH_CLIENT, DEFAULT_ACCOUNT_ID, accountEnv, accountHome, accountNameProblem, accountTabNotes, activeAccount, agoText, authArgs,
  authLoginInput, authOverrides, claudeTabLine, durationText, emailProblem, hasOwnSettings, limitActive, listAccounts, noteCommand, parseAuthStatus, switchNote,
  parseUsageRecord, pillLevel, pillText, planAccountHome, planAccountSwitch, planAuthLaunch, programPart, statusLineCommand, toStored, usageBar, usageBars,
  usageKind, usageLabel, usageLevel, usageOf, type ClaudeAccount, type PathKind,
  PROBE_MIN_INTERVAL_MS, USAGE_FRESH_MS, authSummary, isModelRejected, mergeUsage, parseRateLimitEvent, planLabel, probeArgs, probeWaitMs, usageIsOld,
  usageRecord, usageSlots, usageStatus, type UsageUpdate,
  NO_PERSIST_OPTION, USAGE_COMMAND, isOptionRejected, parseResetText, parseUsageText, replaceUsage, usageProbeArgs,
  CLAUDE_FIRST_PROMPT, hasOwnPrompt, hasOwnSystemPrompt
} from '../src/shared/claudeAccount'
import type { TerminalInfo } from '../src/shared/terminal'
import { DEFAULT_SETTINGS, deepMerge } from '../src/shared/settings'

const SID = '11111111-2222-4333-8444-555555555555'
const homeOf = (id: string): string => accountHome('C:\\ud', id)
const DEFAULT: ClaudeAccount = { id: 'default', name: '기본', kind: 'default', configDir: '' }
const WORK: ClaudeAccount = { id: 'acc-aaaaaa', name: '회사', kind: 'profile', configDir: homeOf('acc-aaaaaa') }

describe('계정 목록', () => {
  it('기본 계정은 항상 맨 앞에 있고 CLAUDE_CONFIG_DIR 를 갖지 않는다', () => {
    expect(listAccounts(undefined, '', homeOf)).toEqual([DEFAULT])
    expect(listAccounts([], '', homeOf)).toEqual([DEFAULT])
    expect(DEFAULT_SETTINGS.claude).toEqual({ accounts: [], activeAccount: 'default', collectUsage: true })
  })
  it('추가 계정의 폴더는 저장된 값을 믿지 않고 id 로 다시 정한다', () => {
    const list = listAccounts([{ id: 'acc-aaaaaa', name: ' 회사 ', configDir: 'C:\\Users\\x\\.claude' }], '', homeOf)
    expect(list[1]).toEqual({ id: 'acc-aaaaaa', name: '회사', kind: 'profile', configDir: 'C:\\ud\\claude-accounts\\acc-aaaaaa\\home' })
  })
  it('잘못된 항목과 겹치는 id 는 버리고, 기본 계정은 이름만 바꿀 수 있다', () => {
    const list = listAccounts([
      { id: 'default', name: '개인', configDir: 'C:\\x' }, { id: '..\\evil', name: 'x' }, { id: 'acc-aaaaaa', name: '' }, null, 'x',
      { id: 'acc-bbbbbb', name: '둘' }, { id: 'acc-bbbbbb', name: '또' }
    ], '', homeOf)
    expect(list.map((a) => `${a.id}:${a.name}:${a.kind}`)).toEqual(['default:개인:default', 'acc-bbbbbb:둘:profile'])
    expect(list[0].configDir).toBe('')
  })
  it('검증용 재정의가 있으면 기본 계정도 그 폴더를 받는다', () => {
    expect(listAccounts([], 'C:\\fake\\home', homeOf)[0].configDir).toBe('C:\\fake\\home')
  })
  it('현재 계정: 저장된 id 가 목록에 없으면 기본 계정', () => {
    const list = [DEFAULT, WORK]
    expect(activeAccount(list, 'acc-aaaaaa')).toBe(WORK)
    expect(activeAccount(list, 'acc-gone00')).toBe(DEFAULT)
    expect(activeAccount(list, undefined)).toBe(DEFAULT)
  })
  it('저장할 모양으로 바꾸고, 설정에 합쳐도 배열이 통째로 바뀐다', () => {
    const merged = deepMerge(DEFAULT_SETTINGS, { claude: { accounts: toStored([WORK]) } })
    expect(merged.claude).toEqual({ accounts: [{ id: 'acc-aaaaaa', name: '회사', configDir: WORK.configDir }], activeAccount: 'default', collectUsage: true })
  })
  it('계정 이름과 이메일을 검사한다', () => {
    expect(accountNameProblem('  ', [])).toContain('입력')
    expect(accountNameProblem('가'.repeat(31), [])).toContain('30자')
    expect(accountNameProblem('회사', ['기본', ' 회사 '])).toContain('이미')
    expect(accountNameProblem('회사 2', ['기본', '회사'])).toBe('')
    expect(emailProblem('')).toBe('')
    expect(emailProblem('dev@example.com')).toBe('')
    expect(emailProblem('dev+a.b@sub.example.co.kr')).toBe('')
    for (const bad of ['dev', 'dev@', 'dev@example', 'a b@example.com', 'dev@example.com; rm', 'dev"@example.com', '%USERNAME%@example.com', 'a@b.com&calc']) {
      expect(emailProblem(bad), bad).not.toBe('')
    }
  })
})

describe('accountEnv / authOverrides', () => {
  const env = { PATH: 'C:\\bin', CLAUDE_CONFIG_DIR: 'C:\\inherited', claude_config_dir: 'C:\\lower', KIRI_ORIG_STATUSLINE: 'old', ANTHROPIC_MODEL: 'm' }
  it('기본 계정이면 CLAUDE_CONFIG_DIR 를 넣지 않고 상속된 값도 뺀다', () => {
    expect(accountEnv(env, DEFAULT)).toEqual({ PATH: 'C:\\bin', ANTHROPIC_MODEL: 'm', KIRI_CLAUDE_ACCOUNT: 'default' })
  })
  it('추가 계정이면 그 계정 폴더를 넣고, 원래 상태 표시줄 명령이 있으면 함께 넘긴다', () => {
    expect(accountEnv(env, WORK, ' bash ~/.claude/statusline.sh ')).toEqual({
      PATH: 'C:\\bin', ANTHROPIC_MODEL: 'm', CLAUDE_CONFIG_DIR: WORK.configDir, KIRI_CLAUDE_ACCOUNT: 'acc-aaaaaa', KIRI_ORIG_STATUSLINE: ' bash ~/.claude/statusline.sh '
    })
    expect('KIRI_ORIG_STATUSLINE' in accountEnv(env, WORK, '  ')).toBe(false)
  })
  it('로그인보다 우선하는 환경 변수의 이름만 알린다', () => {
    expect(authOverrides({ PATH: 'x' })).toEqual([])
    expect(authOverrides({ ANTHROPIC_API_KEY: '', CLAUDE_CODE_OAUTH_TOKEN: undefined })).toEqual([])
    expect(authOverrides({ anthropic_api_key: 'k', CLAUDE_CODE_OAUTH_TOKEN: 't' })).toEqual(['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'])
  })
})

describe('planAccountHome', () => {
  const kinds = (map: Record<string, PathKind>) => (p: string): PathKind => map[p] ?? 'none'
  it('기본 폴더에 있는 것만 잇는다: 폴더는 정션, history.jsonl 은 하드 링크, 설정 파일은 복사', () => {
    const plan = planAccountHome('C:\\base\\', 'C:\\home', kinds({
      'C:\\base\\projects': 'dir', 'C:\\base\\plugins': 'dir', 'C:\\base\\history.jsonl': 'file', 'C:\\base\\settings.json': 'file',
      'C:\\base\\.credentials.json': 'file', 'C:\\base\\.claude.json': 'file', 'C:\\base\\sessions': 'dir'
    }))
    expect(plan.steps).toEqual([
      { op: 'junction', name: 'projects', from: 'C:\\base\\projects', to: 'C:\\home\\projects' },
      { op: 'junction', name: 'plugins', from: 'C:\\base\\plugins', to: 'C:\\home\\plugins' },
      { op: 'hardlink', name: 'history.jsonl', from: 'C:\\base\\history.jsonl', to: 'C:\\home\\history.jsonl' },
      { op: 'copy', name: 'settings.json', from: 'C:\\base\\settings.json', to: 'C:\\home\\settings.json' }
    ])
    expect(plan.projectsShared).toBe(true)
    expect(plan.missing).toContain('todos')
    expect(plan.missing).toContain('keybindings.json')
  })
  it('자격 증명과 계정별 항목은 어떤 경우에도 계획에 들어가지 않는다', () => {
    const all = kinds(new Proxy({}, { get: (_t, p) => (String(p).startsWith('C:\\base\\') ? (/\.\w+$/.test(String(p)) ? 'file' : 'dir') : 'none') }) as Record<string, PathKind>)
    const names = planAccountHome('C:\\base', 'C:\\home', all).steps.map((s) => s.name)
    for (const secret of ['.credentials.json', '.claude.json', 'sessions', 'cache', 'backups', 'telemetry']) expect(names).not.toContain(secret)
    expect(names).toContain('projects')
  })
  it('기본 폴더에 projects 가 없으면 만들지 않고 공유 없이 진행한다', () => {
    const plan = planAccountHome('C:\\base', 'C:\\home', kinds({ 'C:\\base\\skills': 'dir' }))
    expect(plan.steps.map((s) => s.name)).toEqual(['skills'])
    expect(plan.projectsShared).toBe(false)
    expect(plan.missing).toContain('projects')
  })
  it('종류가 다르거나 계정 폴더에 이미 있는 항목은 건드리지 않는다', () => {
    const plan = planAccountHome('C:\\base', 'C:\\home', kinds({
      'C:\\base\\projects': 'dir', 'C:\\home\\projects': 'dir', 'C:\\base\\todos': 'file', 'C:\\base\\history.jsonl': 'dir',
      'C:\\base\\settings.json': 'file', 'C:\\home\\settings.json': 'file'
    }))
    expect(plan.steps).toEqual([])
    expect(plan.existing).toEqual(['projects', 'settings.json'])
    expect(plan.projectsShared).toBe(true)
  })
})

describe('parseAuthStatus', () => {
  it('로그인된 JSON: 문서화된 칸과 있으면 쓰는 칸(이메일, 조직)', () => {
    const a = parseAuthStatus(JSON.stringify({
      loggedIn: true, authMethod: 'claude.ai', email: 'dev@example.com', orgName: '예시 조직', subscriptionType: 'max', loginExpiresAt: '2027-01-02T03:04:05.000Z'
    }), 0, 1000)
    expect(a).toEqual({
      state: 'in', authMethod: 'claude.ai', email: 'dev@example.com', org: '예시 조직', plan: 'Max',
      expiresAt: Date.parse('2027-01-02T03:04:05.000Z'), checkedAt: 1000, error: ''
    })
  })
  it('실제 `claude auth status` 의 모양: 로그인됨(종료 코드 0)과 로그인 안 됨(종료 코드 1)', () => {
    const logged = JSON.stringify({
      loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'dev@example.com', orgName: '예시 조직',
      subscriptionType: 'max', planTier: 'max_20x', loginExpiresAt: '2026-12-31T20:53:02.856Z'
    }, null, 2)
    const a = parseAuthStatus(logged, 0, 1000)
    expect(a).toEqual({
      state: 'in', authMethod: 'claude.ai', email: 'dev@example.com', org: '예시 조직', plan: 'Max 20x',
      expiresAt: Date.parse('2026-12-31T20:53:02.856Z'), checkedAt: 1000, error: ''
    })
    expect(authSummary(a)).toBe('로그인됨 · dev@example.com · Max 20x')
    const out = parseAuthStatus('{"loggedIn":false,"authMethod":"none","loginExpiresAt":null}', 1, 2000)
    expect(out).toEqual({ state: 'out', authMethod: 'none', email: '', org: '', plan: '', expiresAt: null, checkedAt: 2000, error: '' })
    expect(authSummary(out)).toBe('로그인 안 됨')
    expect(authSummary(null)).toBe('확인 전')
    expect(authSummary({ ...out, state: 'error', error: 'x' })).toBe('확인 실패')
    expect(authSummary({ ...a, email: '', plan: '' })).toBe('로그인됨')
  })
  it('구독 이름: 세부 등급이 있으면 그것을, 없으면 구독 종류를 읽기 좋게', () => {
    expect(planLabel('max', 'max_20x')).toBe('Max 20x')
    expect(planLabel('max', '')).toBe('Max')
    expect(planLabel('pro', ' ')).toBe('Pro')
    expect(planLabel('', 'max_5x')).toBe('Max 5x')
    expect(planLabel('', '')).toBe('')
  })
  it('이메일·조직이 없으면 비워 둔다', () => {
    const a = parseAuthStatus('{"authMethod":"claude.ai","configDirectory":"C:\\\\x","loginExpiresAt":1893456000}', 0, 5)
    expect(a).toMatchObject({ state: 'in', authMethod: 'claude.ai', email: '', org: '', expiresAt: 1893456000000 })
  })
  it('로그인 안 됨: 종료 코드 1 또는 loggedIn false', () => {
    expect(parseAuthStatus('{"loggedIn":false,"authMethod":"none"}', 1, 0).state).toBe('out')
    expect(parseAuthStatus('{"authMethod":"none"}', 1, 0).state).toBe('out')
    expect(parseAuthStatus('{"loggedIn":false}', 0, 0).state).toBe('out')
  })
  it('다른 모양도 관대하게 읽는다(중첩된 계정·조직, 앞뒤에 붙은 글)', () => {
    const a = parseAuthStatus('warning: x\n{"logged_in":true,"account":{"email":"dev@example.com"},"organization":{"name":"예시 조직"},"expiresAt":1893456000000}\n', 0, 0)
    expect(a).toMatchObject({ state: 'in', email: 'dev@example.com', org: '예시 조직', expiresAt: 1893456000000 })
  })
  it('JSON 이 아니면 종료 코드로만 판단한다', () => {
    expect(parseAuthStatus('Logged in as someone', 0, 0).state).toBe('in')
    expect(parseAuthStatus('Not logged in', 1, 0).state).toBe('out')
    expect(parseAuthStatus('', 3, 0)).toMatchObject({ state: 'error', error: '상태를 읽지 못했습니다(종료 코드 3).' })
    expect(parseAuthStatus('', null, 0)).toMatchObject({ state: 'error', error: '상태 확인이 끝나지 않았습니다.' })
    expect(parseAuthStatus('{"error":"boom"}', 2, 0)).toMatchObject({ state: 'error', error: 'boom' })
    expect(parseAuthStatus('[1,2]', 1, 0).state).toBe('out')
  })
})

describe('claudeTabLine', () => {
  const opt = { addDir: 'C:\\w\\fe app', sessionId: SID, session: 'new' as const, settingsFile: "C:\\ud it's\\claude-usage\\claude-settings.json", contextFile: '', firstPrompt: false }
  it('새 탭: --add-dir, --session-id, --settings 를 차례로 붙인다', () => {
    expect(claudeTabLine('claude --dangerously-skip-permissions', 'powershell', opt)).toEqual({
      line: `claude --dangerously-skip-permissions --add-dir 'C:\\w\\fe app' --session-id ${SID} --settings 'C:\\ud it''s\\claude-usage\\claude-settings.json'`,
      sessionId: SID, usage: true, context: false, notes: false
    })
    expect(claudeTabLine('claude', 'cmd', { ...opt, addDir: '' }).line).toBe(`claude --session-id ${SID} --settings "C:\\ud it's\\claude-usage\\claude-settings.json"`)
  })
  it('이어 열기: --resume <같은 ID>', () => {
    expect(claudeTabLine('claude', 'cmd', { ...opt, addDir: '', settingsFile: '', session: 'resume' })).toEqual({ line: `claude --resume ${SID}`, sessionId: SID, usage: false, context: false, notes: false })
  })
  it.each(['--session-id x', '--resume', '-r abc', '--continue', '-c', '--resume=abc'])('명령어에 %s 가 있으면 세션 ID 를 붙이지 않는다(이어 열기 불가)', (own) => {
    const r = claudeTabLine(`claude ${own}`, 'cmd', { ...opt, addDir: '', settingsFile: '' })
    expect(r).toEqual({ line: `claude ${own}`, sessionId: '', usage: false, context: false, notes: false })
  })
  it('명령어에 --settings 가 있으면 주입하지 않는다(사용량 수집 꺼짐)', () => {
    const r = claudeTabLine('claude --settings my.json', 'cmd', { ...opt, addDir: '' })
    expect(r).toEqual({ line: `claude --settings my.json --session-id ${SID}`, sessionId: SID, usage: false, context: false, notes: false })
    expect(hasOwnSettings('claude --settings=my.json')).toBe(true)
    expect(hasOwnSettings('claude --dangerously-skip-permissions')).toBe(false)
  })
  it('UUID 가 아닌 세션 ID, 안전하게 넣을 수 없는 경로는 붙이지 않는다', () => {
    expect(claudeTabLine('claude', 'cmd', { ...opt, addDir: '', sessionId: 'abc; calc', settingsFile: '' })).toEqual({ line: 'claude', sessionId: '', usage: false, context: false, notes: false })
    expect(claudeTabLine('claude', 'cmd', { ...opt, addDir: '', sessionId: '', settingsFile: 'C:\\100%\\s.json' })).toEqual({ line: 'claude', sessionId: '', usage: false, context: false, notes: false })
    expect(claudeTabLine('  ', 'cmd', opt)).toEqual({ line: '', sessionId: '', usage: false, context: false, notes: false })
  })
})

describe('claudeTabLine: 업체 정보 글과 첫 프롬프트', () => {
  const FILE = "C:\\ud it's\\claude-context\\A업체.md"
  const opt = { addDir: 'C:\\w\\fe', sessionId: SID, session: 'new' as const, settingsFile: 'C:\\ud\\s.json', contextFile: FILE, firstPrompt: false }
  it('글 파일을 --append-system-prompt-file 로 맨 뒤에 붙인다(셸에 맞는 따옴표)', () => {
    expect(claudeTabLine('claude', 'powershell', opt)).toEqual({
      line: `claude --add-dir 'C:\\w\\fe' --session-id ${SID} --settings 'C:\\ud\\s.json' --append-system-prompt-file 'C:\\ud it''s\\claude-context\\A업체.md'`,
      sessionId: SID, usage: true, context: true, notes: false
    })
    expect(claudeTabLine('claude', 'cmd', { ...opt, addDir: '', settingsFile: '' }))
      .toEqual({ line: `claude --session-id ${SID} --append-system-prompt-file "${FILE}"`, sessionId: SID, usage: false, context: true, notes: false })
  })
  it('이어 열 때도 글 파일은 붙인다', () => {
    expect(claudeTabLine('claude', 'cmd', { ...opt, addDir: '', settingsFile: '', session: 'resume' }).line)
      .toBe(`claude --resume ${SID} --append-system-prompt-file "${FILE}"`)
  })
  it.each(['--append-system-prompt "x y"', '--append-system-prompt-file my.md', '--system-prompt x', '--system-prompt-file=my.md'])(
    '명령어에 %s 가 있으면 붙이지 않는다', (own) => {
      const r = claudeTabLine(`claude ${own}`, 'cmd', { ...opt, addDir: '', settingsFile: '', firstPrompt: true })
      expect(r).toEqual({ line: `claude ${own} --session-id ${SID}`, sessionId: SID, usage: false, context: false, notes: false })
      expect(hasOwnSystemPrompt(`claude ${own}`)).toBe(true)
    })
  it('따옴표로 안전하게 넣을 수 없는 경로면 붙이지 않는다(첫 프롬프트도 붙지 않는다)', () => {
    const base = { ...opt, addDir: '', settingsFile: '', firstPrompt: true }
    expect(claudeTabLine('claude', 'cmd', { ...base, contextFile: 'C:\\100%\\a.md' })).toEqual({ line: `claude --session-id ${SID}`, sessionId: SID, usage: false, context: false, notes: false })
    expect(claudeTabLine('claude', 'powershell', { ...base, contextFile: 'C:\\a"b\\a.md' }).context).toBe(false)
    expect(claudeTabLine('claude', 'cmd', { ...base, contextFile: '' })).toEqual({ line: `claude --session-id ${SID}`, sessionId: SID, usage: false, context: false, notes: false })
    expect(hasOwnSystemPrompt('claude --dangerously-skip-permissions')).toBe(false)
  })
  it('첫 프롬프트는 셸 따옴표에 안전한 고정 한 줄이다', () => {
    expect(CLAUDE_FIRST_PROMPT).not.toMatch(/["'%$`\r\n\u2018\u2019]/)
    expect(CLAUDE_FIRST_PROMPT.trim()).toBe(CLAUDE_FIRST_PROMPT)
  })
  it('새 대화를 열 때 첫 프롬프트를 위치 인자로 맨 끝에 붙인다', () => {
    const base = { ...opt, addDir: '', settingsFile: '', firstPrompt: true }
    expect(claudeTabLine('claude --dangerously-skip-permissions', 'powershell', base).line)
      .toBe(`claude --dangerously-skip-permissions --session-id ${SID} --append-system-prompt-file 'C:\\ud it''s\\claude-context\\A업체.md' '${CLAUDE_FIRST_PROMPT}'`)
    expect(claudeTabLine('claude', 'cmd', base).line).toBe(`claude --session-id ${SID} --append-system-prompt-file "${FILE}" "${CLAUDE_FIRST_PROMPT}"`)
  })
  it('이어 열 때, 사용자가 세션을 정했을 때는 첫 프롬프트를 붙이지 않는다', () => {
    const base = { ...opt, addDir: '', settingsFile: '', firstPrompt: true }
    expect(claudeTabLine('claude', 'cmd', { ...base, session: 'resume' }).line).toBe(`claude --resume ${SID} --append-system-prompt-file "${FILE}"`)
    expect(claudeTabLine('claude', 'cmd', { ...base, firstPrompt: false }).line).toBe(`claude --session-id ${SID} --append-system-prompt-file "${FILE}"`)
    expect(claudeTabLine('claude --continue', 'cmd', base).line).toBe(`claude --continue --append-system-prompt-file "${FILE}"`)
  })
  it.each(['claude -p', 'claude --print --verbose', 'claude "버그를 고쳐 줘"', 'claude --dangerously-skip-permissions "버그를 고쳐 줘"', 'claude --model opus 고쳐줘', 'claude --model=opus 고쳐줘'])(
    '명령어에 프롬프트나 -p 가 이미 있으면(%s) 첫 프롬프트를 붙이지 않는다', (command) => {
      expect(hasOwnPrompt(command)).toBe(true)
      expect(claudeTabLine(command, 'cmd', { ...opt, addDir: '', settingsFile: '', firstPrompt: true }).line).not.toContain(CLAUDE_FIRST_PROMPT)
    })
  it.each(['claude', 'claude --dangerously-skip-permissions', 'claude --model opus --verbose', 'node "C:\\my tools\\cli.js" --add-dir C:\\x'])(
    '옵션과 그 값뿐이면(%s) 프롬프트가 없다고 본다', (command) => {
      expect(hasOwnPrompt(command)).toBe(false)
    })
})

describe('계정 명령', () => {
  it('명령어에서 프로그램 부분만 뽑는다', () => {
    expect(programPart('claude --dangerously-skip-permissions')).toBe('claude')
    expect(programPart('node "C:\\my dir\\fake.cjs" --fake-dir "C:\\x -y" -p')).toBe('node "C:\\my dir\\fake.cjs"')
    expect(programPart('"C:\\Program Files\\claude -x\\claude.exe" --verbose')).toBe('"C:\\Program Files\\claude -x\\claude.exe"')
    expect(programPart('  claude  ')).toBe('claude')
    expect(programPart('')).toBe('')
  })
  it('인자는 고정된 낱말이고, 이메일은 검사를 통과한 것만 붙는다', () => {
    expect(authArgs('status')).toEqual(['auth', 'status'])
    expect(authArgs('logout', 'dev@example.com')).toEqual(['auth', 'logout'])
    expect(authArgs('login', ' dev@example.com ')).toEqual(['auth', 'login', '--email', 'dev@example.com'])
    expect(authArgs('login', 'x@y.com & calc')).toEqual(['auth', 'login'])
  })
  it('.exe 는 인자 배열로, 그 밖에는 셸로(옵션은 빼고 프로그램 부분만 쓴다)', () => {
    expect(planAuthLaunch('claude --dangerously-skip-permissions', authArgs('status'), 'C:\\bin\\claude.exe'))
      .toEqual({ shell: false, file: 'C:\\bin\\claude.exe', args: ['auth', 'status'], commandLine: '' })
    expect(planAuthLaunch('node "C:\\a b\\fake.cjs" --fake-dir x', authArgs('logout'), 'C:\\n\\node.exe'))
      .toEqual({ shell: false, file: 'C:\\n\\node.exe', args: ['C:\\a b\\fake.cjs', 'auth', 'logout'], commandLine: '' })
    expect(planAuthLaunch('claude --verbose', authArgs('status'), 'C:\\npm\\claude.cmd'))
      .toEqual({ shell: true, file: '', args: [], commandLine: 'claude auth status' })
    expect(planAuthLaunch('  ', authArgs('status'), '')).toHaveProperty('error')
  })
  it('로그인 창이 입력할 내용: 끝나면 셸도 닫는다', () => {
    expect(authLoginInput('claude --dangerously-skip-permissions', 'powershell', '')).toBe('claude auth login; exit\r')
    expect(authLoginInput('claude', 'cmd', 'dev@example.com')).toBe('claude auth login --email dev@example.com & exit\r')
    expect(authLoginInput('', 'cmd', '')).toBe('')
  })
})

describe('사용량', () => {
  const now = Date.parse('2026-12-04T10:00:00Z')
  const sec = (ms: number): number => Math.floor(ms / 1000)
  it('상태 표시줄 기록을 읽는다(resets_at 은 Unix 초)', () => {
    const u = parseUsageRecord({ account: 'default', at: now, rate_limits: { five_hour: { used_percentage: 42.4, resets_at: sec(now) + 3600 }, seven_day: { used_percentage: 130 } } })
    expect(u).toEqual({ at: now, windows: [
      { key: 'five_hour', kind: 'five', label: '5시간', usedPercentage: 42.4, resetsAt: (sec(now) + 3600) * 1000, at: now, limited: false },
      { key: 'seven_day', kind: 'week', label: '주간', usedPercentage: 100, resetsAt: null, at: now, limited: false }
    ] })
  })
  it('창마다 받은 시각(at)과 한도 도달(limited)이 따로 있으면 그것을 쓰고, 전체 시각은 가장 늦은 것', () => {
    const u = parseUsageRecord({ at: now - 5000, rate_limits: { five_hour: { used_percentage: 1, at: now - 9000 }, seven_day: { used_percentage: 100, at: now, limited: true } } })
    expect(u?.at).toBe(now)
    expect(u?.windows.map((w) => [w.key, w.at, w.limited])).toEqual([['five_hour', now - 9000, false], ['seven_day', now, true]])
  })
  it('창은 서로 독립적으로 없을 수 있고, 쓸 값이 없으면 null', () => {
    expect(parseUsageRecord({ at: now, rate_limits: { seven_day: { used_percentage: 5 } } })).toMatchObject({ windows: [{ key: 'seven_day', usedPercentage: 5 }] })
    expect(parseUsageRecord({ at: now, rate_limits: {} })).toBeNull()
    expect(parseUsageRecord({ at: now })).toBeNull()
    expect(parseUsageRecord({ rate_limits: { five_hour: { used_percentage: 1 } } })).toBeNull()
    expect(parseUsageRecord('x')).toBeNull()
  })
  const week = (pct: number): ReturnType<typeof parseUsageRecord> => parseUsageRecord({ at: now, rate_limits: { seven_day: { used_percentage: pct } } })
  it('rate_limits 안의 창을 모두 받는다: 5시간, 주간, Fable, 그 밖의 창(키 이름순) 순서', () => {
    const u = parseUsageRecord({ at: now, rate_limits: {
      seven_day_sonnet: { used_percentage: 3 }, seven_day_fable: { used_percentage: 30, resets_at: sec(now) + 86400 }, seven_day: { used_percentage: 18 },
      seven_day_opus: { used_percentage: 9 }, five_hour: { used_percentage: 42 }, note: 'x', broken: { used_percentage: 'a' }, extra: null
    } })
    expect(u?.windows.map((w) => [w.key, w.kind, w.label, w.usedPercentage])).toEqual([
      ['five_hour', 'five', '5시간', 42], ['seven_day', 'week', '주간', 18], ['seven_day_fable', 'fable', 'Fable', 30],
      ['seven_day_opus', 'other', '주간 Opus', 9], ['seven_day_sonnet', 'other', '주간 Sonnet', 3]
    ])
    expect(usageOf(u, 'fable')).toMatchObject({ key: 'seven_day_fable', resetsAt: (sec(now) + 86400) * 1000 })
    expect(usageOf(week(1), 'fable')).toBeNull()
    expect(usageOf(null, 'five')).toBeNull()
    expect(usageBars(u, now).map((b) => b.label)).toEqual(['5시간', '주간', 'Fable', '주간 Opus', '주간 Sonnet'])
  })
  it('창 이름: 아는 창은 정해진 이름, 모르는 창은 키 이름을 읽기 좋게', () => {
    expect(['five_hour', 'seven_day', 'seven_day_fable', 'fable', 'Seven_Day_FABLE_5', 'seven_day_opus', 'other'].map(usageKind))
      .toEqual(['five', 'week', 'fable', 'fable', 'fable', 'other', 'other'])
    expect(usageLabel('five_hour')).toBe('5시간')
    expect(usageLabel('seven_day')).toBe('주간')
    expect(usageLabel('seven_day_fable')).toBe('Fable')
    expect(usageLabel('seven_day_opus')).toBe('주간 Opus')
    expect(usageLabel('seven_day_oauth_apps')).toBe('주간 Oauth Apps')
    expect(usageLabel('five_hour_sonnet')).toBe('5시간 Sonnet')
    expect(usageLabel('monthly-extra')).toBe('Monthly Extra')
    expect(usageLabel('__')).toBe('__')
  })
  it('상단 알약: 5시간·주간, Fable 값이 있으면 F 까지. 옛 값은 뺀다. 색은 가장 높은 단계', () => {
    const all = parseUsageRecord({ at: now, rate_limits: { five_hour: { used_percentage: 42 }, seven_day: { used_percentage: 18 }, seven_day_fable: { used_percentage: 91 }, seven_day_opus: { used_percentage: 99 } } })
    expect(pillText('기본', all, now)).toBe('기본 · 5h 42% · 주 18% · F 91%')
    expect(pillLevel(all, now)).toBe('err')
    const two = parseUsageRecord({ at: now, rate_limits: { five_hour: { used_percentage: 42 }, seven_day: { used_percentage: 71, resets_at: sec(now) - 10 } } })
    expect(pillText('기본', two, now)).toBe('기본 · 5h 42%')
    expect(pillLevel(two, now)).toBe('ok')
    expect(pillLevel(week(75), now)).toBe('warn')
    expect(pillLevel(null, now)).toBe('ok')
  })
  it('70% 이상 경고, 90% 이상 오류', () => {
    expect([0, 69, 70, 89, 90, 100].map(usageLevel)).toEqual(['ok', 'ok', 'warn', 'warn', 'err', 'err'])
  })
  it('남은 시간 문구', () => {
    expect(durationText(30_000)).toBe('1분 미만')
    expect(durationText(12 * 60000)).toBe('12분')
    expect(durationText(2 * 3600000)).toBe('2시간')
    expect(durationText(2 * 3600000 + 10 * 60000 + 59000)).toBe('2시간 10분')
    expect(durationText(3 * 86400000 + 5 * 3600000 + 60000)).toBe('3일 5시간')
    expect(durationText(-5)).toBe('1분 미만')
  })
  it('막대: 사용률, 색 단계, 초기화까지 남은 시간', () => {
    expect(usageBar('5시간', { usedPercentage: 71.6, resetsAt: now + 2 * 3600000 + 10 * 60000 }, now))
      .toEqual({ label: '5시간', pct: 72, level: 'warn', stale: false, text: '2시간 10분 뒤 초기화' })
    expect(usageBar('7일', { usedPercentage: 95, resetsAt: null }, now)).toEqual({ label: '7일', pct: 95, level: 'err', stale: false, text: '' })
    expect(usageBar('5시간', null, now)).toBeNull()
  })
  it('초기화 시각이 지났으면 흐리게 "초기화됨(마지막 값 n%)"', () => {
    expect(usageBar('5시간', { usedPercentage: 96, resetsAt: now - 1 }, now)).toEqual({ label: '5시간', pct: 96, level: 'ok', stale: true, text: '초기화됨(마지막 값 96%)' })
  })
  it('있는 창만 막대로 만든다', () => {
    expect(usageBars(null, now)).toEqual([])
    expect(usageBars(week(10), now).map((b) => [b.key, b.kind, b.label, b.pct])).toEqual([['seven_day', 'week', '주간', 10]])
  })
  it('마지막 확인 문구와 상단 알약', () => {
    expect(agoText(now - 20_000, now)).toBe('마지막 확인 방금')
    expect(agoText(now - 12 * 60000, now)).toBe('마지막 확인 12분 전')
    const usage = parseUsageRecord({ at: now, rate_limits: { five_hour: { used_percentage: 42.4, resets_at: sec(now) + 60 } } })
    expect(pillText('기본', usage, now)).toBe('기본 · 5h 42%')
    expect(pillText('기본', null, now)).toBe('기본')
    expect(pillText('회사', week(18), now)).toBe('회사 · 주 18%')
    expect(pillText('회사', usage, now + 120000)).toBe('회사')
  })
  it('한도에 도달한 창은 사용률과 무관하게 오류 단계로 "한도 도달"을 보인다', () => {
    expect(usageBar('주간', { usedPercentage: 40, resetsAt: now + 3600000, limited: true }, now)).toEqual({ label: '주간', pct: 40, level: 'err', stale: false, text: '한도 도달 · 1시간 뒤 초기화' })
    expect(usageBar('주간', { usedPercentage: 100, resetsAt: null, limited: true }, now)?.text).toBe('한도 도달')
    // 초기화 시각이 지났으면 옛 값이다
    expect(usageBar('주간', { usedPercentage: 100, resetsAt: now - 1, limited: true }, now)).toMatchObject({ stale: true, level: 'ok' })
  })
  it('자리: 5시간·주간·Fable 은 늘 이 순서로 있고 받지 못한 창은 비어 있다. 그 밖의 창은 뒤에', () => {
    expect(usageSlots(null, now)).toEqual([])
    // 주간 창 하나만 받은 경우(실제 화면 없는 실행에서 온 모양)
    expect(usageSlots(week(35), now).map((s) => [s.kind, s.label, s.row?.pct ?? null])).toEqual([['five', '5시간', null], ['week', '주간', 35], ['fable', 'Fable', null]])
    const all = parseUsageRecord({ at: now, rate_limits: { seven_day_opus: { used_percentage: 9 }, five_hour: { used_percentage: 42 }, seven_day_fable: { used_percentage: 30 }, seven_day: { used_percentage: 18 } } })
    expect(usageSlots(all, now).map((s) => [s.key, s.kind, s.row?.pct ?? null])).toEqual([
      ['five_hour', 'five', 42], ['seven_day', 'week', 18], ['seven_day_fable', 'fable', 30], ['seven_day_opus', 'other', 9]
    ])
    // 주간 창이 없고 모델별 창만 온 경우에도 자리는 그대로다
    const odd = parseUsageRecord({ at: now, rate_limits: { seven_day_opus: { used_percentage: 9 } } })
    expect(usageSlots(odd, now).map((s) => [s.kind, s.row === null])).toEqual([['five', true], ['week', true], ['fable', true], ['other', false]])
  })
  it('한도 도달 표시는 새 사용량 값이 오거나 5시간이 지나면 사라진다', () => {
    expect(limitActive(null, null, now)).toBe(false)
    expect(limitActive(now - 60000, null, now)).toBe(true)
    expect(limitActive(now - 60000, { at: now - 120000, windows: [] }, now)).toBe(true)
    expect(limitActive(now - 60000, { at: now - 1000, windows: [] }, now)).toBe(false)
    expect(limitActive(now - 5 * 3600000, null, now)).toBe(false)
  })
  it('상태 표시줄 명령: node 가 있으면 node "<슬래시 경로>", 없으면 실행 묶음', () => {
    expect(statusLineCommand(true, 'C:\\Users\\김 개발\\AppData\\kiri-ide\\claude-usage\\statusline.cjs', 'x.cmd'))
      .toBe('node "C:/Users/김 개발/AppData/kiri-ide/claude-usage/statusline.cjs"')
    expect(statusLineCommand(false, 'x.cjs', 'C:\\ud\\claude-usage\\statusline.cmd')).toBe('C:/ud/claude-usage/statusline.cmd')
    expect(statusLineCommand(false, 'x.cjs', 'C:\\u d\\statusline.cmd')).toBe('"C:/u d/statusline.cmd"')
    expect(statusLineCommand(true, 'C:\\a$b\\s.cjs', '')).toBe('')
    expect(statusLineCommand(true, 'C:\\100%\\s.cjs', '')).toBe('')
  })
})

describe('계정 전환 계획', () => {
  function tab(id: string, over: Partial<TerminalInfo> = {}): TerminalInfo {
    return {
      id, client: 'A업체', kind: 'claude', title: 'Claude Code', cwd: 'C:\\w', where: 'backend', addDir: '', state: 'running', exitCode: null, pid: 1,
      account: 'default', sessionId: SID, usage: true, context: true, notes: false, resumeFailed: false, ...over
    }
  }
  const tabs = [
    tab('t1'), tab('t2', { client: 'B업체' }), tab('t3', { sessionId: '' }), tab('t4', { kind: 'powershell', sessionId: '' }),
    tab('t5', { state: 'exited', pid: null }), tab('t6', { account: 'acc-aaaaaa' }), tab('t7', { client: CLAUDE_AUTH_CLIENT, kind: 'cmd' })
  ]
  it('모든 업체의 실행 중인 Claude 탭을 다시 열고, 세션 ID 를 모르는 탭은 그대로 둔다', () => {
    expect(planAccountSwitch(tabs, 'acc-aaaaaa')).toEqual({ reopen: ['t1', 't2'], fixed: ['t3'] })
  })
  it('이미 그 계정인 탭, 셸 탭, 끝난 탭, 로그인 창은 건드리지 않는다', () => {
    expect(planAccountSwitch(tabs, DEFAULT_ACCOUNT_ID)).toEqual({ reopen: ['t6'], fixed: [] })
    expect(planAccountSwitch([], 'default')).toEqual({ reopen: [], fixed: [] })
  })
  it('탭 툴팁: 계정 이름, 이어 열기 불가, 사용량 수집 꺼짐, 셸 탭의 예전 계정', () => {
    const accounts = [{ id: 'default', name: '기본' }, { id: 'acc-aaaaaa', name: '회사' }]
    expect(accountTabNotes(tab('a'), accounts, 'default')).toEqual(['계정: 기본'])
    expect(accountTabNotes(tab('a', { sessionId: '', usage: false }), accounts, 'acc-aaaaaa'))
      .toEqual(['계정: 기본 (현재 계정 아님)', '이어 열기 불가(명령어에 세션 옵션이 있습니다)', '사용량 수집 꺼짐'])
    expect(accountTabNotes(tab('a', { kind: 'cmd' }), accounts, 'default')).toEqual([])
    expect(accountTabNotes(tab('a', { kind: 'cmd' }), accounts, 'acc-aaaaaa')).toEqual(['환경은 예전 계정(기본)입니다. 새 탭부터 현재 계정이 적용됩니다.'])
  })
})

describe('사용량 이벤트(rate_limit_event)', () => {
  const now = Date.parse('2026-12-04T10:00:00Z')
  // 실제 Claude Code 가 화면 없는 실행(stream-json)에서 내보낸 한 줄 그대로
  const REAL = '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1796670000,"rateLimitType":"seven_day","overageStatus":"rejected","overageDisabledReason":"org_level_disabled","isUsingOverage":false,"unifiedWindows":{"seven_day":{"utilization":0.35,"resetsAt":1796670000,"status":"allowed"}}},"uuid":"…","session_id":"…","written_at":"2026-12-03T17:12:28.973Z"}'
  const event = (info: unknown): string => JSON.stringify({ type: 'rate_limit_event', rate_limit_info: info })
  const win = (key: string, pct: number, at: number, extra: Partial<UsageUpdate> = {}): UsageUpdate => ({ key, usedPercentage: pct, resetsAt: null, at, limited: false, ...extra })

  it('실제 출력 한 줄: utilization(0~1)은 퍼센트로, resetsAt(Unix 초)은 ms 로', () => {
    const e = parseRateLimitEvent(REAL, now)
    expect(e?.windows).toEqual([{ key: 'seven_day', usedPercentage: 35, resetsAt: 1796670000000, at: now, limited: false }])
    expect(e?.raw).toMatchObject({ rateLimitType: 'seven_day', unifiedWindows: { seven_day: { utilization: 0.35 } } })
    // 기존 표시와 그대로 맞물린다: 주간 창 하나
    const usage = mergeUsage(null, e?.windows ?? [])
    expect(usageBars(usage, now).map((b) => [b.key, b.kind, b.label, b.pct])).toEqual([['seven_day', 'week', '주간', 35]])
    expect(pillText('기본', usage, now)).toBe('기본 · 주 35%')
    // 이미 풀어 놓은 객체도 받는다
    expect(parseRateLimitEvent(JSON.parse(REAL), now)?.windows).toHaveLength(1)
  })
  it('unifiedWindows 의 창을 모두 받는다(5시간, 모델별 창 등)', () => {
    const e = parseRateLimitEvent(event({ status: 'allowed', rateLimitType: 'five_hour', unifiedWindows: {
      five_hour: { utilization: 0.421, resetsAt: 1796600000, status: 'allowed' }, seven_day: { utilization: 0.18, resetsAt: 1796670000 },
      seven_day_fable: { utilization: 1.4 }, broken: { status: 'allowed' }, text: 'x'
    } }), now)
    expect(e?.windows.map((w) => [w.key, Math.round(w.usedPercentage * 10) / 10, w.resetsAt, w.limited])).toEqual([
      ['five_hour', 42.1, 1796600000000, false], ['seven_day', 18, 1796670000000, false], ['seven_day_fable', 100, null, false]
    ])
    expect(mergeUsage(null, e?.windows ?? [])?.windows.map((w) => w.label)).toEqual(['5시간', '주간', 'Fable'])
  })
  it('unifiedWindows 가 없으면 rateLimitType + resetsAt(+ 최상위 utilization)으로 창 하나를 만든다', () => {
    expect(parseRateLimitEvent(event({ status: 'allowed', rateLimitType: 'five_hour', resetsAt: 1796600000, utilization: 0.5 }), now)?.windows)
      .toEqual([{ key: 'five_hour', usedPercentage: 50, resetsAt: 1796600000000, at: now, limited: false }])
    // 값이 없으면 지어내지 않는다(원본만 남는다)
    const none = parseRateLimitEvent(event({ status: 'allowed', rateLimitType: 'five_hour', resetsAt: 1796600000 }), now)
    expect(none?.windows).toEqual([])
    expect(none?.raw).toMatchObject({ rateLimitType: 'five_hour' })
  })
  it('status 가 rejected 면 한도 도달: 창의 상태든 이벤트 전체의 상태든', () => {
    const perWindow = parseRateLimitEvent(event({ status: 'allowed', rateLimitType: 'five_hour', unifiedWindows: { seven_day: { utilization: 1, status: 'rejected', resetsAt: 1796670000 } } }), now)
    expect(perWindow?.windows).toEqual([{ key: 'seven_day', usedPercentage: 100, resetsAt: 1796670000000, at: now, limited: true }])
    const whole = parseRateLimitEvent(event({ status: 'rejected', rateLimitType: 'seven_day', unifiedWindows: { seven_day: { utilization: 0.97, resetsAt: 1796670000 }, five_hour: { utilization: 0.2 } } }), now)
    expect(whole?.windows.map((w) => [w.key, w.limited])).toEqual([['seven_day', true], ['five_hour', false]])
    // 값 없이 한도 도달만 온 경우: 그 창은 100% 로 본다
    expect(parseRateLimitEvent(event({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1796600000 }), now)?.windows)
      .toEqual([{ key: 'five_hour', usedPercentage: 100, resetsAt: 1796600000000, at: now, limited: true }])
    expect(usageBars(mergeUsage(null, whole?.windows ?? []), now).map((b) => [b.label, b.level, b.text])).toEqual([['5시간', 'ok', ''], ['주간', 'err', expect.stringContaining('한도 도달')]])
  })
  it('사용량 이벤트가 아니거나 읽을 수 없으면 null, 모르는 모양은 창 없이 원본만', () => {
    expect(parseRateLimitEvent('{"type":"assistant","message":{"content":"rate_limit_event 라는 글"}}', now)).toBeNull()
    expect(parseRateLimitEvent('{"type":"result","result":"ok"}', now)).toBeNull()
    expect(parseRateLimitEvent('rate_limit_event {깨진 줄', now)).toBeNull()
    expect(parseRateLimitEvent('', now)).toBeNull()
    expect(parseRateLimitEvent(null, now)).toBeNull()
    expect(parseRateLimitEvent(['rate_limit_event'], now)).toBeNull()
    expect(parseRateLimitEvent('{"type":"rate_limit_event"}', now)).toEqual({ windows: [], raw: { type: 'rate_limit_event' } })
    expect(parseRateLimitEvent(event({ unifiedWindows: 'x', rateLimitType: 7 }), now)?.windows).toEqual([])
    expect(parseRateLimitEvent(event({ unifiedWindows: { seven_day: { utilization: 'many' } } }), now)?.windows).toEqual([])
  })
  it('창 단위 병합: 새로 받은 창은 덮어쓰고, 이번에 오지 않은 창은 이전 값을 그대로 둔다', () => {
    const first = mergeUsage(null, [win('five_hour', 42, now - 60000, { resetsAt: now + 3600000 }), win('seven_day', 18, now - 60000)])
    const next = mergeUsage(first, [win('seven_day', 35, now)])
    expect(next?.at).toBe(now)
    expect(next?.windows.map((w) => [w.key, w.usedPercentage, w.at, w.resetsAt])).toEqual([['five_hour', 42, now - 60000, now + 3600000], ['seven_day', 35, now, null]])
    // 여러 번 와도 순서대로 쌓인다(한 실행에서 이벤트가 여러 번, 매번 일부 창만)
    const third = mergeUsage(next, [win('seven_day_fable', 30, now + 10), win('five_hour', 43, now + 10)])
    expect(third?.windows.map((w) => [w.label, w.usedPercentage])).toEqual([['5시간', 43], ['주간', 35], ['Fable', 30]])
    expect(mergeUsage(null, [])).toBeNull()
    expect(mergeUsage(first, [])).toEqual(first)
  })
  it('같은 창은 더 늦게 받은 쪽이 이긴다(상태 표시줄과 이벤트가 뒤섞여 와도). 같은 값을 다시 넣어도 그대로다', () => {
    const fresh = mergeUsage(null, [win('seven_day', 35, now)])
    const stale = mergeUsage(fresh, [win('seven_day', 10, now - 1000), win('five_hour', 5, now - 1000)])
    expect(stale?.windows.map((w) => [w.key, w.usedPercentage])).toEqual([['five_hour', 5], ['seven_day', 35]])
    expect(stale?.at).toBe(now)
    expect(mergeUsage(stale, stale?.windows ?? [])).toEqual(stale)
  })
  it('초기화 시각이 지난 창은 지우지 않고 옛 값으로 남는다(화면이 흐리게 보인다)', () => {
    const old = mergeUsage(null, [win('five_hour', 96, now - 6 * 3600000, { resetsAt: now - 1000 })])
    const merged = mergeUsage(old, [win('seven_day', 35, now)])
    expect(usageBars(merged, now).map((b) => [b.label, b.stale, b.pct])).toEqual([['5시간', true, 96], ['주간', false, 35]])
    expect(pillText('기본', merged, now)).toBe('기본 · 주 35%')
  })
  it('기록 파일의 모양으로 썼다가 다시 읽으면 같은 값이다(상태 표시줄 스크립트의 파일과 같은 모양)', () => {
    const usage = mergeUsage(null, [win('five_hour', 42.5, now - 500, { resetsAt: 1796600000000 }), win('seven_day', 100, now, { limited: true })])
    if (!usage) throw new Error('usage')
    const record = usageRecord('acc-aaaaaa', usage, { any: 'raw' })
    expect(record).toEqual({
      account: 'acc-aaaaaa', at: now, raw: { any: 'raw' },
      rate_limits: { five_hour: { used_percentage: 42.5, resets_at: 1796600000, at: now - 500 }, seven_day: { used_percentage: 100, at: now, limited: true } }
    })
    expect(parseUsageRecord(JSON.parse(JSON.stringify(record)))).toEqual(usage)
  })
})

describe('사용량 확인 실행(probe)의 규칙', () => {
  const now = Date.parse('2026-12-04T10:00:00Z')
  it('인자: 화면 없이 한 번, 작은 모델로, 한 턴. 모델이 거부되면 모델 옵션 없이', () => {
    expect(probeArgs(true)).toEqual(['-p', '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--max-turns', '1'])
    expect(probeArgs(false)).toEqual(['-p', '--output-format', 'stream-json', '--verbose', '--max-turns', '1'])
    // 사용자의 명령어에서는 실행 파일만 가져온다(권한 건너뛰기 같은 옵션은 붙지 않는다)
    expect(planAuthLaunch('claude --dangerously-skip-permissions --model opus', probeArgs(true), 'C:\\bin\\claude.exe'))
      .toEqual({ shell: false, file: 'C:\\bin\\claude.exe', args: probeArgs(true), commandLine: '' })
    expect(planAuthLaunch('claude --dangerously-skip-permissions', probeArgs(false), 'C:\\npm\\claude.cmd'))
      .toMatchObject({ shell: true, commandLine: 'claude -p --output-format stream-json --verbose --max-turns 1' })
  })
  it('자동 확인의 조건: 저장된 사용량이 없거나 1분보다 오래됨', () => {
    const at = (ms: number): ReturnType<typeof mergeUsage> => mergeUsage(null, [{ key: 'seven_day', usedPercentage: 1, resetsAt: null, at: ms, limited: false }])
    expect(usageIsOld(null, now)).toBe(true)
    expect(usageIsOld(at(now - USAGE_FRESH_MS - 1), now)).toBe(true)
    expect(usageIsOld(at(now - USAGE_FRESH_MS), now)).toBe(false)
    expect(usageIsOld(at(now), now)).toBe(false)
    expect(USAGE_FRESH_MS).toBe(60000)
  })
  it('계정당 최소 간격 60초', () => {
    expect(PROBE_MIN_INTERVAL_MS).toBe(60000)
    expect(probeWaitMs(null, now)).toBe(0)
    expect(probeWaitMs(now - 10000, now)).toBe(50000)
    expect(probeWaitMs(now - 60000, now)).toBe(0)
  })
  it('모델을 받아들이지 않았다는 문구를 알아본다', () => {
    expect(isModelRejected("There's an issue with the selected model (haiku). It may not exist or you may not have access to it.")).toBe(true)
    expect(isModelRejected('error: invalid model: haiku')).toBe(true)
    expect(isModelRejected('Not logged in · Please run /login')).toBe(false)
    expect(isModelRejected("You've hit your usage limit")).toBe(false)
    expect(isModelRejected('')).toBe(false)
  })
  it('값이 없을 때의 상태: 확인 중 / 실패 / 없음', () => {
    const usage = mergeUsage(null, [{ key: 'seven_day', usedPercentage: 1, resetsAt: null, at: now, limited: false }])
    expect(usageStatus({ probing: true, usageError: 'x', usage: null })).toBe('checking')
    expect(usageStatus({ probing: false, usageError: '시간 초과', usage: null })).toBe('failed')
    expect(usageStatus({ probing: false, usageError: '', usage: null })).toBe('none')
    expect(usageStatus({ probing: false, usageError: '', usage })).toBe('ok')
  })
})

describe('`/usage` 출력 읽기', () => {
  // 서울 시간으로 12월 4일 19:00
  const now = Date.parse('2026-12-04T10:00:00Z')
  // 실제 Claude Code 2.1.335(구독 Max)가 화면 없는 실행에서 낸 출력 그대로
  const REAL = [
    'You are currently using your subscription to power your Claude Code usage',
    '',
    'Current week (all models): 38% used · resets Dec 8, 4am (Asia/Seoul)',
    'Current week (Fable): 39% used · resets Dec 8, 4am (Asia/Seoul)',
    '',
    "What's contributing to your usage?",
    'Approximate · sessions on this machine only · shares overlap',
    '',
    'Last 24h · 1566 requests · 10 sessions',
    '  91%  Review sessions active over many hours · whole sessions with requests in 8 or more separate hours'
  ].join('\n')

  it('인자: 화면 없이 한 번, 글 출력, 대화 기록을 남기지 않는다. 사용자의 옵션은 붙지 않는다', () => {
    expect(USAGE_COMMAND).toBe('/usage')
    expect(usageProbeArgs(true, true)).toEqual(['-p', '--model', 'haiku', '--max-turns', '1', '--no-session-persistence'])
    expect(usageProbeArgs(false, true)).toEqual(['-p', '--max-turns', '1', '--no-session-persistence'])
    expect(usageProbeArgs(true, false)).toEqual(['-p', '--model', 'haiku', '--max-turns', '1'])
    expect(planAuthLaunch('claude --dangerously-skip-permissions --model opus', usageProbeArgs(true, true), 'C:\\bin\\claude.exe'))
      .toEqual({ shell: false, file: 'C:\\bin\\claude.exe', args: usageProbeArgs(true, true), commandLine: '' })
    expect(isOptionRejected("error: unknown option '--no-session-persistence'", NO_PERSIST_OPTION)).toBe(true)
    expect(isOptionRejected("error: unknown option '--model'", NO_PERSIST_OPTION)).toBe(false)
    expect(isOptionRejected('Not logged in · Please run /login', NO_PERSIST_OPTION)).toBe(false)
  })

  it('실제 출력: 주간과 Fable 을 읽고 초기화 시각을 그 시간대 기준으로 바꾼다. 나머지 줄은 건너뛴다', () => {
    const r = parseUsageText(REAL, now)
    const resets = Date.parse('2026-12-07T19:00:00Z')
    expect(r.windows).toEqual([
      { key: 'seven_day', usedPercentage: 38, resetsAt: resets, at: now, limited: false },
      { key: 'seven_day_fable', usedPercentage: 39, resetsAt: resets, at: now, limited: false }
    ])
    expect([r.reason, r.raw, r.firstLine]).toEqual(['', REAL, 'You are currently using your subscription to power your Claude Code usage'])
    const usage = mergeUsage(null, r.windows)
    expect(usage?.windows.map((w) => [w.kind, w.label])).toEqual([['week', '주간'], ['fable', 'Fable']])
    // 5시간 자리는 값 없이 남고(–), 알약에는 주간과 Fable 이 나온다
    expect(usageSlots(usage, now).map((s) => [s.label, s.row?.pct ?? null, s.row?.text ?? null])).toEqual([['5시간', null, null], ['주간', 38, '3일 9시간 뒤 초기화'], ['Fable', 39, '3일 9시간 뒤 초기화']])
    expect(pillText('기본', usage, now)).toBe('기본 · 주 38% · F 39%')
  })

  it('세션(5시간) 줄, 괄호 없는 주간, 다른 모델 이름, 소수·대소문자·구분 글자·색 코드를 관대하게 읽는다', () => {
    const text = [
      '\u001b[1mCurrent session\u001b[0m: 12% used · resets 5pm (Asia/Seoul)',
      'current WEEK: 38.5% used | Resets Dec 8, 4:30am (Asia/Seoul)',
      '  Current week (Opus) : 7 % used - resets Dec 8, 4am (Asia/Seoul)',
      'Current week (Sonnet only): 100% used',
      'Current week (Fable): 39% used • resets Dec 8, 4am (Asia/Seoul)',
      // 같은 창이 또 나오면 처음 것을 쓴다
      'Current week (all models): 99% used',
      // 창 줄이 아닌 것
      '  64%  Current week of long sessions: 70% used in the last day',
      'Current month: 5% used', 'Current week (Fable): lots used', 'Current session: 12% remaining'
    ].join('\r\n')
    const r = parseUsageText(text, now)
    expect(r.windows.map((w) => [w.key, w.usedPercentage, w.resetsAt === null ? null : new Date(w.resetsAt).toISOString(), w.limited])).toEqual([
      // 오늘 17시(서울)는 이미 지났으므로 내일
      ['five_hour', 12, '2026-12-05T08:00:00.000Z', false],
      ['seven_day', 38.5, '2026-12-07T19:30:00.000Z', false],
      ['seven_day_opus', 7, '2026-12-07T19:00:00.000Z', false],
      ['seven_day_sonnet_only', 100, null, true],
      ['seven_day_fable', 39, '2026-12-07T19:00:00.000Z', false]
    ])
    expect(mergeUsage(null, r.windows)?.windows.map((w) => w.label)).toEqual(['5시간', '주간', 'Fable', '주간 Opus', '주간 Sonnet Only'])
  })

  it('초기화 시각 글: 월·일이 없으면 오늘(지났으면 내일), 연도는 올해(지난 날짜면 내년), 시간대가 없으면 로컬', () => {
    const iso = (text: string): string | null => {
      const ms = parseResetText(text, now)
      return ms === null ? null : new Date(ms).toISOString()
    }
    expect(iso('Dec 8, 4am (Asia/Seoul)')).toBe('2026-12-07T19:00:00.000Z')
    expect(iso('11pm (Asia/Seoul)')).toBe('2026-12-04T14:00:00.000Z')
    expect(iso('5pm (Asia/Seoul)')).toBe('2026-12-05T08:00:00.000Z')
    expect(iso('12am (UTC)')).toBe('2026-12-05T00:00:00.000Z')
    expect(iso('12pm (UTC)')).toBe('2026-12-04T12:00:00.000Z')
    expect(iso('23:30 (UTC)')).toBe('2026-12-04T23:30:00.000Z')
    expect(iso('December 8 at 4:05 PM (UTC)')).toBe('2026-12-08T16:05:00.000Z')
    // 해가 바뀌는 경우와 서머타임이 있는 시간대
    expect(iso('Jan 2, 4am (Asia/Seoul)')).toBe('2027-01-01T19:00:00.000Z')
    expect(iso('Jul 4, 9am (America/New_York)')).toBe('2027-07-04T13:00:00.000Z')
    expect(iso('Dec 20, 9am (America/New_York)')).toBe('2026-12-20T14:00:00.000Z')
    // 방금 지난 시각(하루 안)은 내년으로 넘기지 않는다(화면은 "초기화됨")
    expect(iso('Dec 4, 6pm (Asia/Seoul)')).toBe('2026-12-04T09:00:00.000Z')
    // 시간대가 없으면 이 PC 의 시간대
    expect(parseResetText('Dec 8, 4:30am', now)).toBe(new Date(2026, 11, 8, 4, 30).getTime())
    const local = parseResetText('4am', now)
    expect(local).toBeGreaterThan(now)
    expect(local === null ? null : [new Date(local).getHours(), new Date(local).getMinutes(), local - now <= 86400000]).toEqual([4, 0, true])
    // 읽지 못하는 글은 지어내지 않는다
    for (const bad of ['', 'in 3 hours', 'tomorrow', 'Dec 8', 'soon (Asia/Seoul)', '4am (Mars/Phobos)', '25:00', '13pm', '4:75am', 'Dec 8, 4am next week']) expect(parseResetText(bad, now)).toBeNull()
  })

  it('초기화 시각을 읽지 못하면 원문 글을 남겨 화면에 그대로 보이고, 기록 파일에도 남는다', () => {
    const r = parseUsageText('Current week (all models): 38% used · resets in about 3 days\nCurrent week (Fable): 39% used', now)
    expect(r.windows).toEqual([
      { key: 'seven_day', usedPercentage: 38, resetsAt: null, at: now, limited: false, resetsText: 'in about 3 days' },
      { key: 'seven_day_fable', usedPercentage: 39, resetsAt: null, at: now, limited: false }
    ])
    const usage = replaceUsage(null, r.windows, now)
    expect(usageBars(usage, now).map((b) => [b.label, b.text])).toEqual([['주간', 'in about 3 days 초기화'], ['Fable', '']])
    expect(usageBar('주간', { usedPercentage: 38, resetsAt: null, resetsText: 'Dec 8, 4am' }, now)?.text).toBe('Dec 8, 4am 초기화')
    expect(usageBar('주간', { usedPercentage: 100, resetsAt: null, resetsText: 'Dec 8, 4am', limited: true }, now)?.text).toBe('한도 도달 · Dec 8, 4am 초기화')
    const record = usageRecord('default', usage!, null)
    expect(record).toMatchObject({ full_at: now, rate_limits: { seven_day: { used_percentage: 38, resets_text: 'in about 3 days', at: now } } })
    expect(parseUsageRecord(record)).toEqual(usage)
  })

  it('창을 하나도 읽지 못하면 출력의 첫 줄을 사유로 남긴다. 출력 원문은 앞 2000자만 보존한다', () => {
    expect(parseUsageText('\n  Not logged in · Please run /login\n', now)).toMatchObject({ windows: [], reason: '사용량을 읽지 못했습니다: Not logged in · Please run /login' })
    expect(parseUsageText('', now)).toMatchObject({ windows: [], reason: '사용량을 읽지 못했습니다', firstLine: '', raw: '' })
    expect(parseUsageText(REAL.replace(/^Current.*$/gm, ''), now).reason).toBe('사용량을 읽지 못했습니다: You are currently using your subscription to power your Claude Code usage')
    const long = parseUsageText(`${'x'.repeat(5000)}\nCurrent week: 1% used`, now)
    expect([long.raw.length, long.windows.length]).toEqual([2000, 1])
    expect(parseUsageText('y'.repeat(900), now).reason.length).toBeLessThanOrEqual(301)
  })

  it('전체 그림으로 바꾸기: 이번 출력에 없는 창은 받은 시각보다 오래됐으면 지우고, 그 뒤에 받은 창은 둔다', () => {
    const w = (key: string, pct: number, at: number): UsageUpdate => ({ key, usedPercentage: pct, resetsAt: null, at, limited: false })
    const keys = (u: ReturnType<typeof mergeUsage>): (string | number)[][] => (u?.windows ?? []).map((x) => [x.key, x.usedPercentage])
    const prev = mergeUsage(null, [w('five_hour', 10, now - 5000), w('seven_day', 71, now - 5000), w('seven_day_opus', 3, now + 500)])
    const full = replaceUsage(prev, parseUsageText(REAL, now).windows, now)
    // 5시간(옛 값)은 사라지고, 그 뒤에 받은 Opus 창은 남는다
    expect(keys(full)).toEqual([['seven_day', 38], ['seven_day_fable', 39], ['seven_day_opus', 3]])
    expect(full?.fullAt).toBe(now)
    // 지워진 옛 값이 상태 표시줄 파일에서 되살아나지 않는다. 그 뒤에 새로 받은 값은 들어온다
    expect(keys(mergeUsage(full, [w('five_hour', 10, now - 5000)]))).toEqual([['seven_day', 38], ['seven_day_fable', 39], ['seven_day_opus', 3]])
    const later = mergeUsage(full, [w('five_hour', 55, now + 1000)])
    expect(keys(later)).toEqual([['five_hour', 55], ['seven_day', 38], ['seven_day_fable', 39], ['seven_day_opus', 3]])
    expect(later?.fullAt).toBe(now)
    // 같은 창이 더 늦게 온 값이면 전체 그림이 덮어쓰지 않는다
    expect(keys(replaceUsage(mergeUsage(null, [w('seven_day', 80, now + 10)]), [w('seven_day', 38, now)], now))).toEqual([['seven_day', 80]])
  })
})

describe('상태 표시줄 스크립트의 핵심(입력 → 기록할 객체)', () => {
  interface Script {
    buildRecord(input: unknown, account: string, now: number, prev: unknown): { account: string; at: number; rate_limits: Record<string, { used_percentage: number; resets_at?: number; at?: number }>; raw: unknown } | null
    recordFile(account: string): string
    defaultLine(input: unknown): string
    safeAccount(id: unknown): string
  }
  const script = createRequire(import.meta.url)('../resources/claude-statusline.cjs') as Script
  const input = { session_id: 's', model: { display_name: 'Opus' }, rate_limits: { five_hour: { used_percentage: 42, resets_at: 1893456000 }, seven_day: { used_percentage: 7.5, resets_at: 1893999999 } } }

  it('rate_limits 와 시각, 계정 id 만 기록한다(세션·모델 등은 버린다). 받은 rate_limits 원본도 그대로 남긴다', () => {
    expect(script.buildRecord(input, 'default', 1000, null)).toEqual({
      account: 'default', at: 1000,
      rate_limits: { five_hour: { used_percentage: 42, resets_at: 1893456000, at: 1000 }, seven_day: { used_percentage: 7.5, resets_at: 1893999999, at: 1000 } },
      raw: input.rate_limits
    })
    // 스크립트는 자기 파일에만 쓴다(메인이 병합해 쓰는 {계정 id}.json 과 다른 파일)
    expect(script.recordFile('default')).toBe('default.statusline.json')
    // 앱이 읽는 쪽과 맞물리는지
    const at = Date.parse('2026-12-04T10:00:00Z')
    expect(parseUsageRecord(script.buildRecord(input, 'default', at, null))).toMatchObject({ at, windows: [{ key: 'five_hour', usedPercentage: 42, resetsAt: 1893456000000 }, { key: 'seven_day' }] })
  })
  it('사용량이 없으면(구독이 아니거나 첫 응답 전) 기록하지 않는다', () => {
    expect(script.buildRecord({ model: { display_name: 'x' } }, 'default', 1, null)).toBeNull()
    expect(script.buildRecord({ rate_limits: {} }, 'default', 1, null)).toBeNull()
    expect(script.buildRecord({ rate_limits: { five_hour: { used_percentage: 'x' } } }, 'default', 1, null)).toBeNull()
    expect(script.buildRecord(null, 'default', 1, null)).toBeNull()
    expect(script.buildRecord('garbage', 'default', 1, null)).toBeNull()
  })
  it('이번에 없는 창은 지난 기록의 값과 받았던 시각을 그대로 둔다', () => {
    const prev = script.buildRecord(input, 'default', 1000, null)
    const next = script.buildRecord({ rate_limits: { five_hour: { used_percentage: 250 } } }, 'default', 2000, prev)
    expect(next).toEqual({
      account: 'default', at: 2000,
      rate_limits: { five_hour: { used_percentage: 100, at: 2000 }, seven_day: { used_percentage: 7.5, resets_at: 1893999999, at: 1000 } },
      raw: { five_hour: { used_percentage: 250 } }
    })
    // 창마다 시각이 없던 예전 기록이면 그 기록 전체의 시각을 쓴다
    const old = { account: 'default', at: 500, rate_limits: { seven_day: { used_percentage: 3 } } }
    expect(script.buildRecord({ rate_limits: { five_hour: { used_percentage: 1 } } }, 'default', 2000, old)?.rate_limits).toEqual({ five_hour: { used_percentage: 1, at: 2000 }, seven_day: { used_percentage: 3, at: 500 } })
    // 메인의 병합과 맞물린다: 지난 창이 더 새로 받은 값을 덮어쓰지 않는다
    const t = Date.parse('2026-12-04T10:00:00Z')
    const later = script.buildRecord({ rate_limits: { five_hour: { used_percentage: 99 } } }, 'default', t + 2000, script.buildRecord(input, 'default', t + 1000, null))
    const probed = mergeUsage(null, [{ key: 'seven_day', usedPercentage: 35, resetsAt: null, at: t + 1500, limited: false }])
    const merged = mergeUsage(probed, parseUsageRecord(later)?.windows ?? [])
    expect(merged?.windows.map((w) => [w.key, w.usedPercentage, w.at])).toEqual([['five_hour', 99, t + 2000], ['seven_day', 35, t + 1500]])
  })
  it('키 이름을 정해 두지 않고 창을 모두 기록한다(모델별 창 등)', () => {
    const limits = { five_hour: { used_percentage: 1 }, seven_day_fable: { used_percentage: 30, resets_at: 1893999999, extra: 'x' }, seven_day_opus: { used_percentage: 5 }, text: 'x', odd: { utilization: 3 } }
    const rec = script.buildRecord({ rate_limits: limits }, 'default', 1000, null)
    expect(rec?.rate_limits).toEqual({ five_hour: { used_percentage: 1, at: 1000 }, seven_day_fable: { used_percentage: 30, resets_at: 1893999999, at: 1000 }, seven_day_opus: { used_percentage: 5, at: 1000 } })
    expect(rec?.raw).toEqual(limits)
    // 다음에 Fable 창이 빠져도 지난 값은 남는다
    const next = script.buildRecord({ rate_limits: { five_hour: { used_percentage: 2 } } }, 'default', 2000, rec)
    expect(Object.keys(next?.rate_limits ?? {}).sort()).toEqual(['five_hour', 'seven_day_fable', 'seven_day_opus'])
    expect(parseUsageRecord(next)?.windows.map((w) => w.label)).toEqual(['5시간', 'Fable', '주간 Opus'])
  })
  it('계정 id 는 파일 이름으로 써도 되는 것만 받는다', () => {
    expect(script.safeAccount('acc-aaaaaa')).toBe('acc-aaaaaa')
    for (const bad of ['..\\x', 'a/b', '', undefined, 'a'.repeat(65)]) expect(script.safeAccount(bad)).toBe('')
  })
  it('원래 상태 표시줄이 없을 때의 기본 문구', () => {
    expect(script.defaultLine(input)).toBe('Opus · 5h 42%')
    expect(script.defaultLine({})).toBe('Claude')
    expect(script.defaultLine(null)).toBe('Claude')
  })
})

describe('다시 연 탭에 남기는 한 줄', () => {
  it('셸이 명령 앞에서 찍게 한다', () => {
    expect(noteCommand('powershell', switchNote('회사'))).toBe("Write-Host '계정 전환: 회사'; ")
    expect(noteCommand('cmd', switchNote('회사'))).toBe('echo 계정 전환: 회사& ')
    expect(noteCommand('powershell', '')).toBe('')
  })

  it('따옴표나 연산자가 될 글자는 빈칸으로 바꾼다', () => {
    expect(noteCommand('powershell', "a'; rm x; 'b")).toBe("Write-Host 'a rm x b'; ")
    expect(noteCommand('cmd', 'a & del x | b %PATH% > c')).toBe('echo a del x b PATH c& ')
    expect(noteCommand('powershell', '$(calc) `n')).toBe("Write-Host 'calc n'; ")
  })
})
