import { beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeTabKeeper } from '../src/main/claudeTabKeeper'
import { StateStore } from '../src/main/stateStore'
import type { SavedClaudeTab } from '../src/shared/claudeTabs'
import type { TerminalInfo } from '../src/shared/terminal'

const SIDS = ['11111111-2222-4333-8444-555555555555', '22222222-2222-4333-8444-555555555555', '33333333-2222-4333-8444-555555555555']

/** 터미널 관리자 흉내: 목록만 갖고, 바뀔 때마다 알린다(실제 프로세스는 띄우지 않는다) */
class FakeTerminals {
  tabs: TerminalInfo[] = []
  private seq = 0
  onChange: (list: TerminalInfo[]) => void = () => undefined

  list(): TerminalInfo[] {
    return this.tabs.map((t) => ({ ...t }))
  }
  private add(over: Partial<TerminalInfo>): TerminalInfo {
    const info: TerminalInfo = {
      id: `term-${++this.seq}`, client: 'A업체', kind: 'claude', title: 'Claude Code', cwd: '', where: 'backend', addDir: '', state: 'running', exitCode: null, pid: 100 + this.seq,
      account: 'default', sessionId: '', usage: false, context: false, notes: false, resumeFailed: false, ...over
    }
    this.tabs.push(info)
    this.onChange(this.list())
    return info
  }
  open(over: Partial<TerminalInfo>): TerminalInfo {
    return this.add(over)
  }
  restore(tab: SavedClaudeTab): TerminalInfo {
    return this.add({ ...tab, state: 'waiting', pid: null, account: '' })
  }
  patch(id: string, over: Partial<TerminalInfo>): void {
    this.tabs = this.tabs.map((t) => (t.id === id ? { ...t, ...over } : t))
    this.onChange(this.list())
  }
  close(id: string): void {
    this.tabs = this.tabs.filter((t) => t.id !== id)
    this.onChange(this.list())
  }
  killAll(): void {
    this.tabs = []
    this.onChange(this.list())
  }
}

let root: string
let file: string
let be: string
let fe: string

interface World { state: StateStore; terminals: FakeTerminals; keeper: ClaudeTabKeeper }
/** 앱을 한 번 켠 것: 같은 state.json 을 새로 읽고, 터미널은 비어 있다 */
function boot(clients: string[] = ['A업체', 'B업체']): World {
  const state = new StateStore(file)
  const terminals = new FakeTerminals()
  const keeper = new ClaudeTabKeeper({ state, terminals, hasClient: (c) => clients.includes(c), clientsReady: () => clients.length > 0 })
  terminals.onChange = (list) => keeper.sync(list)
  return { state, terminals, keeper }
}
function onDisk(): SavedClaudeTab[] {
  return (JSON.parse(readFileSync(file, 'utf8')) as { claudeTabs: SavedClaudeTab[] }).claudeTabs
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kiri-tabs-'))
  file = join(root, 'state.json')
  be = join(root, 'be')
  fe = join(root, 'fe')
  mkdirSync(be)
  mkdirSync(fe)
})

describe('ClaudeTabKeeper', () => {
  it('탭이 생기거나 닫히거나 세션 ID 가 바뀔 때마다 바로 디스크에 쓴다', () => {
    const w = boot()
    w.keeper.restore()
    const a = w.terminals.open({ cwd: be, addDir: fe, sessionId: SIDS[0] })
    expect(onDisk()).toEqual([{ client: 'A업체', sessionId: SIDS[0], title: 'Claude Code', cwd: be, where: 'backend', addDir: fe }])
    // 셸 탭은 저장하지 않는다
    w.terminals.open({ kind: 'powershell', title: 'PowerShell', cwd: be })
    const b = w.terminals.open({ client: 'B업체', cwd: fe, where: 'frontend', sessionId: SIDS[1] })
    expect(onDisk().map((t) => `${t.client}:${t.sessionId}`)).toEqual([`A업체:${SIDS[0]}`, `B업체:${SIDS[1]}`])
    // 다시 시작해 세션 ID 가 바뀌면 그 ID 로 바뀐다
    w.terminals.patch(a.id, { sessionId: SIDS[2] })
    expect(onDisk().map((t) => t.sessionId)).toEqual([SIDS[2], SIDS[1]])
    // 사용자가 닫으면 빠진다
    w.terminals.close(b.id)
    expect(onDisk().map((t) => t.sessionId)).toEqual([SIDS[2]])
  })

  it('앱을 끄는 동안 탭을 정리해도 저장된 목록은 비워지지 않는다', () => {
    const w = boot()
    w.keeper.restore()
    w.terminals.open({ cwd: be, sessionId: SIDS[0] })
    w.keeper.freeze()
    w.terminals.killAll()
    expect(onDisk().map((t) => t.sessionId)).toEqual([SIDS[0]])
  })

  it('앱을 다시 켜면 같은 업체·같은 순서·같은 이름의 대기 탭으로 되살린다', () => {
    const first = boot()
    first.keeper.restore()
    first.terminals.open({ cwd: be, addDir: fe, sessionId: SIDS[0] })
    first.terminals.open({ cwd: be, addDir: fe, sessionId: SIDS[1], title: 'Claude Code 2' })
    first.terminals.open({ client: 'B업체', cwd: fe, where: 'frontend', sessionId: SIDS[2] })
    first.keeper.freeze()
    first.terminals.killAll()

    const again = boot()
    const restored = again.keeper.restore()
    expect(restored.map((t) => ({ client: t.client, title: t.title, state: t.state, sessionId: t.sessionId, cwd: t.cwd, addDir: t.addDir, pid: t.pid }))).toEqual([
      { client: 'A업체', title: 'Claude Code', state: 'waiting', sessionId: SIDS[0], cwd: be, addDir: fe, pid: null },
      { client: 'A업체', title: 'Claude Code 2', state: 'waiting', sessionId: SIDS[1], cwd: be, addDir: fe, pid: null },
      { client: 'B업체', title: 'Claude Code', state: 'waiting', sessionId: SIDS[2], cwd: fe, addDir: '', pid: null }
    ])
    // 아직 이어 열지 않은 대기 탭도 저장 목록에 그대로 남는다(한 번 더 껐다 켜도 남는다)
    expect(onDisk().map((t) => t.sessionId)).toEqual(SIDS)
    again.keeper.freeze()
    again.terminals.killAll()
    expect(boot().keeper.restore()).toHaveLength(3)
  })

  it('되살리기 전의 빈 목록으로 저장된 탭을 지우지 않는다', () => {
    const first = boot()
    first.keeper.restore()
    first.terminals.open({ cwd: be, sessionId: SIDS[0] })
    const again = boot()
    again.keeper.sync([])
    expect(onDisk().map((t) => t.sessionId)).toEqual([SIDS[0]])
  })

  it('삭제된 업체의 탭과 폴더가 없어진 탭은 되살리지 않고 저장 목록에서도 뺀다', () => {
    const first = boot()
    first.keeper.restore()
    const gone = join(root, 'gone')
    mkdirSync(gone)
    first.terminals.open({ cwd: be, sessionId: SIDS[0] })
    first.terminals.open({ cwd: gone, sessionId: SIDS[1], title: 'Claude Code 2' })
    first.terminals.open({ client: 'B업체', cwd: fe, where: 'frontend', sessionId: SIDS[2] })
    rmSync(gone, { recursive: true })

    const again = boot(['A업체'])
    expect(again.keeper.restore().map((t) => t.sessionId)).toEqual([SIDS[0]])
    expect(onDisk().map((t) => t.sessionId)).toEqual([SIDS[0]])
  })

  it('업체 목록을 하나도 읽지 못했으면 탭을 지우지 않고 그대로 둔다', () => {
    const first = boot()
    first.keeper.restore()
    first.terminals.open({ cwd: be, sessionId: SIDS[0] })
    const again = boot([])
    expect(again.keeper.restore()).toEqual([])
    again.keeper.sync([])
    expect(onDisk().map((t) => t.sessionId)).toEqual([SIDS[0]])
    // 다음에 제대로 켜면 되살아난다
    expect(boot().keeper.restore()).toHaveLength(1)
  })

  it('업체 전환으로 멈춘 탭은 저장 목록에 남고, 업체 삭제로 닫힌 탭은 빠진다', () => {
    const w = boot()
    w.keeper.restore()
    const a = w.terminals.open({ cwd: be, sessionId: SIDS[0] })
    const b = w.terminals.open({ client: 'B업체', cwd: fe, where: 'frontend', sessionId: SIDS[1] })
    // parkByClient('A업체') 가 하는 일: 프로세스만 멈추고 같은 세션의 대기 탭으로 남긴다
    w.terminals.patch(a.id, { state: 'waiting', pid: null, account: '' })
    expect(onDisk().map((t) => `${t.client}:${t.sessionId}`)).toEqual([`A업체:${SIDS[0]}`, `B업체:${SIDS[1]}`])
    // killByClient('B업체')(업체 삭제)가 하는 일: 그 업체의 탭이 목록에서 빠진다
    w.terminals.close(b.id)
    expect(boot().keeper.restore().map((t) => t.client)).toEqual(['A업체'])
  })
})
