import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StateStore, emptyState } from '../src/main/stateStore'

let file: string
beforeEach(() => { file = join(mkdtempSync(join(tmpdir(), 'siide-st-')), 'state.json') })

describe('StateStore', () => {
  it('파일이 없으면 빈 상태', () => {
    expect(new StateStore(file).get()).toEqual(emptyState())
  })
  it('touch 는 시각과 선택을 저장하고 다시 읽힌다', () => {
    const s = new StateStore(file)
    s.touch('가나다(동탄)')
    const again = new StateStore(file).get()
    expect(again.selected).toBe('가나다(동탄)')
    expect(again.lastViewed['가나다(동탄)']).toBeGreaterThan(0)
    expect(existsSync(file + '.tmp')).toBe(false)
  })
  it('forget 은 그 업체의 선택과 기록을 지우고, 다른 업체는 그대로 둔다', () => {
    const s = new StateStore(file)
    s.touch('A업체')
    s.touch('B업체')
    s.forget('B업체')
    const again = new StateStore(file).get()
    expect(again.selected).toBe('')
    expect(Object.keys(again.lastViewed)).toEqual(['A업체'])
    s.touch('A업체')
    s.forget('B업체', { keepHistory: true })
    expect(new StateStore(file).get().selected).toBe('A업체')
  })
  it('forget 의 keepHistory 는 선택만 풀고 마지막 선택 시각은 남긴다', () => {
    const s = new StateStore(file)
    s.touch('A업체')
    s.forget('A업체', { keepHistory: true })
    const again = new StateStore(file).get()
    expect(again.selected).toBe('')
    expect(again.lastViewed['A업체']).toBeGreaterThan(0)
  })
  it('깨진 파일은 빈 상태로 시작한다', () => {
    writeFileSync(file, '{ 깨짐')
    expect(new StateStore(file).get()).toEqual(emptyState())
  })
  it('전환 상태를 저장하고 다시 읽는다', () => {
    const s = new StateStore(file)
    s.touch('A업체')
    s.patch({ active: 'A업체', db: { client: 'A업체', kind: 'work', at: 10, partial: false }, repoOwners: { 'c:\w\fe': 'A업체' } })
    s.patch({ switching: { mode: 'switch', from: 'A업체', to: 'B업체', step: 'dbImport', at: 20 } })
    const again = new StateStore(file).get()
    expect(again.active).toBe('A업체')
    expect(again.selected).toBe('A업체')
    expect(again.db).toEqual({ client: 'A업체', kind: 'work', at: 10, partial: false })
    expect(again.switching).toEqual({ mode: 'switch', from: 'A업체', to: 'B업체', step: 'dbImport', at: 20 })
    expect(again.repoOwners).toEqual({ 'c:\w\fe': 'A업체' })
    s.patch({ switching: null })
    expect(new StateStore(file).get().switching).toBeNull()
  })
  it('예전 형식의 파일은 전환 상태가 비어 있는 것으로 읽는다', () => {
    writeFileSync(file, JSON.stringify({ lastViewed: { 'A업체': 5 }, selected: 'A업체' }))
    expect(new StateStore(file).get()).toEqual({ ...emptyState(), lastViewed: { 'A업체': 5 }, selected: 'A업체' })
  })
  it('잘못된 값은 버린다', () => {
    writeFileSync(file, JSON.stringify({ active: 3, db: { client: '' }, switching: { to: 'B업체', step: '없는단계' }, repoOwners: { a: 1, b: 'B업체' } }))
    expect(new StateStore(file).get()).toEqual({ ...emptyState(), repoOwners: { b: 'B업체' } })
  })
  it('열려 있는 Claude 탭 목록을 저장하고 다시 읽는다(다른 상태는 그대로 둔다)', () => {
    const s = new StateStore(file)
    s.touch('A업체')
    const tabs = [
      { client: 'A업체', sessionId: '11111111-2222-4333-8444-555555555555', title: 'Claude Code', cwd: 'C:\\w\\be', where: 'backend' as const, addDir: 'C:\\w\\fe' },
      { client: 'B업체', sessionId: '22222222-2222-4333-8444-555555555555', title: 'Claude Code', cwd: 'C:\\w\\fe', where: 'frontend' as const, addDir: '' }
    ]
    s.setClaudeTabs(tabs)
    const again = new StateStore(file)
    expect(again.get().claudeTabs).toEqual(tabs)
    expect(again.get().selected).toBe('A업체')
    // 업체 선택 등 다른 저장이 탭 목록을 지우지 않는다
    again.touch('B업체')
    again.patch({ active: 'B업체' })
    again.forget('A업체')
    expect(new StateStore(file).get().claudeTabs).toEqual(tabs)
    again.setClaudeTabs([])
    expect(new StateStore(file).get().claudeTabs).toEqual([])
  })
  it('Claude 탭 목록이 달라지지 않았으면 파일을 다시 쓰지 않는다', () => {
    const s = new StateStore(file)
    s.setClaudeTabs([])
    expect(existsSync(file)).toBe(false)
  })
  it('Claude 탭 목록의 깨진 항목은 버린다', () => {
    const good = { client: 'A업체', sessionId: '11111111-2222-4333-8444-555555555555', title: 'Claude Code 2', cwd: 'C:\\w\\be', where: 'backend', addDir: '' }
    writeFileSync(file, JSON.stringify({ claudeTabs: [null, 3, { client: 'A업체' }, { ...good, sessionId: 'abc; calc' }, { ...good, cwd: '' }, good, good] }))
    expect(new StateStore(file).get().claudeTabs).toEqual([good])
    writeFileSync(file, JSON.stringify({ claudeTabs: { client: 'A업체' } }))
    expect(new StateStore(file).get().claudeTabs).toEqual([])
  })
  it('활성 업체를 지우면 활성 기록도 비운다', () => {
    const s = new StateStore(file)
    s.patch({ active: 'A업체' })
    s.forget('B업체')
    expect(s.get().active).toBe('A업체')
    s.forget('A업체', { keepHistory: true })
    expect(new StateStore(file).get().active).toBe('')
  })
})
