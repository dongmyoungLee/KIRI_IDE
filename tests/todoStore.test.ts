import { beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TodoItem } from '../src/shared/todo'
import { TodoFileStore } from '../src/main/todoStore'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'kiri-todos-')) })

function item(id: string, status: TodoItem['status'] = 'pending'): TodoItem {
  return {
    id, client: 'A업체', prompt: '할 일\n둘째 줄', status, createdAt: 1, startedAt: null, endedAt: null,
    summary: '', error: '', logPath: '', costUsd: null, turns: null, apiMs: null
  }
}

describe('TodoFileStore', () => {
  it('파일이 없으면 null, 저장한 목록은 그대로 다시 읽힌다', () => {
    const store = new TodoFileStore(() => dir)
    expect(store.load()).toBeNull()
    store.save([item('t-1'), item('t-2', 'done')])
    expect(new TodoFileStore(() => dir).load()).toEqual([item('t-1'), item('t-2', 'done')])
    expect(existsSync(join(dir, 'todos.json.tmp'))).toBe(false)
    expect(JSON.parse(readFileSync(join(dir, 'todos.json'), 'utf8'))).toMatchObject({ version: 1 })
  })
  it('없는 폴더는 만들어서 저장한다', () => {
    const store = new TodoFileStore(() => join(dir, 'a', 'b'))
    store.save([item('t-1')])
    expect(store.load()).toHaveLength(1)
  })
  it('깨진 파일은 .bak 으로 남기고 빈 목록으로 시작한다', () => {
    writeFileSync(join(dir, 'todos.json'), '{ 깨짐')
    expect(new TodoFileStore(() => dir).load()).toEqual([])
    expect(readFileSync(join(dir, 'todos.json.bak'), 'utf8')).toBe('{ 깨짐')
  })
  it('쓸 수 없는 항목과 겹치는 번호는 버린다', () => {
    writeFileSync(join(dir, 'todos.json'), JSON.stringify({ items: [item('t-1'), { id: '..\\x', client: 'A', prompt: 'p' }, item('t-1'), 42] }))
    expect(new TodoFileStore(() => dir).load()?.map((t) => t.id)).toEqual(['t-1'])
  })
  it('폴더가 바뀌면 다음 읽기부터 새 폴더를 쓴다', () => {
    let current = dir
    const store = new TodoFileStore(() => current)
    store.save([item('t-1')])
    current = join(dir, 'next')
    expect(store.load()).toBeNull()
    expect(store.logPath('t-1')).toBe(join(dir, 'next', 'todo-logs', 't-1.log'))
  })
  it('로그 경로는 번호 모양만 받는다', () => {
    const store = new TodoFileStore(() => dir)
    expect(store.logPath('t-abc-1')).toBe(join(dir, 'todo-logs', 't-abc-1.log'))
    expect(() => store.logPath('..\\..\\x')).toThrow('잘못된 할 일 번호입니다.')
  })
  it('로그를 읽는다: 없으면 빈 글, 크면 끝부분의 온전한 줄만', () => {
    const store = new TodoFileStore(() => dir)
    expect(store.readLog('t-1')).toBe('')
    mkdirSync(store.logDir())
    writeFileSync(store.logPath('t-1'), 'first line\nsecond line\nthird line\n')
    expect(store.readLog('t-1')).toBe('first line\nsecond line\nthird line\n')
    expect(store.readLog('t-1', 20)).toBe('third line\n')
  })
  it('목록에 없는 항목의 로그만 지운다', () => {
    const store = new TodoFileStore(() => dir)
    expect(store.pruneLogs([])).toBe(0)
    mkdirSync(store.logDir())
    for (const name of ['t-1.log', 't-2.log', 'other.log', 't-3.txt']) writeFileSync(join(store.logDir(), name), 'x')
    expect(store.pruneLogs(['t-1'])).toBe(1)
    expect(existsSync(store.logPath('t-1'))).toBe(true)
    expect(existsSync(store.logPath('t-2'))).toBe(false)
    expect(existsSync(join(store.logDir(), 'other.log'))).toBe(true)
    expect(existsSync(join(store.logDir(), 't-3.txt'))).toBe(true)
  })
})
