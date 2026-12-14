import { statSync } from 'node:fs'
import { restorableTabs, savedTabsOf, type SavedClaudeTab } from '@shared/claudeTabs'
import type { TerminalInfo } from '@shared/terminal'

export interface TabKeeperDeps {
  /** 저장된 탭 목록을 읽고 쓰는 곳(state.json) */
  state: { get(): { claudeTabs: SavedClaudeTab[] }; setClaudeTabs(tabs: SavedClaudeTab[]): void }
  terminals: { restore(tab: SavedClaudeTab): TerminalInfo; list(): TerminalInfo[] }
  /** 그 업체가 아직 있는지 */
  hasClient: (client: string) => boolean
  /** 업체 목록을 믿을 수 있는지(하나도 읽히지 않으면 false). 없으면 항상 믿는다 */
  clientsReady?: () => boolean
  isDirectory?: (path: string) => boolean
}

function isDirectoryOnDisk(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * 열려 있는 Claude 탭을 앱을 껐다 켜도 남게 한다.
 *   저장: 탭이 생기거나 닫히거나 세션 ID 가 바뀔 때마다(터미널 목록이 바뀔 때마다) 바로 쓴다. 앱이 비정상 종료돼도 남는다.
 *   복원: 앱을 켤 때 "이어 열기 대기" 탭으로 되살린다. 프로세스는 그 탭이 화면에 보일 때 띄운다.
 * 앱을 끄는 동안 탭을 정리(종료)하는 것은 사용자가 닫은 것이 아니므로, freeze 뒤에는 저장하지 않는다.
 */
export class ClaudeTabKeeper {
  /** 복원을 마친 뒤에만 저장한다(그 전의 빈 목록으로 저장된 탭을 지우지 않게) */
  private armed = false
  private frozen = false

  constructor(private readonly deps: TabKeeperDeps) {}

  /** 앱을 켤 때 한 번: 저장된 탭을 되살린다. 업체나 폴더가 없어진 탭은 되살리지 않고 저장 목록에서도 뺀다. */
  restore(): TerminalInfo[] {
    const restored: TerminalInfo[] = []
    // 업체 목록을 읽지 못했으면(데이터 폴더가 잠시 안 보이는 경우 등) 탭을 지우지 않고 이번 실행에서는 손대지 않는다
    if (this.deps.clientsReady && !this.deps.clientsReady()) return restored
    try {
      const tabs = restorableTabs(this.deps.state.get().claudeTabs, this.deps.hasClient, this.deps.isDirectory ?? isDirectoryOnDisk)
      for (const tab of tabs) restored.push(this.deps.terminals.restore(tab))
    } catch (e: unknown) {
      console.error('Claude 탭을 되살리지 못했습니다', e)
    }
    this.armed = true
    this.sync(this.deps.terminals.list())
    return restored
  }

  /** 터미널 목록이 바뀔 때마다 부른다 */
  sync(list: readonly TerminalInfo[]): void {
    if (!this.armed || this.frozen) return
    try {
      this.deps.state.setClaudeTabs(savedTabsOf(list))
    } catch (e: unknown) {
      console.error('Claude 탭 목록을 저장하지 못했습니다', e)
    }
  }

  /** 앱 종료가 시작됐다. 이 뒤로 탭이 정리되어도 저장된 목록은 그대로 둔다. */
  freeze(): void {
    this.frozen = true
  }
}
