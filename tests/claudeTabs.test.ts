import { describe, expect, it } from 'vitest'
import { isResumeFailure, readSavedTabs, restorableTabs, sameSavedTabs, savedTabsOf, type SavedClaudeTab } from '../src/shared/claudeTabs'
import { CLAUDE_AUTH_CLIENT } from '../src/shared/claudeAccount'
import type { TerminalInfo } from '../src/shared/terminal'

const SID = '11111111-2222-4333-8444-555555555555'
const SID2 = '22222222-2222-4333-8444-555555555555'
const SID3 = '33333333-2222-4333-8444-555555555555'
const ESC = String.fromCharCode(27)

function info(id: string, over: Partial<TerminalInfo> = {}): TerminalInfo {
  return {
    id, client: 'A업체', kind: 'claude', title: 'Claude Code', cwd: 'C:\\w\\be', where: 'backend', addDir: 'C:\\w\\fe', state: 'running', exitCode: null, pid: 1,
    account: 'default', sessionId: SID, usage: true, context: true, notes: false, resumeFailed: false, ...over
  }
}
function saved(over: Partial<SavedClaudeTab> = {}): SavedClaudeTab {
  return { client: 'A업체', sessionId: SID, title: 'Claude Code', cwd: 'C:\\w\\be', where: 'backend', addDir: 'C:\\w\\fe', ...over }
}

describe('저장할 Claude 탭', () => {
  it('Claude 탭만, 연 순서대로, 다시 여는 데 필요한 것만 담는다(계정은 담지 않는다)', () => {
    const list = [
      info('t1'), info('t2', { kind: 'powershell', sessionId: '', title: 'PowerShell' }),
      info('t3', { client: 'B업체', sessionId: SID2, title: 'Claude Code', where: 'frontend', cwd: 'C:\\w\\fe', addDir: '' })
    ]
    expect(savedTabsOf(list)).toEqual([saved(), saved({ client: 'B업체', sessionId: SID2, where: 'frontend', cwd: 'C:\\w\\fe', addDir: '' })])
    expect(Object.keys(savedTabsOf(list)[0]).sort()).toEqual(['addDir', 'client', 'cwd', 'sessionId', 'title', 'where'])
  })
  it('세션 ID 를 모르는 탭과 로그인 창의 터미널은 뺀다', () => {
    expect(savedTabsOf([info('t1', { sessionId: '' }), info('t2', { client: CLAUDE_AUTH_CLIENT })])).toEqual([])
  })
  it('아직 이어 열지 않은 대기 탭과 스스로 끝난 탭은 그대로 남긴다', () => {
    const list = [info('t1', { state: 'waiting', pid: null, account: '' }), info('t2', { state: 'exited', pid: null, sessionId: SID2, title: 'Claude Code 2' })]
    expect(savedTabsOf(list).map((t) => t.sessionId)).toEqual([SID, SID2])
  })
  it('같은 목록인지 견준다', () => {
    expect(sameSavedTabs([saved()], [saved()])).toBe(true)
    expect(sameSavedTabs([saved()], [saved({ sessionId: SID2 })])).toBe(false)
    expect(sameSavedTabs([saved(), saved({ sessionId: SID2 })], [saved({ sessionId: SID2 }), saved()])).toBe(false)
  })
})

describe('저장된 Claude 탭 읽기', () => {
  it('배열이 아니면 빈 목록', () => {
    for (const v of [undefined, null, 'x', 3, { a: 1 }]) expect(readSavedTabs(v)).toEqual([])
  })
  it('깨진 항목은 버리고 빠진 값은 기본값으로 채운다', () => {
    const raw = [
      null, 'x', [], { client: '', sessionId: SID, cwd: 'C:\\w' }, { client: 'A업체', sessionId: 'not-a-session', cwd: 'C:\\w' },
      { client: 'A업체', sessionId: SID, cwd: 7 }, { client: 'A업체', sessionId: SID2, cwd: 'C:\\w', where: '옆', title: 5, addDir: null }, saved()
    ]
    expect(readSavedTabs(raw)).toEqual([{ client: 'A업체', sessionId: SID2, title: '', cwd: 'C:\\w', where: 'backend', addDir: '' }, saved()])
  })
  it('같은 세션이 두 번 나오면 처음 것만 쓴다', () => {
    expect(readSavedTabs([saved(), saved({ client: 'B업체' })])).toEqual([saved()])
  })
})

describe('되살릴 Claude 탭', () => {
  const always = (): boolean => true
  it('없어진 업체의 탭과 시작 폴더가 없어진 탭은 뺀다', () => {
    const list = [saved(), saved({ client: 'B업체', sessionId: SID2 }), saved({ sessionId: SID3, cwd: 'C:\\gone' })]
    const out = restorableTabs(list, (c) => c === 'A업체', (p) => p !== 'C:\\gone')
    expect(out).toEqual([saved()])
  })
  it('함께 열던 폴더만 없어졌으면 그 폴더 없이 되살린다', () => {
    expect(restorableTabs([saved()], always, (p) => p === 'C:\\w\\be')).toEqual([saved({ addDir: '' })])
  })
  it('순서와 이름을 지키고, 이름이 비었거나 겹치면 번호를 다시 매긴다', () => {
    const list = [saved({ title: 'Claude Code 2' }), saved({ sessionId: SID2, title: 'Claude Code 2' }), saved({ sessionId: SID3, title: '' }), saved({ client: 'B업체', title: 'Claude Code 2' })]
    expect(restorableTabs(list, always, always).map((t) => `${t.client}:${t.title}`))
      .toEqual(['A업체:Claude Code 2', 'A업체:Claude Code', 'A업체:Claude Code 3', 'B업체:Claude Code 2'])
  })
})

describe('이어 열기 실패 알아채기', () => {
  it('줄 머리의 "No conversation found" 를 알아챈다(색 코드와 커서 이동이 섞여 있어도)', () => {
    expect(isResumeFailure(`C:\\w\\be>claude --resume ${SID}\r\nNo conversation found with session ID: ${SID}\r\n`)).toBe(true)
    expect(isResumeFailure(`PS C:\\w> claude --resume ${SID}${ESC}[5;1H${ESC}[31mNo conversation found with session ID: ${SID}${ESC}[0m`)).toBe(true)
    expect(isResumeFailure(`\nNo conversation found with session ID: ${SID}`)).toBe(true)
  })
  it('이어 열린 화면과 대화 내용에 든 같은 글은 실패로 보지 않는다', () => {
    expect(isResumeFailure(`C:\\w\\be>claude --resume ${SID}\r\nFAKE_CLAUDE 대화형 · 이어 열기 · session ${SID}\r\n`)).toBe(false)
    expect(isResumeFailure('> 아까 No conversation found 오류가 났어\r\n')).toBe(false)
    expect(isResumeFailure(`${ESC}[5;3H● No conversation found 라고 나옵니다`)).toBe(false)
    expect(isResumeFailure('')).toBe(false)
    // 출력의 맨 앞은 잘린 조각일 수 있으므로 줄 머리로 보지 않는다
    expect(isResumeFailure('No conversation found 라고 나옵니다')).toBe(false)
  })
})
