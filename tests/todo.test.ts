import { describe, expect, it } from 'vitest'
import {
  LIMIT_REASON, LineBuffer, baseCommand, clientRoute, countSwitches, elapsedOf, finishText, headlessArgs, isUsageLimit, judge,
  parseStreamLine, pendingCounts, pickRunnable, planTodoLaunch, readTodoItem, recoverItems, reorder, runTitle, skipsPermissions, splitCommand,
  type ExecOutcome, type TodoItem, type TodoRun
} from '../src/shared/todo'

function item(id: string, client: string, status: TodoItem['status'] = 'pending'): TodoItem {
  return {
    id, client, prompt: `${id} 작업`, status, createdAt: 1, startedAt: null, endedAt: null,
    summary: '', error: '', logPath: '', costUsd: null, turns: null, apiMs: null
  }
}

const OUTCOME: ExecOutcome = { code: 0, spawnError: '', result: null, stderrTail: '', lastText: '' }

describe('parseStreamLine', () => {
  it('어시스턴트 글과 도구 사용을 사람이 읽을 수 있는 줄로 바꾼다', () => {
    const p = parseStreamLine(JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: '파일을 고칩니다' }, { type: 'tool_use', name: 'Edit', input: { file_path: 'src/a.ts', old_string: 'x' } }] }
    }))
    expect(p.lines).toEqual([{ kind: 'text', text: '파일을 고칩니다' }, { kind: 'tool', text: 'Edit: src/a.ts' }])
    expect(p.assistantText).toBe('파일을 고칩니다')
    expect(p.result).toBeNull()
  })
  it('도구 요약은 명령의 첫 줄만 쓰고, 알려진 칸이 없으면 처음 나오는 문자열을 쓴다', () => {
    const bash = parseStreamLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test\nnpm run build' } }] } }))
    expect(bash.lines).toEqual([{ kind: 'tool', text: 'Bash: npm test' }])
    const other = parseStreamLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'X', input: { n: 1, what: '무엇' } }] } }))
    expect(other.lines).toEqual([{ kind: 'tool', text: 'X: 무엇' }])
    const bare = parseStreamLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'TodoWrite', input: {} }] } }))
    expect(bare.lines).toEqual([{ kind: 'tool', text: 'TodoWrite' }])
  })
  it('result 이벤트에서 글·비용·턴 수·소요 시간을 읽는다', () => {
    const p = parseStreamLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '끝', total_cost_usd: 0.5, num_turns: 4, duration_ms: 1200 }))
    expect(p.result).toEqual({ isError: false, text: '끝', costUsd: 0.5, turns: 4, durationMs: 1200 })
    expect(p.lines).toEqual([{ kind: 'result', text: '끝' }])
  })
  it('오류 result: is_error 이거나 subtype 이 success 가 아니면 오류다', () => {
    expect(parseStreamLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: '안 됨' })).result?.isError).toBe(true)
    const p = parseStreamLine(JSON.stringify({ type: 'result', subtype: 'error_max_turns' }))
    expect(p.result).toEqual({ isError: true, text: '', costUsd: null, turns: null, durationMs: null })
    expect(p.lines).toEqual([{ kind: 'error', text: '결과: error_max_turns' }])
  })
  it('사용자 쪽 메시지는 도구 오류만 보여 준다', () => {
    const ok = parseStreamLine(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: '잘 됨' }] } }))
    expect(ok.lines).toEqual([])
    const bad = parseStreamLine(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: [{ type: 'text', text: '파일 없음\n자세히' }] }] } }))
    expect(bad.lines).toEqual([{ kind: 'error', text: '도구 오류: 파일 없음' }])
  })
  it('세션 시작과 그 밖의 system 이벤트', () => {
    expect(parseStreamLine(JSON.stringify({ type: 'system', subtype: 'init', model: 'm-1' })).lines).toEqual([{ kind: 'info', text: '세션 시작 · m-1' }])
    expect(parseStreamLine(JSON.stringify({ type: 'system', subtype: 'compact_boundary' })).lines).toEqual([{ kind: 'info', text: 'system: compact_boundary' }])
  })
  it('모르는 형태·JSON 이 아닌 줄은 원문을 그대로 보여 주고 던지지 않는다', () => {
    expect(parseStreamLine('{"type":"brand_new","x":1}').lines).toEqual([{ kind: 'raw', text: '{"type":"brand_new","x":1}' }])
    expect(parseStreamLine('그냥 글').lines).toEqual([{ kind: 'raw', text: '그냥 글' }])
    expect(parseStreamLine('{ 깨진 json').lines).toEqual([{ kind: 'raw', text: '{ 깨진 json' }])
    expect(parseStreamLine('[1,2]').lines).toEqual([{ kind: 'raw', text: '[1,2]' }])
    expect(parseStreamLine('{"type":"assistant","message":{"content":42}}').lines[0].kind).toBe('raw')
    expect(parseStreamLine('null').lines[0].kind).toBe('raw')
    // 사용량 이벤트는 계정의 사용량 표시로 가고 출력 줄에는 섞지 않는다
    expect(parseStreamLine('{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}')).toEqual({ lines: [], result: null, assistantText: '' })
    expect(parseStreamLine('x'.repeat(5000)).lines[0].text.length).toBeLessThan(700)
  })
  it('빈 줄과 부분 메시지 조각은 보이지 않는다', () => {
    expect(parseStreamLine('').lines).toEqual([])
    expect(parseStreamLine('   \r').lines).toEqual([])
    expect(parseStreamLine('{"type":"stream_event","event":{}}').lines).toEqual([])
  })
  it('로그 파일의 머리말과 오류 출력 줄', () => {
    expect(parseStreamLine('# 업체: A업체').lines).toEqual([{ kind: 'info', text: '업체: A업체' }])
    expect(parseStreamLine('[stderr] 큰일').lines).toEqual([{ kind: 'error', text: '큰일' }])
  })
})

describe('LineBuffer', () => {
  it('조각 사이에 걸친 줄을 이어 붙이고 CR 을 뗀다', () => {
    const b = new LineBuffer()
    expect(b.push('{"a":')).toEqual([])
    expect(b.push('1}\r\n{"b":2}\n{"c"')).toEqual(['{"a":1}', '{"b":2}'])
    expect(b.flush()).toEqual(['{"c"'])
    expect(b.flush()).toEqual([])
  })
  it('줄바꿈 없이 너무 길어지면 잘라 내보낸다', () => {
    const b = new LineBuffer(10)
    expect(b.push('x'.repeat(25))).toEqual(['x'.repeat(25)])
  })
})

describe('judge', () => {
  const ok = { isError: false, text: '다 했습니다', costUsd: 0.1, turns: 2, durationMs: 10 }
  it('종료 코드 0 과 정상 result 면 완료', () => {
    expect(judge({ ...OUTCOME, result: ok })).toEqual({ ok: true, summary: '다 했습니다', error: '', limit: false })
  })
  it('result 가 없으면 마지막 어시스턴트 글이 요약이다', () => {
    expect(judge({ ...OUTCOME, lastText: '마지막 말' }).summary).toBe('마지막 말')
  })
  it('종료 코드가 0 이 아니면 실패', () => {
    expect(judge({ ...OUTCOME, code: 2, result: ok })).toMatchObject({ ok: false, error: '종료 코드 2', limit: false })
    expect(judge({ ...OUTCOME, code: 1, stderrTail: 'boom\n자세한 이유' }).error).toBe('boom\n자세한 이유')
    expect(judge({ ...OUTCOME, code: null }).error).toBe('프로세스가 비정상 종료됐습니다.')
  })
  it('result 가 오류면 종료 코드가 0 이어도 실패', () => {
    const v = judge({ ...OUTCOME, result: { ...ok, isError: true, text: '턴 수 초과' } })
    expect(v).toMatchObject({ ok: false, error: '턴 수 초과', limit: false })
  })
  it('실행 자체를 못 하면 그 사유', () => {
    expect(judge({ ...OUTCOME, code: null, spawnError: 'ENOENT' })).toEqual({ ok: false, summary: '', error: '실행하지 못했습니다: ENOENT', limit: false })
  })
  it('실패 문구에 사용량 한도가 보이면 사유는 "사용량 한도"', () => {
    expect(judge({ ...OUTCOME, code: 1, result: { ...ok, isError: true, text: 'Claude AI usage limit reached|1764800000' } })).toMatchObject({ ok: false, error: LIMIT_REASON, limit: true })
    expect(judge({ ...OUTCOME, code: 1, stderrTail: "You've hit your limit · resets 3pm" }).limit).toBe(true)
    expect(judge({ ...OUTCOME, code: 1, lastText: 'You have reached your limit' }).limit).toBe(true)
  })
  it('정상 종료라도 짧은 결과가 통째로 한도 문구면 한도로 본다. 긴 글 속의 낱말은 한도가 아니다', () => {
    expect(judge({ ...OUTCOME, result: { ...ok, text: '5-hour limit reached ∙ resets 3pm' } })).toMatchObject({ ok: false, limit: true })
    const long = `rate limit 미들웨어를 추가했습니다. ${'설명 '.repeat(80)}`
    expect(judge({ ...OUTCOME, result: { ...ok, text: long } })).toMatchObject({ ok: true, limit: false })
  })
  it('isUsageLimit', () => {
    expect(isUsageLimit('사용량 한도에 도달했습니다')).toBe(true)
    expect(isUsageLimit('all good')).toBe(false)
  })
})

describe('실행 명령', () => {
  it('splitCommand 는 따옴표로 묶은 부분을 한 인자로 두고 역슬래시는 그대로 둔다', () => {
    expect(splitCommand('claude --dangerously-skip-permissions')).toEqual(['claude', '--dangerously-skip-permissions'])
    expect(splitCommand('  "C:\\Program Files\\x\\claude.exe"  --model  "a b" --flag=\'c d\' ')).toEqual(['C:\\Program Files\\x\\claude.exe', '--model', 'a b', '--flag=c d'])
    expect(splitCommand('a ""')).toEqual(['a', ''])
    expect(splitCommand('   ')).toEqual([])
  })
  it('baseCommand: 전용 명령어가 비어 있으면 Claude 탭의 명령어', () => {
    expect(baseCommand(' claude -x ', '  ')).toBe('claude -x')
    expect(baseCommand('claude -x', ' my-claude ')).toBe('my-claude')
  })
  it('headlessArgs 는 없는 것만 붙인다', () => {
    expect(headlessArgs(['claude'])).toEqual(['-p', '--output-format', 'stream-json', '--verbose'])
    expect(headlessArgs(['claude', '--print', '--output-format=json'])).toEqual(['--verbose'])
    expect(headlessArgs(['claude', '-p', '--verbose', '--output-format', 'stream-json'])).toEqual([])
  })
  it('실행 파일이 .exe 면 셸 없이 인자 배열로 띄운다', () => {
    const l = planTodoLaunch('claude --dangerously-skip-permissions', 'C:\\w\\my fe', 'C:\\bin\\claude.exe')
    expect(l).toEqual({
      shell: false, file: 'C:\\bin\\claude.exe',
      args: ['--dangerously-skip-permissions', '-p', '--output-format', 'stream-json', '--verbose', '--add-dir', 'C:\\w\\my fe'],
      commandLine: '', display: 'claude --dangerously-skip-permissions -p --output-format stream-json --verbose --add-dir "C:\\w\\my fe"', warnings: []
    })
  })
  it('.cmd 이거나 찾지 못했으면 셸을 거치고 경로는 따옴표로 감싼다', () => {
    const l = planTodoLaunch('claude --dangerously-skip-permissions', 'C:\\w\\my fe', 'C:\\npm\\claude.cmd')
    expect(l).toMatchObject({ shell: true, commandLine: 'claude --dangerously-skip-permissions -p --output-format stream-json --verbose --add-dir "C:\\w\\my fe"', warnings: [] })
    expect(planTodoLaunch('claude', '', '')).toMatchObject({ shell: true, commandLine: 'claude -p --output-format stream-json --verbose' })
  })
  it('다른 쪽 폴더가 없거나 명령어에 --add-dir 가 이미 있으면 붙이지 않는다', () => {
    expect(planTodoLaunch('claude', '', 'c.exe')).toMatchObject({ args: ['-p', '--output-format', 'stream-json', '--verbose'] })
    expect(planTodoLaunch('claude --add-dir C:\\x', 'C:\\fe', 'c.exe')).toMatchObject({ args: ['--add-dir', 'C:\\x', '-p', '--output-format', 'stream-json', '--verbose'] })
  })
  it('셸에 안전하게 넣을 수 없는 경로(%)는 붙이지 않고 알린다', () => {
    const l = planTodoLaunch('claude', 'C:\\w\\100%\\fe', '')
    expect(l).toMatchObject({ shell: true, commandLine: 'claude -p --output-format stream-json --verbose' })
    expect('warnings' in l && l.warnings.length).toBe(1)
  })
  it('업체 정보 파일을 --append-system-prompt-file 로 맨 뒤에 붙인다', () => {
    const file = 'C:\\ud\\claude-context\\A업체.todo.md'
    expect(planTodoLaunch('claude', 'C:\\w\\fe', 'C:\\bin\\claude.exe', file)).toMatchObject({
      args: ['-p', '--output-format', 'stream-json', '--verbose', '--add-dir', 'C:\\w\\fe', '--append-system-prompt-file', file],
      display: `claude -p --output-format stream-json --verbose --add-dir C:\\w\\fe --append-system-prompt-file ${file}`
    })
    expect(planTodoLaunch('claude', '', 'C:\\npm\\claude.cmd', 'C:\\u d\\A업체.todo.md'))
      .toMatchObject({ shell: true, commandLine: 'claude -p --output-format stream-json --verbose --append-system-prompt-file "C:\\u d\\A업체.todo.md"', warnings: [] })
  })
  it('명령어에 시스템 프롬프트 옵션이 있거나 경로를 안전하게 넣을 수 없으면 업체 정보 파일을 붙이지 않는다', () => {
    expect(planTodoLaunch('claude --system-prompt-file my.md', '', 'c.exe', 'C:\\ud\\a.md'))
      .toMatchObject({ args: ['--system-prompt-file', 'my.md', '-p', '--output-format', 'stream-json', '--verbose'] })
    expect(planTodoLaunch('claude --append-system-prompt=x', '', '', 'C:\\ud\\a.md')).toMatchObject({ commandLine: 'claude --append-system-prompt=x -p --output-format stream-json --verbose', warnings: [] })
    const l = planTodoLaunch('claude', '', '', 'C:\\100%\\a.md')
    expect(l).toMatchObject({ shell: true, commandLine: 'claude -p --output-format stream-json --verbose' })
    expect('warnings' in l && l.warnings.length).toBe(1)
  })
  it('명령어가 비어 있으면 오류', () => {
    expect(planTodoLaunch('  ', '', '')).toHaveProperty('error')
  })
  it('skipsPermissions', () => {
    expect(skipsPermissions('claude --dangerously-skip-permissions')).toBe(true)
    expect(skipsPermissions('claude --permission-mode bypassPermissions')).toBe(true)
    expect(skipsPermissions('claude --permission-mode=bypassPermissions')).toBe(true)
    expect(skipsPermissions('claude --permission-mode acceptEdits')).toBe(false)
    expect(skipsPermissions('claude')).toBe(false)
  })
})

describe('대기열 계산', () => {
  const list = [item('a1', 'A업체'), item('a2', 'A업체', 'done'), item('b1', 'B업체'), item('a3', 'A업체')]
  it('pickRunnable 은 대기 항목만 목록 순서로 고른다', () => {
    expect(pickRunnable(list, null).map((t) => t.id)).toEqual(['a1', 'b1', 'a3'])
    expect(pickRunnable(list, ['a3', 'a2', 'a1', 'zz']).map((t) => t.id)).toEqual(['a1', 'a3'])
    expect(pickRunnable(list, [])).toEqual([])
  })
  it('clientRoute 와 countSwitches', () => {
    const clients = ['A업체', 'A업체', 'B업체', 'A업체']
    expect(clientRoute(clients)).toEqual(['A업체', 'B업체', 'A업체'])
    expect(countSwitches(clients, 'A업체')).toBe(2)
    expect(countSwitches(clients, '')).toBe(3)
    expect(countSwitches(clients, 'C업체')).toBe(3)
    expect(countSwitches(['A업체', 'A업체'], 'A업체')).toBe(0)
    expect(countSwitches([], 'A업체')).toBe(0)
  })
  it('reorder', () => {
    const ids = (xs: TodoItem[]): string[] => xs.map((t) => t.id)
    expect(ids(reorder(list, 'b1', 0))).toEqual(['b1', 'a1', 'a2', 'a3'])
    expect(ids(reorder(list, 'a1', 99))).toEqual(['a2', 'b1', 'a3', 'a1'])
    expect(ids(reorder(list, 'a1', -5))).toEqual(['a1', 'a2', 'b1', 'a3'])
    expect(ids(reorder(list, 'none', 0))).toEqual(['a1', 'a2', 'b1', 'a3'])
  })
  it('recoverItems 는 "실행 중"을 "중단됨"으로 바꾼다', () => {
    const r = recoverItems([item('x', 'A업체', 'running'), item('y', 'A업체', 'done')], 500)
    expect(r.changed).toBe(true)
    expect(r.items[0]).toMatchObject({ status: 'interrupted', endedAt: 500, error: '앱이 실행 도중 종료됐습니다.' })
    expect(r.items[1].status).toBe('done')
    expect(recoverItems([item('y', 'A업체')], 1).changed).toBe(false)
  })
  it('pendingCounts 와 elapsedOf', () => {
    expect(pendingCounts(list)).toEqual({ 'A업체': 2, 'B업체': 1 })
    expect(elapsedOf({ startedAt: null, endedAt: null }, 100)).toBeNull()
    expect(elapsedOf({ startedAt: 40, endedAt: null }, 100)).toBe(60)
    expect(elapsedOf({ startedAt: 40, endedAt: 70 }, 100)).toBe(30)
  })
  it('readTodoItem 은 쓸 수 없는 값을 걸러 내고 빠진 칸을 채운다', () => {
    expect(readTodoItem(null)).toBeNull()
    expect(readTodoItem({ id: '../x', client: 'A업체', prompt: 'p' })).toBeNull()
    expect(readTodoItem({ id: 't-1', client: '', prompt: 'p' })).toBeNull()
    expect(readTodoItem({ id: 't-1', client: 'A업체', prompt: 'p', status: '이상함', costUsd: 'x' })).toEqual({
      id: 't-1', client: 'A업체', prompt: 'p', status: 'pending', createdAt: 0, startedAt: null, endedAt: null,
      summary: '', error: '', logPath: '', costUsd: null, turns: null, apiMs: null
    })
  })
})

describe('문구', () => {
  const run: TodoRun = {
    runId: 1, phase: 'done', ids: [], position: 5, total: 5, currentId: 'x', currentClient: 'B업체', stage: '',
    startedAt: 0, endedAt: 12 * 60000, stop: 'none', done: 5, failed: 0, skipped: 0, switches: 1, message: ''
  }
  it('runTitle', () => {
    expect(runTitle({ position: 2, total: 5, currentClient: 'B업체' })).toBe('할 일 2/5 · B업체')
    expect(runTitle({ position: 0, total: 3, currentClient: '' })).toBe('할 일 1/3')
  })
  it('finishText', () => {
    expect(finishText(run)).toBe('할 일 5개 완료 (12분 0초)')
    expect(finishText({ ...run, done: 3, failed: 1, skipped: 1 })).toBe('할 일 3개 완료, 1개 실패, 1개 건너뜀 (12분 0초)')
    expect(finishText({ ...run, phase: 'failed', message: '사용량 한도' })).toBe('B업체 할 일 실패: 사용량 한도')
    expect(finishText({ ...run, phase: 'stopped', done: 2 })).toBe('할 일 중단됨: 5개 중 2개 완료 (12분 0초)')
  })
})
