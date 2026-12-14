<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { ClientProfile, ServiceConfig } from '@shared/client'
import { validateClientName } from '@shared/clientName'
import type { BranchOption } from '@shared/branchList'
import { errorText } from '@shared/errorText'
import { DEFAULT_SETTINGS } from '@shared/settings'
import BaseDialog from './BaseDialog.vue'
import BranchPicker from './BranchPicker.vue'
import ClientFolderPicker from './ClientFolderPicker.vue'
import { findByFolderName } from '@/clientList'
import { useClients, type DialogMode } from '@/stores/clients'
import { useSettings } from '@/stores/settings'

type Kind = 'frontend' | 'backend'
interface ServiceForm { enabled: boolean; path: string; branch: string; command: string; cwd: string; url: string; buildCommand: string; buildPath: string }

const props = defineProps<{ mode: DialogMode; name?: string }>()
const emit = defineEmits<{ close: [] }>()

const clients = useClients()
const settings = useSettings()

const SERVICES: { kind: Kind; title: string }[] = [
  { kind: 'frontend', title: '프론트엔드' },
  { kind: 'backend', title: '백엔드' }
]

const title = computed(() => {
  if (picking.value) return '옵시디언 폴더 가져오기'
  if (props.mode === 'create') return '새 업체'
  return props.mode === 'register' ? `${props.name ?? ''} 등록` : `${props.name ?? ''} 설정`
})
const submitLabel = computed(() => (props.mode === 'register' || importing.value ? '등록' : props.mode === 'create' ? '만들기' : '저장'))

const existing = props.mode === 'edit' ? clients.list.find((c) => c.name === props.name)?.profile ?? null : null

function initialForm(kind: Kind): ServiceForm {
  const base = settings.data?.defaults[kind] ?? DEFAULT_SETTINGS.defaults[kind]
  const cur: ServiceConfig | null = existing ? existing[kind] : null
  if (cur) return { enabled: true, path: cur.path, branch: cur.branch, command: cur.command, cwd: cur.cwd, url: cur.url, buildCommand: cur.buildCommand ?? '', buildPath: cur.buildPath ?? '' }
  // 새로 채우는 칸의 기본값: 실행·빌드 명령어와 결과 폴더는 흔한 값으로 채워 두고, 접속 주소는 비워 둔다
  return { enabled: existing ? false : true, path: base.path, branch: '', command: 'npm run dev', cwd: base.cwd, url: '', buildCommand: 'npm run build', buildPath: 'dist' }
}

/** 실행 명령어 입력란의 예시(값이 아니다): 설정의 기본 명령어, 비어 있으면 앱 기본값 */
function commandHint(kind: Kind): string {
  const example = (settings.data?.defaults[kind].command ?? '').trim() || DEFAULT_SETTINGS.defaults[kind].command
  return `예: ${example}`
}

const nameInput = ref(props.name ?? '')
const dbPath = ref(existing?.db?.path ?? '')
/** 앱이 실제로 쓰는 로컬 덤프 폴더({데이터 폴더}\{업체}\db). 원본의 .sql 을 여기로 복사한다 */
const defaultDbPath = computed(() => {
  const dataDir = (settings.data?.dataDir ?? '').replace(/[\\/]+$/, '')
  const client = (props.mode === 'create' ? nameInput.value : props.name ?? '').trim()
  return dataDir === '' || client === '' ? '' : `${dataDir}\\${client}\\db`
})
/** 원본 폴더 칸 아래 한 줄: 저장하면 복사가 시작된다는 것, 데이터 폴더가 없으면 그 안내 */
const dbHint = computed<{ text: string; cls: string }>(() => {
  const path = dbPath.value.trim()
  if (path === '') return { text: '', cls: '' }
  if ((settings.data?.dataDir ?? '').trim() === '') return { text: '데이터 폴더를 먼저 설정해 주세요. 그 전에는 DB 를 교체할 수 없습니다.', cls: 'err' }
  if (path === (existing?.db?.path ?? '').trim()) return { text: '', cls: '' }
  return { text: `저장하면 .sql 을 ${defaultDbPath.value} 로 복사합니다.`, cls: 'dim' }
})
const nameTouched = ref(false)
const nameEl = ref<HTMLInputElement | null>(null)

// ── 옵시디언 폴더 가져오기(새 업체일 때만) ──
/** true 이면 폼 대신 가져올 폴더 목록을 보여 준다. 폼에 적어 둔 값은 그대로 남는다. */
const picking = ref(false)
const canImport = computed(() => clients.clientsDir !== null && clients.clientsDir !== '')
const importTitle = computed(() => (canImport.value ? '' : '설정에서 옵시디언 업체 폴더를 먼저 지정해 주세요.'))
/** 적은 이름이 옵시디언에 이미 있는(등록하지 않은) 폴더와 같으면 새로 만들지 않고 그 폴더를 등록한다 */
const importing = computed(() => props.mode === 'create' && findByFolderName(clients.candidates, nameInput.value) !== null)

function onPick(name: string): void {
  nameInput.value = name
  nameTouched.value = true
  closePicker()
}
function closePicker(): void {
  picking.value = false
  void nextTick(() => nameEl.value?.focus())
}
const form = reactive<Record<Kind, ServiceForm>>({ frontend: initialForm('frontend'), backend: initialForm('backend') })
const branches = reactive<Record<Kind, BranchOption[]>>({ frontend: [], backend: [] })
const branchLoading = reactive<Record<Kind, boolean>>({ frontend: false, backend: false })
const branchError = reactive<Record<Kind, string>>({ frontend: '', backend: '' })
const saving = ref(false)
const saveError = ref('')

const nameError = computed(() => {
  if (props.mode !== 'create' || !nameTouched.value) return ''
  const msg = validateClientName(nameInput.value)
  if (msg !== '') return msg
  return findByFolderName(clients.list, nameInput.value) ? '이미 등록된 업체입니다.' : ''
})

/** 저장할 수 없는 첫 번째 이유. 없으면 '' */
const problem = computed(() => {
  if (props.mode === 'create') {
    const msg = validateClientName(nameInput.value)
    if (msg !== '') return msg
    if (findByFolderName(clients.list, nameInput.value)) return '이미 등록된 업체입니다.'
  }
  const used = SERVICES.filter((s) => form[s.kind].enabled)
  if (used.length === 0) return '프론트엔드나 백엔드 중 하나 이상을 사용해야 합니다.'
  for (const s of used) {
    const f = form[s.kind]
    if (f.path.trim() === '') return `${s.title}의 폴더를 입력해 주세요.`
    if (f.branch.trim() === '') return `${s.title}의 브랜치를 입력해 주세요.`
    if (f.command.trim() === '') return `${s.title}의 실행 명령어를 입력해 주세요.`
  }
  return ''
})

// 폴더가 바뀌면 브랜치 후보를 다시 불러온다. 입력 중에는 잠깐 기다린다.
const seqs: Record<Kind, number> = { frontend: 0, backend: 0 }
const timers: Partial<Record<Kind, ReturnType<typeof setTimeout>>> = {}

async function refresh(kind: Kind): Promise<void> {
  const mine = ++seqs[kind]
  const path = form[kind].path.trim()
  if (!form[kind].enabled || path === '') {
    branches[kind] = []
    branchError[kind] = ''
    branchLoading[kind] = false
    return
  }
  branchLoading[kind] = true
  try {
    const found = await window.api.listBranches(path)
    if (mine !== seqs[kind]) return
    branches[kind] = found
    branchError[kind] = ''
  } catch (e: unknown) {
    if (mine !== seqs[kind]) return
    console.error(e)
    branches[kind] = []
    branchError[kind] = errorText(e)
  } finally {
    if (mine === seqs[kind]) branchLoading[kind] = false
  }
}

/** 새로 고침 버튼: 기다리지 않고 바로 다시 불러온다 */
function reload(kind: Kind): void {
  clearTimeout(timers[kind])
  void refresh(kind)
}

/** 브랜치 목록이 없는 까닭(오류가 아닌 안내) */
function branchHint(kind: Kind): string {
  if (!form[kind].enabled) return ''
  if (form[kind].path.trim() === '') return '폴더를 입력하면 브랜치를 불러옵니다.'
  if (!branchLoading[kind] && branchError[kind] === '' && branches[kind].length === 0) return '브랜치가 없는 저장소입니다. 이름을 직접 적어 주세요.'
  return ''
}

function schedule(kind: Kind): void {
  clearTimeout(timers[kind])
  timers[kind] = setTimeout(() => { void refresh(kind) }, 350)
}

for (const s of SERVICES) {
  watch(() => [form[s.kind].path, form[s.kind].enabled], () => schedule(s.kind))
  void refresh(s.kind)
}
onBeforeUnmount(() => {
  for (const s of SERVICES) clearTimeout(timers[s.kind])
})

async function browseDb(): Promise<void> {
  try {
    const picked = await window.api.pickFolder(dbPath.value.trim() || defaultDbPath.value)
    if (picked) dbPath.value = picked
  } catch (e: unknown) {
    console.error(e)
    saveError.value = errorText(e)
  }
}

async function browse(kind: Kind): Promise<void> {
  try {
    const picked = await window.api.pickFolder(form[kind].path)
    if (picked) form[kind].path = picked
  } catch (e: unknown) {
    console.error(e)
    saveError.value = errorText(e)
  }
}

function toConfig(f: ServiceForm): ServiceConfig | null {
  if (!f.enabled) return null
  const config: ServiceConfig = { path: f.path.trim(), branch: f.branch.trim(), command: f.command.trim(), cwd: f.cwd.trim() || '.', url: f.url.trim() }
  // 빌드 항목은 적었을 때만 저장한다
  if (f.buildCommand.trim() !== '') config.buildCommand = f.buildCommand.trim()
  if (f.buildPath.trim() !== '') config.buildPath = f.buildPath.trim()
  return config
}

async function save(): Promise<void> {
  if (problem.value !== '' || saving.value) return
  saving.value = true
  saveError.value = ''
  const profile: ClientProfile = {
    frontend: toConfig(form.frontend),
    backend: toConfig(form.backend),
    favorite: existing?.favorite ?? false
  }
  if (dbPath.value.trim() !== '') profile.db = { path: dbPath.value.trim() }
  try {
    await clients.saveProfile(props.mode, props.mode === 'create' ? nameInput.value.trim() : props.name ?? '', profile)
    emit('close')
  } catch (e: unknown) {
    console.error(e)
    saveError.value = errorText(e)
  } finally {
    saving.value = false
  }
}

function onOpen(open: boolean): void {
  if (open) return
  // 폴더 목록에서 Esc 나 바깥 클릭은 창을 닫지 않고 폼으로 돌아간다
  if (picking.value) closePicker()
  else emit('close')
}
</script>

<template>
  <BaseDialog :open="true" :title="title" :width="560" top="6%" @update:open="onOpen">
    <ClientFolderPicker v-if="picking" :candidates="clients.candidates" @pick="onPick" @back="closePicker" />
    <div v-show="!picking" class="cd-body">
      <div v-if="mode === 'create'" class="field">
        <label for="cd-name">업체 이름</label>
        <div class="with-btn">
          <input
            id="cd-name"
            ref="nameEl"
            v-model="nameInput"
            class="in"
            type="text"
            autocomplete="off"
            spellcheck="false"
            :aria-invalid="nameError !== ''"
            @input="nameTouched = true"
            @blur="nameTouched = true"
          />
          <button class="btn" type="button" :disabled="!canImport" :title="importTitle" @click="picking = true">옵시디언 폴더 가져오기</button>
        </div>
        <p v-if="nameError" class="hint err">{{ nameError }}</p>
        <p v-else-if="importing" class="hint dim">옵시디언에 있는 폴더를 등록합니다. 폴더와 노트는 그대로 둡니다.</p>
        <p v-else-if="!canImport" class="hint dim">{{ importTitle }}</p>
      </div>

      <section v-for="s in SERVICES" :key="s.kind" class="svc" :class="{ off: !form[s.kind].enabled }">
        <div class="svc-h">
          <h3>{{ s.title }}</h3>
          <label class="use">
            <input v-model="form[s.kind].enabled" class="cbx" type="checkbox" />
            <span>사용</span>
          </label>
        </div>
        <fieldset class="svc-b" :disabled="!form[s.kind].enabled">
          <div class="field">
            <label :for="`${s.kind}-path`">폴더</label>
            <div class="with-btn">
              <input :id="`${s.kind}-path`" v-model="form[s.kind].path" class="in mono" type="text" autocomplete="off" spellcheck="false" />
              <button class="btn" type="button" @click="browse(s.kind)">찾아보기</button>
            </div>
          </div>
          <div class="two">
            <div class="field">
              <label :for="`${s.kind}-branch`">브랜치</label>
              <BranchPicker
                :id="`${s.kind}-branch`"
                v-model="form[s.kind].branch"
                :branches="branches[s.kind]"
                :error="form[s.kind].enabled ? branchError[s.kind] : ''"
                :hint="branchHint(s.kind)"
                :loading="branchLoading[s.kind]"
                :can-refresh="form[s.kind].path.trim() !== ''"
                @refresh="reload(s.kind)"
              />
            </div>
            <div class="field">
              <label :for="`${s.kind}-cwd`">실행 위치</label>
              <input :id="`${s.kind}-cwd`" v-model="form[s.kind].cwd" class="in mono" type="text" autocomplete="off" spellcheck="false" />
            </div>
          </div>
          <div class="field">
            <label :for="`${s.kind}-cmd`">실행 명령어</label>
            <input :id="`${s.kind}-cmd`" v-model="form[s.kind].command" class="in mono" type="text" autocomplete="off" spellcheck="false" :placeholder="commandHint(s.kind)" />
          </div>
          <div class="field">
            <label :for="`${s.kind}-url`">접속 주소</label>
            <input :id="`${s.kind}-url`" v-model="form[s.kind].url" class="in mono" type="text" autocomplete="off" spellcheck="false" />
          </div>
          <div class="two">
            <div class="field">
              <label :for="`${s.kind}-build`">빌드 명령어</label>
              <input :id="`${s.kind}-build`" v-model="form[s.kind].buildCommand" class="in mono" type="text" autocomplete="off" spellcheck="false" placeholder="npm run build" />
            </div>
            <div class="field">
              <label :for="`${s.kind}-out`">빌드 결과 폴더</label>
              <input :id="`${s.kind}-out`" v-model="form[s.kind].buildPath" class="in mono" type="text" autocomplete="off" spellcheck="false" placeholder="dist" />
            </div>
          </div>
        </fieldset>
      </section>

      <section class="svc">
        <div class="svc-h"><h3>DB</h3></div>
        <div class="svc-b">
          <div class="field">
            <label for="db-path">가져올 원본 폴더</label>
            <div class="with-btn">
              <input id="db-path" v-model="dbPath" class="in mono" type="text" autocomplete="off" spellcheck="false" />
              <button class="btn" type="button" @click="browseDb">찾아보기</button>
            </div>
            <p v-if="dbHint.text !== ''" class="hint" :class="dbHint.cls">{{ dbHint.text }}</p>
          </div>
        </div>
      </section>
    </div>

    <div v-if="saveError && !picking" class="banner-err" role="alert">{{ saveError }}</div>

    <div v-show="!picking" class="cd-foot">
      <div class="btns">
        <button class="btn" type="button" @click="emit('close')">취소</button>
        <button class="btn pri" type="button" :disabled="problem !== '' || saving" @click="save">{{ submitLabel }}</button>
      </div>
      <p v-if="problem" class="reason">{{ problem }}</p>
    </div>
  </BaseDialog>
</template>

<style scoped>
.cd-body { padding: 16px 24px 4px; overflow: auto; min-height: 0; display: flex; flex-direction: column; gap: 14px; }
.cd-body .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.cd-body .field > label { font-size: 12px; color: var(--t2); }
.cd-body .in {
  width: 100%; height: 30px; padding: 0 10px; border: 1px solid var(--bd2); border-radius: var(--r);
  background: transparent; font-size: var(--fs);
}
.cd-body .in.mono { font-size: 12px; }
.cd-body .in:disabled { color: var(--t3); cursor: not-allowed; }
.cd-body .hint { font-size: 12px; line-height: 1.5; }
.cd-body .hint.err { color: var(--err); }
.cd-body .hint.dim { color: var(--t3); }
.cd-body .in::placeholder { color: var(--t3); }
.cd-body .with-btn { display: flex; gap: 6px; }
.cd-body .with-btn .btn { height: 30px; flex: none; }
.cd-body .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.cd-body .svc { border: 1px solid var(--bd); border-radius: var(--r); }
.cd-body .svc-h { display: flex; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--bd); }
.cd-body .svc-h h3 { font-size: 13px; font-weight: 600; margin-right: auto; }
.cd-body .use { display: flex; align-items: center; gap: 8px; font-size: var(--fs); cursor: pointer; }
.cd-body .svc-b { border: 0; padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.cd-body .svc.off .svc-b { opacity: .5; }
.cd-body .svc.off .svc-h { border-bottom-color: transparent; }
.banner-err {
  margin: 8px 24px 0; padding: 8px 12px; border-radius: var(--r); background: var(--ti-err); color: var(--err);
  font-size: var(--fss); line-height: 1.5; user-select: text; flex: none;
}
.cd-foot { padding: 14px 24px 18px; flex: none; }
.cd-foot .btns { display: flex; justify-content: flex-end; gap: 8px; }
.cd-foot .reason { margin-top: 8px; text-align: right; font-size: 12px; color: var(--t3); }
</style>
