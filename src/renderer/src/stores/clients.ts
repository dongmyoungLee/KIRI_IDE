import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { ClientProfile, ClientSummary } from '@shared/client'
import type { ExplorerTarget } from '@shared/ipc'
import { errorText } from '@shared/errorText'
import { useSettings } from '@/stores/settings'
import { findByFolderName, splitClients } from '@/clientList'

export type DialogMode = 'register' | 'create' | 'edit'
export interface DialogRequest { mode: DialogMode; name: string }
/** 선택을 바꾸기 전에 호출된다. false 를 돌려주면 선택을 바꾸지 않는다. */
export type LeaveGuard = () => Promise<boolean>

export const useClients = defineStore('clients', () => {
  const settings = useSettings()

  /** 옵시디언 업체 폴더의 하위 폴더 전부(등록 여부와 상관없이) */
  const all = ref<ClientSummary[]>([])
  const split = computed(() => splitClients(all.value))
  /** 등록된 업체(설정 오류 포함). 화면의 목록·선택·전환·할 일은 모두 이것만 쓴다. */
  const list = computed<ClientSummary[]>(() => split.value.listed)
  /** 폴더만 있고 등록하지 않은 것: "옵시디언 폴더 가져오기" 후보 */
  const candidates = computed<ClientSummary[]>(() => split.value.candidates)
  const selected = ref('')
  const loading = ref(false)
  const loaded = ref(false)
  const error = ref('')
  const dialog = ref<DialogRequest | null>(null)

  const selectedClient = computed<ClientSummary | null>(() => list.value.find((c) => c.name === selected.value) ?? null)
  /** 설정을 아직 못 읽었으면 null, 읽었으면 업체 폴더 경로('' 이면 미설정) */
  const clientsDir = computed<string | null>(() => (settings.data ? settings.data.obsidianClientsDir : null))

  let seq = 0
  let guard: LeaveGuard | null = null
  let started = false

  async function load(): Promise<void> {
    const mine = ++seq
    loading.value = true
    try {
      const next = await window.api.listClients()
      if (mine !== seq) return
      all.value = next
      error.value = ''
      // 저장돼 있던 선택이 사라졌거나 등록되지 않은 폴더면 선택 없음으로 둔다
      if (selected.value !== '' && !list.value.some((c) => c.name === selected.value)) selected.value = ''
    } catch (e: unknown) {
      if (mine !== seq) return
      console.error(e)
      error.value = errorText(e)
    } finally {
      if (mine === seq) {
        loading.value = false
        loaded.value = true
      }
    }
  }

  async function init(): Promise<void> {
    if (started) return
    started = true
    window.api.onClientsChanged(() => { void load() })
    watch(clientsDir, (dir, prev) => {
      if (dir !== null && dir !== prev) void load()
    })
    try {
      selected.value = await window.api.getSelectedClient()
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
    await load()
  }

  function upsert(summary: ClientSummary): void {
    const idx = all.value.findIndex((c) => c.name === summary.name)
    if (idx < 0) all.value = [...all.value, summary]
    else all.value = all.value.map((c, i) => (i === idx ? summary : c))
  }

  function setLeaveGuard(fn: LeaveGuard | null): void {
    guard = fn
  }

  /** 업체를 선택한다. 저장 안 한 변경이 있어 사용자가 취소하면 false. */
  async function select(name: string): Promise<boolean> {
    if (name === selected.value) return true
    // 등록하지 않은 폴더는 선택할 수 없다
    if (name !== '' && !list.value.some((c) => c.name === name)) return false
    if (guard && !(await guard())) return false
    selected.value = name
    try {
      await window.api.selectClient(name)
      all.value = all.value.map((c) => (c.name === name ? { ...c, lastViewed: Date.now() } : c))
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
    return true
  }

  async function toggleFavorite(name: string): Promise<void> {
    const target = list.value.find((c) => c.name === name)
    if (!target || target.status !== 'registered' || !target.profile) return
    try {
      upsert(await window.api.setFavorite(name, !target.profile.favorite))
      error.value = ''
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  /**
   * 등록·생성·편집 저장. 실패하면 던진다(창이 문구를 보여 준다).
   * 새 업체의 이름이 옵시디언에 이미 있는 등록 안 된 폴더와 같으면 폴더를 새로 만들지 않고 그 폴더를 등록한다.
   */
  async function saveProfile(mode: DialogMode, name: string, profile: ClientProfile): Promise<void> {
    const folder = mode === 'create' ? findByFolderName(candidates.value, name) : null
    const summary = mode === 'create' && !folder
      ? await window.api.createClient(name, profile)
      : await window.api.registerClient(folder ? folder.name : name, profile)
    upsert(summary)
    if (mode === 'create') await select(summary.name)
  }

  /** 등록 해제·삭제 전: 보고 있던 업체라면 저장 안 한 편집을 확인하고 선택을 푼다. 사용자가 취소하면 false */
  async function leave(name: string): Promise<boolean> {
    if (name !== selected.value) return true
    if (guard && !(await guard())) return false
    selected.value = ''
    return true
  }

  /** 등록 해제. 실패하면 던진다(확인 창이 문구를 보여 준다). */
  async function unregister(name: string): Promise<void> {
    if (!(await leave(name))) return
    upsert(await window.api.unregisterClient(name))
    error.value = ''
  }

  /** 업체 삭제(휴지통). 실패하면 던진다. */
  async function remove(name: string): Promise<void> {
    if (!(await leave(name))) return
    await window.api.removeClient(name)
    all.value = all.value.filter((c) => c.name !== name)
    error.value = ''
  }

  async function openFolder(target: ExplorerTarget, name: string): Promise<void> {
    try {
      await window.api.openInExplorer(target, name)
      error.value = ''
    } catch (e: unknown) {
      console.error(e)
      error.value = errorText(e)
    }
  }

  function openDialog(mode: DialogMode, name = ''): void {
    dialog.value = { mode, name }
  }
  function closeDialog(): void {
    dialog.value = null
  }
  function clearError(): void {
    error.value = ''
  }

  return {
    list, candidates, selected, selectedClient, loading, loaded, error, dialog, clientsDir,
    load, init, select, toggleFavorite, saveProfile, unregister, remove, openFolder, openDialog, closeDialog, setLeaveGuard, clearError
  }
})
