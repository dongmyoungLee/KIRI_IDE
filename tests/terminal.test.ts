import { describe, expect, it } from 'vitest'
import type { ClientProfile, ServiceConfig } from '@shared/client'
import {
  REPLAY_CAPACITY, appendReplay, clampSize, claudeCommandLine, freshPart, kindLabel, launchProblemText, neighborAfterClose, nextTitle,
  launchWhere, placeLabel, planLaunch, quoteShellPath, resolveWhere, runningCounts,
  shellOf, shellSpec, startupInput, tabLabel, tabTooltip, terminalEnv, terminalsOf, type TerminalInfo
} from '@shared/terminal'
import { DEFAULT_SETTINGS, deepMerge } from '@shared/settings'

function service(path: string): ServiceConfig {
  return { path, branch: 'main', command: 'npm run dev', cwd: 'src', url: '' }
}
function profile(fe: string | null, be: string | null): ClientProfile {
  return { frontend: fe === null ? null : service(fe), backend: be === null ? null : service(be), favorite: false }
}
function info(id: string, client: string, over: Partial<TerminalInfo> = {}): TerminalInfo {
  return {
    id, client, kind: 'powershell', title: 'PowerShell', cwd: 'C:\\work', where: 'backend', addDir: '', state: 'running', exitCode: null, pid: 1,
    account: '', sessionId: '', usage: false, context: false, notes: false, resumeFailed: false,
    ...over
  }
}

describe('tabLabel', () => {
  it('Claude 탭은 위치 글자 없이 이름만 보여 준다', () => {
    expect(tabLabel(info('t1', 'A업체', { kind: 'claude', title: 'Claude Code', addDir: 'C:\\fe' }))).toBe('Claude Code')
    expect(tabLabel(info('t1', 'A업체', { kind: 'claude', title: 'Claude Code 2', where: 'frontend' }))).toBe('Claude Code 2')
  })
  it('어디서 열렸는지는 툴팁에만 남긴다', () => {
    expect(tabTooltip(info('t1', 'A업체', { kind: 'claude', title: 'Claude Code', cwd: 'C:\\be', addDir: 'C:\\fe' })))
      .toBe('Claude Code · 백엔드 + 프론트엔드\nC:\\be\n--add-dir C:\\fe\n업체 정보 전달 안 됨')
    expect(tabTooltip(info('t1', 'A업체', { kind: 'claude', title: 'Claude Code 2', cwd: 'C:\\fe', where: 'frontend', context: true })))
      .toBe('Claude Code 2 · 프론트엔드\nC:\\fe\n업체 정보 전달')
  })
  it('셸 탭도 이름만 보여 주고, 연 폴더는 툴팁에 둔다', () => {
    expect(tabLabel(info('t1', 'A업체', { where: 'frontend' }))).toBe('PowerShell')
    expect(tabLabel(info('t1', 'A업체', { kind: 'cmd', title: 'cmd 2' }))).toBe('cmd 2')
    expect(tabTooltip(info('t1', 'A업체', { where: 'frontend', cwd: 'C:\\fe\\src' }))).toBe('PowerShell · 프론트엔드\nC:\\fe\\src')
  })
})

describe('nextTitle', () => {
  it('처음 여는 종류는 번호 없이 이름만 쓴다', () => {
    expect(nextTitle('claude', [])).toBe('Claude Code')
    expect(nextTitle('powershell', ['Claude Code', 'cmd'])).toBe('PowerShell')
    expect(nextTitle('cmd', ['Claude Code'])).toBe('cmd')
  })
  it('같은 종류가 이미 있으면 2부터 번호를 붙인다', () => {
    expect(nextTitle('claude', ['Claude Code'])).toBe('Claude Code 2')
    expect(nextTitle('claude', ['Claude Code', 'Claude Code 2', 'PowerShell'])).toBe('Claude Code 3')
  })
  it('닫아서 빈 번호가 있으면 가장 작은 빈 번호를 쓴다', () => {
    expect(nextTitle('cmd', ['cmd 2', 'cmd 3'])).toBe('cmd')
    expect(nextTitle('cmd', ['cmd', 'cmd 3'])).toBe('cmd 2')
  })
  it('다른 종류의 이름과 헷갈리지 않는다', () => {
    expect(nextTitle('cmd', ['cmd 22', 'PowerShell 2'])).toBe('cmd')
  })
})

describe('kindLabel', () => {
  it('종류별 탭 이름', () => {
    expect([kindLabel('claude'), kindLabel('powershell'), kindLabel('cmd')]).toEqual(['Claude Code', 'PowerShell', 'cmd'])
  })
})

describe('resolveWhere', () => {
  it('고른 쪽이 프로필에 있으면 그쪽, 없으면 다른 쪽, 둘 다 없으면 null', () => {
    const p = profile('C:\\a\\fe', 'C:\\a\\be')
    expect(resolveWhere(p, 'backend')).toBe('backend')
    expect(resolveWhere(p, 'frontend')).toBe('frontend')
    expect(resolveWhere(profile('C:\\a\\fe', null), 'backend')).toBe('frontend')
    expect(resolveWhere(profile('C:\\a\\fe', '   '), 'backend')).toBe('frontend')
    expect(resolveWhere(null, 'backend')).toBeNull()
  })
})

describe('launchWhere', () => {
  it('Claude 도 셸도 위치를 고르지 않고 백엔드에서 시작한다', () => {
    expect(launchWhere('claude')).toBe('backend')
    expect(launchWhere('powershell')).toBe('backend')
    expect(launchWhere('cmd')).toBe('backend')
  })
  it('백엔드가 없으면 프론트엔드에서 열고 --add-dir 는 붙이지 않는다', () => {
    const exists = (): boolean => true
    const feOnly = { frontend: { path: 'C:\\a\\fe', branch: '', command: '', cwd: '.', url: '' }, backend: null, favorite: false }
    for (const kind of ['claude', 'powershell', 'cmd'] as const) {
      expect(planLaunch(feOnly, launchWhere(kind), exists)).toMatchObject({ where: 'frontend', cwd: 'C:\\a\\fe', other: '' })
    }
  })
})

describe('planLaunch', () => {
  const all = (): boolean => true
  const only = (...paths: string[]) => (p: string): boolean => paths.includes(p)

  it('고른 쪽의 저장소 폴더(path)에서 열고, 서버 실행 위치(cwd 하위 폴더)는 쓰지 않는다', () => {
    const plan = planLaunch(profile('C:\\a\\fe', 'C:\\a\\be'), 'backend', all)
    expect(plan.where).toBe('backend')
    expect(plan.cwd).toBe('C:\\a\\be')
    expect(plan.problems).toEqual([])
  })
  it('다른 쪽 폴더가 있으면 함께 열 폴더로 잡는다', () => {
    expect(planLaunch(profile('C:\\a\\fe', 'C:\\a\\be'), 'backend', all).other).toBe('C:\\a\\fe')
    const fe = planLaunch(profile('C:\\a\\fe', 'C:\\a\\be'), 'frontend', all)
    expect([fe.cwd, fe.other]).toEqual(['C:\\a\\fe', 'C:\\a\\be'])
  })
  it('다른 쪽이 같은 폴더면 함께 열지 않는다(대소문자·끝 구분자·슬래시 방향 무시)', () => {
    expect(planLaunch(profile('c:/A/app/', 'C:\\a\\app'), 'backend', all).other).toBe('')
  })
  it('고른 쪽이 등록되지 않았으면 다른 쪽에서 연다', () => {
    const plan = planLaunch(profile('C:\\a\\fe', null), 'backend', all)
    expect([plan.where, plan.cwd, plan.other]).toEqual(['frontend', 'C:\\a\\fe', ''])
    expect(plan.problems).toEqual([{ where: 'backend', path: '', problem: 'unregistered' }])
  })
  it('고른 쪽 폴더가 실제로 없으면 다른 쪽에서 연다', () => {
    const plan = planLaunch(profile('C:\\a\\fe', 'C:\\gone\\be'), 'backend', only('C:\\a\\fe'))
    expect([plan.where, plan.cwd, plan.other]).toEqual(['frontend', 'C:\\a\\fe', ''])
    expect(plan.problems).toEqual([{ where: 'backend', path: 'C:\\gone\\be', problem: 'notFound' }])
  })
  it('다른 쪽 폴더가 실제로 없으면 함께 열지 않는다', () => {
    const plan = planLaunch(profile('C:\\gone\\fe', 'C:\\a\\be'), 'backend', only('C:\\a\\be'))
    expect([plan.where, plan.cwd, plan.other]).toEqual(['backend', 'C:\\a\\be', ''])
  })
  it('양쪽 다 쓸 수 없으면 홈 폴더로 떨어지지 않고 열 곳이 없다고 알린다', () => {
    const plan = planLaunch(profile('C:\\gone\\fe', null), 'backend', only())
    expect(plan.where).toBeNull()
    expect(plan.cwd).toBe('')
    expect(launchProblemText(plan)).toBe('백엔드 폴더가 등록되지 않았습니다. 프론트엔드 폴더를 찾지 못했습니다: C:\\gone\\fe')
    expect(planLaunch(null, 'frontend', all).where).toBeNull()
    expect(launchProblemText(planLaunch(null, 'frontend', all))).toBe('프론트엔드 폴더가 등록되지 않았습니다. 백엔드 폴더가 등록되지 않았습니다.')
  })
  it('열린 곳을 드러내는 이름', () => {
    expect(placeLabel('backend', 'C:\\a\\fe')).toBe('백엔드 + 프론트엔드')
    expect(placeLabel('frontend', 'C:\\a\\be')).toBe('프론트엔드 + 백엔드')
    expect(placeLabel('backend', '')).toBe('백엔드')
  })
})

describe('quoteShellPath / claudeCommandLine', () => {
  it('PowerShell 은 작은따옴표로 감싸 $ 와 백틱이 풀리지 않게 한다', () => {
    expect(quoteShellPath('powershell', 'C:\\work\\fe')).toBe("'C:\\work\\fe'")
    expect(quoteShellPath('powershell', 'C:\\my work\\한글 폴더')).toBe("'C:\\my work\\한글 폴더'")
    expect(quoteShellPath('powershell', 'C:\\a\\$env`x')).toBe("'C:\\a\\$env`x'")
  })
  it('PowerShell 에서 작은따옴표(둥근 따옴표 포함)는 두 번 써서 넣는다', () => {
    expect(quoteShellPath('powershell', "C:\\it's")).toBe("'C:\\it''s'")
    expect(quoteShellPath('powershell', 'C:\\a’b')).toBe("'C:\\a’’b'")
  })
  it('cmd 는 큰따옴표로 감싼다', () => {
    expect(quoteShellPath('cmd', 'C:\\my work\\한글 폴더')).toBe('"C:\\my work\\한글 폴더"')
    expect(quoteShellPath('cmd', "C:\\it's & co")).toBe('"C:\\it\'s & co"')
  })
  it('cmd 에서 안전하게 넘길 수 없는 글자(% 와 큰따옴표)가 있으면 null', () => {
    expect(quoteShellPath('cmd', 'C:\\100%PATH%')).toBeNull()
    expect(quoteShellPath('cmd', 'C:\\a"b')).toBeNull()
    expect(quoteShellPath('powershell', 'C:\\a"b')).toBeNull()
  })
  it('끝의 구분자는 떼어 닫는 따옴표가 먹히지 않게 한다', () => {
    expect(quoteShellPath('cmd', 'C:\\work\\fe\\')).toBe('"C:\\work\\fe"')
    expect(quoteShellPath('powershell', 'C:\\work\\fe\\\\')).toBe("'C:\\work\\fe'")
    expect(quoteShellPath('cmd', 'D:\\')).toBe('"D:\\."')
  })
  it('다른 쪽 폴더를 --add-dir 로 붙인다', () => {
    expect(claudeCommandLine('claude --dangerously-skip-permissions', 'powershell', 'C:\\x y\\fe'))
      .toBe("claude --dangerously-skip-permissions --add-dir 'C:\\x y\\fe'")
    expect(claudeCommandLine('  claude  ', 'cmd', 'C:\\x y\\fe')).toBe('claude --add-dir "C:\\x y\\fe"')
  })
  it('함께 열 폴더가 없으면 명령어 그대로', () => {
    expect(claudeCommandLine('claude -c', 'cmd', '')).toBe('claude -c')
    expect(claudeCommandLine('   ', 'cmd', 'C:\\fe')).toBe('')
  })
  it('명령어에 이미 --add-dir 가 있으면 다시 붙이지 않는다', () => {
    expect(claudeCommandLine('claude --add-dir C:\\other', 'cmd', 'C:\\fe')).toBe('claude --add-dir C:\\other')
    expect(claudeCommandLine('claude --add-dir=C:\\other -c', 'powershell', 'C:\\fe')).toBe('claude --add-dir=C:\\other -c')
    // 비슷한 다른 옵션은 해당하지 않는다
    expect(claudeCommandLine('claude --add-dirs', 'cmd', 'C:\\fe')).toBe('claude --add-dirs --add-dir "C:\\fe"')
  })
  it('따옴표로 넘길 수 없는 경로면 붙이지 않는다', () => {
    expect(claudeCommandLine('claude', 'cmd', 'C:\\100%PATH%')).toBe('claude')
  })
})

describe('shellOf / shellSpec / startupInput', () => {
  it('Claude 탭은 기본 셸을 쓰고, 나머지는 자기 셸을 쓴다', () => {
    expect(shellOf('claude', 'powershell')).toBe('powershell')
    expect(shellOf('claude', 'cmd')).toBe('cmd')
    expect(shellOf('powershell', 'cmd')).toBe('powershell')
    expect(shellOf('cmd', 'powershell')).toBe('cmd')
  })
  it('PowerShell 은 UTF-8 로 맞추고 끝나지 않게 띄운다', () => {
    const spec = shellSpec('powershell', 'C:\\ps\\pwsh.exe')
    expect(spec.file).toBe('C:\\ps\\pwsh.exe')
    expect(Array.isArray(spec.args)).toBe(true)
    const args = spec.args as string[]
    expect(args.slice(0, 3)).toEqual(['-NoLogo', '-NoExit', '-Command'])
    expect(args[3]).toContain('UTF8Encoding')
    expect(args[3]).toContain('[Console]::OutputEncoding')
    // 인자 따옴표 처리에 걸리지 않게 큰따옴표를 쓰지 않는다
    expect(args[3]).not.toContain('"')
  })
  it('cmd 는 코드 페이지를 65001 로 바꾸고 남는다', () => {
    const spec = shellSpec('cmd', 'C:\\Windows\\System32\\cmd.exe')
    expect(spec.file).toBe('C:\\Windows\\System32\\cmd.exe')
    expect(spec.args).toBe('/K chcp 65001>nul')
  })
  it('Claude 탭만 시작할 때 명령어를 입력한다', () => {
    expect(startupInput('claude', 'claude --dangerously-skip-permissions')).toBe('claude --dangerously-skip-permissions\r')
    expect(startupInput('claude', '  node -v  ')).toBe('node -v\r')
    expect(startupInput('claude', '   ')).toBe('')
    expect(startupInput('powershell', 'claude')).toBe('')
    expect(startupInput('cmd', 'claude')).toBe('')
  })
})

describe('설정 기본값', () => {
  it('Claude 실행 명령어 기본값은 권한 확인을 건너뛰는 명령이다', () => {
    expect(DEFAULT_SETTINGS.terminal.claudeCommand).toBe('claude --dangerously-skip-permissions')
    expect(DEFAULT_SETTINGS.terminal.defaultShell).toBe('powershell')
    expect(DEFAULT_SETTINGS.terminal.fontSize).toBe(13)
  })
  it('터미널 구역이 없는 예전 설정 파일을 읽어도 기본값이 채워진다', () => {
    const old = { theme: 'dark' as const }
    expect(deepMerge(DEFAULT_SETTINGS, old).terminal).toEqual(DEFAULT_SETTINGS.terminal)
  })
})

describe('terminalsOf / runningCounts', () => {
  const list = [
    info('1', 'A업체'), info('2', 'B업체'), info('3', 'A업체', { state: 'exited', exitCode: 0, pid: null }), info('4', 'A업체')
  ]
  it('그 업체의 터미널만 연 순서대로 돌려준다', () => {
    expect(terminalsOf(list, 'A업체').map((t) => t.id)).toEqual(['1', '3', '4'])
    expect(terminalsOf(list, 'C업체')).toEqual([])
  })
  it('업체별 실행 중인 터미널 수(종료된 것은 세지 않는다)', () => {
    expect(runningCounts(list)).toEqual({ 'A업체': 2, 'B업체': 1 })
    expect(runningCounts([])).toEqual({})
  })
})

describe('terminalEnv', () => {
  it('값이 없는 변수는 빼고 그대로 넘긴다', () => {
    expect(terminalEnv({ PATH: 'C:\\bin', EMPTY: undefined, HOME: 'x' })).toEqual({ PATH: 'C:\\bin', HOME: 'x', COLORTERM: 'truecolor' })
  })
  it('색을 끄는 표식과 다른 터미널의 이름표는 넘기지 않는다', () => {
    expect(terminalEnv({ NO_COLOR: '1', FORCE_COLOR: '0', TERM_PROGRAM: 'Other', TERM_PROGRAM_VERSION: '1', COLORTERM: '8bit', PATH: 'p' })).toEqual({ PATH: 'p', COLORTERM: 'truecolor' })
  })
  it('앱을 띄운 Claude Code 세션의 표식은 넘기지 않는다', () => {
    const env = terminalEnv({
      CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SESSION_ID: 'abc', CLAUDE_CODE_CHILD_SESSION: '1',
      CLAUDE_CODE_MESSAGING_TOKEN: 't', CLAUDE_CODE_MESSAGING_SOCKET: 's', CLAUDE_PID: '10',
      CLAUDE_CONFIG_DIR: 'C:\\cfg', ANTHROPIC_MODEL: 'm'
    })
    expect(env).toEqual({ CLAUDE_CONFIG_DIR: 'C:\\cfg', ANTHROPIC_MODEL: 'm', COLORTERM: 'truecolor' })
  })
})

describe('clampSize', () => {
  it('정상 범위는 그대로, 벗어나면 범위 안으로', () => {
    expect(clampSize(120, 30)).toEqual({ cols: 120, rows: 30 })
    expect(clampSize(0, -3)).toEqual({ cols: 2, rows: 1 })
    expect(clampSize(99999, 99999)).toEqual({ cols: 1000, rows: 500 })
  })
  it('숫자가 아니면 기본 크기', () => {
    expect(clampSize(Number.NaN, 12.7)).toEqual({ cols: 80, rows: 12 })
  })
})

describe('appendReplay / freshPart', () => {
  it('출력을 이어 붙이고 시작 위치를 유지한다', () => {
    const a = appendReplay({ data: '', offset: 0 }, 'abc')
    expect(a).toEqual({ data: 'abc', offset: 0 })
    expect(appendReplay(a, 'de')).toEqual({ data: 'abcde', offset: 0 })
  })
  it('용량을 넘으면 앞을 버리고 시작 위치를 그만큼 민다', () => {
    const r = appendReplay({ data: 'abcdef', offset: 10 }, 'ghij', 8)
    expect(r).toEqual({ data: 'cdefghij', offset: 12 })
    expect(REPLAY_CAPACITY).toBeGreaterThan(100000)
  })
  it('이미 받은 부분은 건너뛰고 새 부분만 돌려준다', () => {
    expect(freshPart(5, { id: 't', data: 'abc', offset: 5 })).toBe('abc')
    expect(freshPart(6, { id: 't', data: 'abc', offset: 5 })).toBe('bc')
    expect(freshPart(8, { id: 't', data: 'abc', offset: 5 })).toBe('')
    expect(freshPart(20, { id: 't', data: 'abc', offset: 5 })).toBe('')
    // 사이가 비어도(버려진 출력) 받은 것은 쓴다
    expect(freshPart(2, { id: 't', data: 'abc', offset: 5 })).toBe('abc')
  })
})

describe('neighborAfterClose', () => {
  it('닫은 탭의 오른쪽 탭, 없으면 왼쪽 탭으로 넘어간다', () => {
    expect(neighborAfterClose(['a', 'b', 'c'], 'b')).toBe('c')
    expect(neighborAfterClose(['a', 'b', 'c'], 'c')).toBe('b')
    expect(neighborAfterClose(['a', 'b', 'c'], 'a')).toBe('b')
  })
  it('마지막 하나를 닫거나 목록에 없으면 빈 값', () => {
    expect(neighborAfterClose(['a'], 'a')).toBe('')
    expect(neighborAfterClose(['a', 'b'], 'x')).toBe('')
    expect(neighborAfterClose([], 'a')).toBe('')
  })
})
