import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { buildBand, emptyBuildSnapshot, idleBuild, isBuildBusy, type BuildBand, type BuildSnapshot, type BuildStatus } from '@shared/build'
import { SERVICE_IDS, type ServiceId } from '@shared/server'
import { errorText } from '@shared/errorText'

/** 이번 빌드 묶음: 누가(업체) 무엇을(서비스) 언제부터 빌드했는지. 현황 탭 상단의 진행 띠가 이것을 보여 준다 */
interface BuildBatch { client: string; ids: ServiceId[]; since: number }

export const useBuilds = defineStore('builds', () => {
  const snapshot = ref<BuildSnapshot>(emptyBuildSnapshot())
  /** 빌드 상태로는 드러나지 않는 실패(프로필을 못 읽음, 전환 중 등)의 문구 */
  const error = ref('')
  /** 진행 띠의 묶음. 사용자가 닫거나 다음 빌드를 시작할 때까지 남는다 */
  const batch = ref<BuildBatch | null>(null)
  /** 경과 시간 표시용 지금 시각. 빌드가 도는 동안 1초마다 바뀐다 */
  const now = ref(Date.now())

  let started = false

  /** 그 업체에서 본 빌드 상태. 다른 업체가 돌린 빌드면 빌드한 적 없는 것으로 본다. */
  function statusFor(client: string, id: ServiceId): BuildStatus {
    const s = snapshot.value[id]
    return client !== '' && s.client === client ? s : idleBuild()
  }
  /** 그 서비스 칸에서 (어느 업체든) 빌드가 돌고 있는지 */
  function busy(id: ServiceId): boolean {
    return isBuildBusy(snapshot.value[id])
  }

  /** 그 업체의 진행 띠. 묶음이 없거나 다른 업체의 것이면 null */
  function bandFor(client: string): BuildBand | null {
    const b = batch.value
    if (!b || b.client !== client) return null
    return buildBand(b.ids.map((id) => ({ id, status: statusFor(client, id) })), b.since, now.value)
  }

  // ── 1초 시계: 묶음이 진행 중이거나 어느 칸이든 빌드 중일 때만 돈다 ──
  let ticker: ReturnType<typeof setInterval> | null = null
  const ticking = computed(() => SERVICE_IDS.some((id) => busy(id)) || (batch.value !== null && bandFor(batch.value.client)?.phase === 'running'))
  watch(ticking, (on) => {
    if (on && ticker === null) {
      now.value = Date.now()
      ticker = setInterval(() => { now.value = Date.now() }, 1000)
    } else if (!on && ticker !== null) {
      clearInterval(ticker)
      ticker = null
      now.value = Date.now()
    }
  })

  async function init(): Promise<void> {
    if (started) return
    started = true
    try {
      window.api.onBuildStatus((next) => { snapshot.value = next })
      snapshot.value = await window.api.buildSnapshot()
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  /** 묶음 안에서 끝내 시작하지 못한 서비스(전환 중이라 막힘 등)는 띠에서 뺀다 */
  function dropNeverStarted(b: BuildBatch): void {
    if (batch.value !== b) return
    const ids = b.ids.filter((id) => { const s = statusFor(b.client, id); return s.state !== 'idle' && s.startedAt >= b.since })
    batch.value = ids.length === 0 ? null : { ...b, ids }
  }

  // 빌드의 성공·실패는 상태(snapshot)와 로그에 남으므로 결과값은 따로 쓰지 않는다
  async function run(b: BuildBatch, fn: () => Promise<unknown>): Promise<void> {
    error.value = ''
    now.value = Date.now()
    batch.value = b
    try {
      await fn()
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    } finally {
      dropNeverStarted(batch.value ?? b)
    }
  }

  /** 한 서비스를 빌드한다. 같은 업체의 묶음이 아직 돌고 있으면 그 묶음에 더한다 */
  function build(client: string, id: ServiceId): Promise<void> {
    if (busy(id)) return Promise.resolve()
    const cur = batch.value
    const joining = cur !== null && cur.client === client && bandFor(client)?.phase === 'running'
    const b: BuildBatch = joining && cur
      ? { ...cur, ids: cur.ids.includes(id) ? cur.ids : [...cur.ids, id] }
      : { client, ids: [id], since: Date.now() }
    return run(b, () => window.api.startBuild(client, id))
  }
  /** 빌드 명령어가 있는 서비스(ids)를 모두 빌드한다. includeDb 면 납품 폴더에 현재 DB 도 내보낸다. 이미 묶음이 돌고 있으면 아무것도 하지 않는다 */
  function buildAll(client: string, ids: ServiceId[], includeDb = false): Promise<void> {
    if (ids.length === 0 || ids.some((id) => busy(id))) return Promise.resolve()
    return run({ client, ids: [...ids], since: Date.now() }, () => window.api.startAllBuilds(client, includeDb))
  }
  const stop = (id: ServiceId): Promise<void> => guard(async () => {
    const r = await window.api.stopBuild(id)
    if (!r.ok) throw new Error(r.error)
  })
  /** 묶음에서 돌고 있는 빌드를 모두 중지한다 */
  const stopBatch = (): Promise<void> => guard(async () => {
    const ids = (batch.value?.ids ?? []).filter((id) => busy(id))
    const results = await Promise.all(ids.map((id) => window.api.stopBuild(id)))
    const failed = results.find((r) => !r.ok)
    if (failed && !failed.ok) throw new Error(failed.error)
  })
  const openFolder = (id: ServiceId): Promise<void> => guard(() => window.api.openBuildFolder(id))
  /** 끝난 진행 띠를 닫는다(돌고 있으면 닫지 않는다) */
  function dismiss(): void {
    const b = batch.value
    if (b && bandFor(b.client)?.phase !== 'running') batch.value = null
  }

  async function guard(fn: () => Promise<unknown>): Promise<void> {
    error.value = ''
    try {
      await fn()
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  return { snapshot, error, now, init, statusFor, busy, bandFor, build, buildAll, stop, stopBatch, openFolder, dismiss }
})
