import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { SERVICE_IDS, type ServiceId } from '@shared/server'
import {
  GIT_ACTION_LABELS, GIT_LOG_MAX, GIT_LOG_PAGE,
  type GitAction, type GitActionType, type GitCommitDetail, type GitDiffTarget, type GitFile, type GitLogData, type GitRepoState, type GitRepoView
} from '@shared/git'
import type { FileDiff } from '@shared/gitDiff'
import { errorText } from '@shared/errorText'
import { useClients } from '@/stores/clients'
import { useSwitch } from '@/stores/switch'

/** 작업 폴더 파일이 속한 구역 */
export type FileZone = 'unstaged' | 'staged'
/** diff 패널로 보고 있는 작업 폴더 파일 */
export interface GitSelection { zone: FileZone; path: string }
/** diff 패널에 띄운 파일 */
export interface DiffFile { file: GitFile; target: GitDiffTarget }
export interface GitNotice { ok: boolean; action: GitActionType; text: string }

type PerService<T> = Record<ServiceId, T>
const perService = <T>(make: () => T): PerService<T> => ({ frontend: make(), backend: make() })

/** 성공 알림을 자동으로 지우기까지의 시간 */
const NOTICE_HIDE_MS = 6000

export const useGit = defineStore('git', () => {
  const clients = useClients()
  const sw = useSwitch()

  /** 보고 있는 저장소 */
  const service = ref<ServiceId>('backend')
  const views = ref<PerService<GitRepoView | null>>(perService(() => null))
  // 커밋이 많아 깊은 반응성을 걸지 않고 통째로 바꾼다
  const logs = shallowRef<PerService<GitLogData | null>>(perService(() => null))
  const limits = ref<PerService<number>>(perService(() => GIT_LOG_PAGE))
  const loading = ref(false)
  const logLoading = ref(false)
  const logError = ref('')

  /** diff 패널로 보고 있는 작업 폴더 파일(커밋의 파일을 보고 있으면 null) */
  const selection = ref<GitSelection | null>(null)
  /** 그래프에서 펼쳐 둔 커밋의 해시. 없으면 '' */
  const expanded = ref('')
  /** 왼쪽 "커밋됨" 목록에서 가리킨 커밋(그래프에서 강조한다) */
  const hoverHash = ref('')
  /** 그래프가 펼친 커밋으로 스크롤해야 할 때마다 올라간다 */
  const revealTick = ref(0)
  const detail = shallowRef<GitCommitDetail | null>(null)
  const detailLoading = ref(false)
  const detailError = ref('')
  const diffFile = ref<DiffFile | null>(null)
  const diff = shallowRef<FileDiff | null>(null)
  const diffLoading = ref(false)
  const diffError = ref('')

  /** 진행 중인 동작(없으면 null) */
  const acting = ref<GitActionType | null>(null)
  const notice = ref<GitNotice | null>(null)

  /** 지금 화면에 담긴 것이 어느 업체의 것인지 */
  let owner = ''
  let statusSeq = 0
  let logSeq = 0
  let detailSeq = 0
  let diffSeq = 0
  /** 서비스별로 마지막에 읽은 그래프의 기준(업체, 브랜치 위치, 개수) */
  const logKeys: PerService<string> = perService(() => '')
  let noticeTimer: ReturnType<typeof setTimeout> | null = null

  const view = computed<GitRepoView | null>(() => views.value[service.value])
  const repo = computed<GitRepoState | null>(() => (view.value?.ok ? view.value.repo : null))
  const log = computed<GitLogData | null>(() => logs.value[service.value])
  /** 탭 배지: 푸시 안 된 커밋 수(프론트와 백이 같은 저장소면 한 번만 센다) */
  const unpushedTotal = computed(() => {
    const seen = new Set<string>()
    let n = 0
    for (const id of SERVICE_IDS) {
      const v = views.value[id]
      if (!v?.ok || seen.has(v.repo.root)) continue
      seen.add(v.repo.root)
      n += v.repo.unpushedCount
    }
    return n
  })
  /** 쓰기 동작을 막는 이유. 할 수 있으면 '' */
  const blocked = computed(() => (sw.locked ? sw.lockReason : acting.value !== null ? `${GIT_ACTION_LABELS[acting.value]} 진행 중입니다.` : ''))

  /** diff 패널을 닫는다(펼친 커밋은 그대로 둔다) */
  function closeDiff(): void {
    diffSeq++
    selection.value = null
    diffFile.value = null
    diff.value = null
    diffError.value = ''
    diffLoading.value = false
  }

  /** 펼친 커밋을 접는다 */
  function collapseCommit(): void {
    detailSeq++
    expanded.value = ''
    detail.value = null
    detailError.value = ''
    detailLoading.value = false
  }

  function clearSelection(): void {
    closeDiff()
    collapseCommit()
    hoverHash.value = ''
  }

  function setNotice(next: GitNotice | null): void {
    if (noticeTimer !== null) clearTimeout(noticeTimer)
    noticeTimer = null
    notice.value = next
    if (next?.ok) noticeTimer = setTimeout(() => { noticeTimer = null; notice.value = null }, NOTICE_HIDE_MS)
  }

  /** 업체가 바뀌었으면 앞 업체의 내용을 비운다 */
  function adopt(client: string): void {
    if (client === owner) return
    owner = client
    statusSeq++
    logSeq++
    views.value = perService(() => null)
    logs.value = perService(() => null)
    limits.value = perService(() => GIT_LOG_PAGE)
    for (const id of SERVICE_IDS) logKeys[id] = ''
    logError.value = ''
    clearSelection()
    setNotice(null)
    // 폴더가 등록된 쪽을 먼저 보여 준다(둘 다 있으면 백엔드)
    const profile = clients.list.find((c) => c.name === client)?.profile ?? null
    service.value = profile && !profile.backend && profile.frontend ? 'frontend' : 'backend'
  }

  async function loadLog(client: string, id: ServiceId, force: boolean): Promise<void> {
    const v = views.value[id]
    if (!v?.ok) return
    const key = `${client}\n${v.repo.refsKey}\n${limits.value[id]}`
    if (!force && logKeys[id] === key && logs.value[id] !== null) return
    const mine = ++logSeq
    logLoading.value = true
    try {
      const next = await window.api.gitLog(client, id, limits.value[id])
      if (mine !== logSeq || client !== owner) return
      logs.value = { ...logs.value, [id]: next }
      logKeys[id] = key
      logError.value = ''
    } catch (e: unknown) {
      if (mine !== logSeq) return
      console.error(e)
      logError.value = errorText(e)
    } finally {
      if (mine === logSeq) logLoading.value = false
    }
  }

  /** 보고 있는 파일이 목록에서 사라졌으면 닫고, 남아 있으면 내용을 다시 읽는다 */
  function syncSelection(): void {
    const sel = selection.value
    if (sel === null) return
    const r = repo.value
    const file = r ? r[sel.zone].find((f) => f.path === sel.path) : undefined
    if (!file) closeDiff()
    else void openWorkFile(sel.zone, file, true)
  }

  /**
   * 두 저장소의 상태를 다시 읽는다. withLog 면 보고 있는 저장소의 그래프도(브랜치 위치가 바뀌었을 때만) 다시 읽는다.
   * quiet 는 주기적으로 확인할 때: 보고 있는 diff 는 건드리지 않는다.
   */
  async function refresh(opt: { withLog: boolean; quiet?: boolean; forceLog?: boolean }): Promise<void> {
    const client = clients.selected
    adopt(client)
    if (client === '') return
    const mine = ++statusSeq
    if (opt.quiet !== true) loading.value = true
    try {
      const next = await Promise.all(SERVICE_IDS.map((id) => window.api.gitStatus(client, id)))
      if (mine !== statusSeq || client !== owner) return
      const out = perService<GitRepoView | null>(() => null)
      SERVICE_IDS.forEach((id, i) => { out[id] = next[i] })
      views.value = out
      if (opt.quiet !== true) syncSelection()
      if (opt.withLog) await loadLog(client, service.value, opt.forceLog === true)
    } catch (e: unknown) {
      if (mine !== statusSeq) return
      console.error(e)
      const message = errorText(e)
      views.value = perService<GitRepoView | null>(() => ({ ok: false, path: '', problem: 'error', message }))
    } finally {
      if (mine === statusSeq) loading.value = false
    }
  }

  function setService(id: ServiceId): void {
    if (id === service.value) return
    service.value = id
    clearSelection()
    logError.value = ''
    if (owner !== '') void loadLog(owner, id, false)
  }

  async function loadMore(): Promise<void> {
    const id = service.value
    if (owner === '' || logLoading.value) return
    limits.value[id] = Math.min(limits.value[id] + GIT_LOG_PAGE, GIT_LOG_MAX)
    await loadLog(owner, id, false)
  }

  async function loadDiff(file: GitFile, target: GitDiffTarget, keep: boolean): Promise<void> {
    const client = owner
    const id = service.value
    const mine = ++diffSeq
    diffFile.value = { file, target }
    if (!keep) diff.value = null
    diffError.value = ''
    diffLoading.value = !keep
    try {
      const next = await window.api.gitDiff(client, id, target)
      if (mine !== diffSeq) return
      diff.value = next
    } catch (e: unknown) {
      if (mine !== diffSeq) return
      console.error(e)
      diff.value = null
      diffError.value = errorText(e)
    } finally {
      if (mine === diffSeq) diffLoading.value = false
    }
  }

  /** 변경 사항 / 스테이지된 변경 사항의 파일 diff 를 패널로 연다 */
  function openWorkFile(zone: FileZone, file: GitFile, keep = false): Promise<void> {
    selection.value = { zone, path: file.path }
    const target: GitDiffTarget = zone === 'staged'
      ? { kind: 'staged', path: file.path, oldPath: file.oldPath }
      : file.code === '?' ? { kind: 'untracked', path: file.path } : { kind: 'unstaged', path: file.path }
    return loadDiff(file, target, keep)
  }

  /** 펼친 커밋의 파일 diff 를 패널로 연다 */
  function openCommitFile(file: GitFile): Promise<void> {
    const d = detail.value
    if (!d) return Promise.resolve()
    selection.value = null
    return loadDiff(file, { kind: 'commit', hash: d.hash, path: file.path, oldPath: file.oldPath }, false)
  }

  /** 그래프에서 커밋을 펼쳐 메시지와 바뀐 파일을 읽는다 */
  async function expandCommit(hash: string): Promise<void> {
    const client = owner
    const id = service.value
    if (client === '') return
    collapseCommit()
    const mine = ++detailSeq
    expanded.value = hash
    detailLoading.value = true
    try {
      const next = await window.api.gitCommit(client, id, hash)
      if (mine !== detailSeq) return
      detail.value = next
    } catch (e: unknown) {
      if (mine !== detailSeq) return
      console.error(e)
      detailError.value = errorText(e)
    } finally {
      if (mine === detailSeq) detailLoading.value = false
    }
  }

  /** 그래프의 커밋을 누를 때: 펼쳐져 있으면 접고, 아니면 펼친다 */
  function toggleCommit(hash: string): Promise<void> {
    if (expanded.value !== hash) return expandCommit(hash)
    collapseCommit()
    return Promise.resolve()
  }

  /** 다른 곳(왼쪽 "커밋됨" 목록, 부모 링크)에서 커밋을 고를 때: 그래프에서 펼치고 그 줄로 스크롤한다 */
  function revealCommit(hash: string): Promise<void> {
    revealTick.value++
    return expanded.value === hash ? Promise.resolve() : expandCommit(hash)
  }

  /** stage, commit, push 등을 실행하고 상태를 다시 읽는다. 성공하면 true */
  async function act(action: GitAction): Promise<boolean> {
    const client = owner
    const id = service.value
    if (client === '') return false
    if (blocked.value !== '') {
      setNotice({ ok: false, action: action.type, text: blocked.value })
      return false
    }
    acting.value = action.type
    let ok = false
    try {
      const r = await window.api.gitAction(client, id, action)
      ok = r.ok
      if (client === owner) {
        // 파일 단위 add 는 목록이 바로 바뀌므로 성공 알림을 띄우지 않는다
        const silent = r.ok && (action.type === 'stage' || action.type === 'unstage' || action.type === 'stageAll' || action.type === 'unstageAll')
        setNotice(silent ? null : { ok: r.ok, action: action.type, text: r.ok ? r.output : r.error })
      }
    } catch (e: unknown) {
      console.error(e)
      if (client === owner) setNotice({ ok: false, action: action.type, text: errorText(e) })
    } finally {
      acting.value = null
    }
    if (client === owner) await refresh({ withLog: true })
    return ok
  }

  return {
    service, views, logs, limits, loading, logLoading, logError, selection, expanded, hoverHash, revealTick, detail, detailLoading, detailError,
    diffFile, diff, diffLoading, diffError, acting, notice, view, repo, log, unpushedTotal, blocked,
    refresh, setService, loadMore, toggleCommit, revealCommit, collapseCommit, openWorkFile, openCommitFile, closeDiff, clearSelection, act,
    clearNotice: (): void => setNotice(null)
  }
})
