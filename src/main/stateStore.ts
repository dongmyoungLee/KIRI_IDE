import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { STEP_IDS, type DbState, type InterruptedSwitch } from '@shared/switch'
import { readSavedTabs, sameSavedTabs, type SavedClaudeTab } from '@shared/claudeTabs'
import { writeFileAtomic } from './fsUtil'

export interface AppState {
  lastViewed: Record<string, number>
  selected: string
  /** 마지막으로 전환을 마친 업체(코드와 DB 가 이 업체 것이다). 없으면 '' */
  active: string
  /** DB 에 마지막으로 넣은 덤프 */
  db: DbState | null
  /** 진행 중인 전환. 앱이 도중에 꺼지면 남아 있어서 다음 실행 때 알려 준다. */
  switching: InterruptedSwitch | null
  /** 저장소 폴더(repoKey) → 그 폴더로 마지막에 전환한 업체 */
  repoOwners: Record<string, string>
  /** 열려 있는 Claude 탭(탭 순서). 앱을 다시 켜면 이 탭들을 되살려 같은 대화를 이어 연다 */
  claudeTabs: SavedClaudeTab[]
}

export function emptyState(): AppState {
  return { lastViewed: {}, selected: '', active: '', db: null, switching: null, repoOwners: {}, claudeTabs: [] }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function readDb(v: unknown): DbState | null {
  if (!isRecord(v) || typeof v.client !== 'string' || v.client === '') return null
  return { client: v.client, kind: v.kind === 'work' ? 'work' : 'original', at: typeof v.at === 'number' ? v.at : 0, partial: v.partial === true }
}

function readSwitching(v: unknown): InterruptedSwitch | null {
  if (!isRecord(v) || typeof v.to !== 'string') return null
  const step = STEP_IDS.find((id) => id === v.step)
  if (!step) return null
  const mode = v.mode === 'dbOnly' || v.mode === 'dbSave' ? v.mode : 'switch'
  return { mode, from: typeof v.from === 'string' ? v.from : '', to: v.to, step, at: typeof v.at === 'number' ? v.at : 0 }
}

function readStrings(v: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (isRecord(v)) for (const [k, x] of Object.entries(v)) if (typeof x === 'string') out[k] = x
  return out
}

export class StateStore {
  private cache: AppState | null = null
  constructor(private readonly file: string) {}

  get(): AppState {
    if (this.cache) return this.cache
    let state: AppState = emptyState()
    if (existsSync(this.file)) {
      try {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<AppState>
        const lastViewed: Record<string, number> = {}
        if (typeof parsed.lastViewed === 'object' && parsed.lastViewed !== null) {
          for (const [k, v] of Object.entries(parsed.lastViewed)) if (typeof v === 'number') lastViewed[k] = v
        }
        state = {
          lastViewed,
          selected: typeof parsed.selected === 'string' ? parsed.selected : '',
          active: typeof parsed.active === 'string' ? parsed.active : '',
          db: readDb(parsed.db),
          switching: readSwitching(parsed.switching),
          repoOwners: readStrings(parsed.repoOwners),
          claudeTabs: readSavedTabs(parsed.claudeTabs)
        }
      } catch (e: unknown) {
        console.error('state.json 을 읽지 못해 빈 상태로 시작합니다', e)
      }
    }
    this.cache = state
    return state
  }

  /** 업체를 선택한 것으로 기록한다(마지막 선택 시각과 선택된 업체) */
  touch(name: string): void {
    const cur = this.get()
    this.save({ ...cur, lastViewed: { ...cur.lastViewed, [name]: Date.now() }, selected: name })
  }

  /** 등록 해제·삭제된 업체: 선택돼 있었다면 선택을 풀고 활성 업체였다면 비우고, keepHistory 가 아니면 마지막 선택 시각도 지운다 */
  forget(name: string, opt: { keepHistory?: boolean } = {}): void {
    const cur = this.get()
    const lastViewed = { ...cur.lastViewed }
    if (opt.keepHistory !== true) delete lastViewed[name]
    this.save({ ...cur, lastViewed, selected: cur.selected === name ? '' : cur.selected, active: cur.active === name ? '' : cur.active })
  }

  /** 전환 관련 상태(활성 업체, DB 기록, 진행 중인 전환, 저장소 주인)를 바꾼다 */
  patch(next: Partial<Pick<AppState, 'active' | 'db' | 'switching' | 'repoOwners'>>): void {
    this.save({ ...this.get(), ...next })
  }

  /** 열려 있는 Claude 탭 목록을 바꾼다. 달라진 것이 없으면 쓰지 않는다(탭이 바뀔 때마다 불린다) */
  setClaudeTabs(tabs: SavedClaudeTab[]): void {
    const cur = this.get()
    if (sameSavedTabs(cur.claudeTabs, tabs)) return
    this.save({ ...cur, claudeTabs: tabs })
  }

  private save(next: AppState): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileAtomic(this.file, JSON.stringify(next, null, 2))
    } catch (e: unknown) {
      console.error('state.json 을 저장하지 못했습니다', e)
      throw e
    }
    this.cache = next
  }
}
