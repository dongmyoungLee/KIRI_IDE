<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { PublicSettings, SettingsPatch } from '@shared/ipc'
import { DEFAULT_DB_ENV_NAME, TODO_TIMEOUT_RANGE, envNameError, type TerminalSkinId, type ThemeMode, type TodoFailurePolicy } from '@shared/settings'
import { FONT_SIZE_RANGE, type ShellKind } from '@shared/terminal'
import { patternsFromText } from '@shared/runtimeFiles'
import { useSettings } from '@/stores/settings'
import ClaudeAccounts from './ClaudeAccounts.vue'
import { SKIN_LIST } from '@/terminalSkins/skins'
import { SKIN_THUMBS } from '@/terminalSkins/thumbs'

interface Field {
  id: string
  label: string
  mono?: boolean
  browse?: boolean
  placeholder?: string
  warnEmpty?: string
  get: (s: PublicSettings) => string
  patch: (v: string) => SettingsPatch
  validate?: (v: string) => string
}
interface Group { title?: string; fields: Field[] }
interface Section { id: string; title: string; groups: Group[] }

const emit = defineEmits<{ close: [] }>()
const settings = useSettings()

const THEMES: { value: ThemeMode; label: string }[] = [
  { value: 'dark', label: '다크' },
  { value: 'light', label: '라이트' },
  { value: 'system', label: '시스템 설정 따르기' }
]

function validatePort(v: string): string {
  const n = Number(v)
  return /^\d+$/.test(v) && n >= 1 && n <= 65535 ? '' : '포트는 1~65535 사이 숫자여야 합니다.'
}

const SHELLS: { value: ShellKind; label: string }[] = [
  { value: 'powershell', label: 'PowerShell' },
  { value: 'cmd', label: 'cmd' }
]

function validateFontSize(v: string): string {
  const n = Number(v)
  return /^\d+$/.test(v) && n >= FONT_SIZE_RANGE.min && n <= FONT_SIZE_RANGE.max
    ? ''
    : `글꼴 크기는 ${FONT_SIZE_RANGE.min}~${FONT_SIZE_RANGE.max} 사이 숫자여야 합니다.`
}

function validateTimeout(v: string): string {
  const n = Number(v)
  return /^\d+$/.test(v) && n >= TODO_TIMEOUT_RANGE.min && n <= TODO_TIMEOUT_RANGE.max
    ? ''
    : `제한 시간은 ${TODO_TIMEOUT_RANGE.min}~${TODO_TIMEOUT_RANGE.max} 사이 숫자여야 합니다(0 은 제한 없음).`
}

const FAILURE_POLICIES: { value: TodoFailurePolicy; label: string }[] = [
  { value: 'stop', label: '멈춤' },
  { value: 'skip', label: '건너뛰고 계속' }
]

function defaultsFields(kind: 'frontend' | 'backend'): Field[] {
  return [
    { id: `${kind}.path`, label: '폴더', mono: true, browse: true, get: (s) => s.defaults[kind].path, patch: (v) => ({ defaults: { [kind]: { path: v } } }) },
    { id: `${kind}.command`, label: '실행 명령어', mono: true, get: (s) => s.defaults[kind].command, patch: (v) => ({ defaults: { [kind]: { command: v } } }) },
    { id: `${kind}.cwd`, label: '실행 위치', mono: true, get: (s) => s.defaults[kind].cwd, patch: (v) => ({ defaults: { [kind]: { cwd: v } } }) },
    { id: `${kind}.url`, label: '접속 주소', mono: true, get: (s) => s.defaults[kind].url, patch: (v) => ({ defaults: { [kind]: { url: v } } }) }
  ]
}

const TOOL_WARN = '⚠ 찾지 못했습니다. 경로를 직접 지정해 주세요.'

const SECTIONS: Section[] = [
  {
    id: 'folders',
    title: '폴더',
    groups: [{
      fields: [
        { id: 'obsidianClientsDir', label: '옵시디언 업체 폴더', mono: true, browse: true, get: (s) => s.obsidianClientsDir, patch: (v) => ({ obsidianClientsDir: v }) },
        { id: 'dataDir', label: 'IDE 데이터 폴더', mono: true, browse: true, get: (s) => s.dataDir, patch: (v) => ({ dataDir: v }) }
      ]
    }]
  },
  {
    id: 'mysql',
    title: 'MySQL',
    groups: [{
      fields: [
        { id: 'mysql.host', label: '호스트', get: (s) => s.mysql.host, patch: (v) => ({ mysql: { host: v } }) },
        { id: 'mysql.port', label: '포트', get: (s) => String(s.mysql.port), patch: (v) => ({ mysql: { port: Number(v) } }), validate: validatePort },
        { id: 'mysql.user', label: '계정', get: (s) => s.mysql.user, patch: (v) => ({ mysql: { user: v } }) },
        { id: 'mysql.database', label: 'DB명', get: (s) => s.mysql.database, patch: (v) => ({ mysql: { database: v } }) }
      ]
    }]
  },
  {
    id: 'backendDb',
    title: '백엔드 DB 비밀번호',
    groups: [{
      fields: [
        {
          id: 'backendDb.envName', label: '환경 변수 이름', mono: true, placeholder: DEFAULT_DB_ENV_NAME,
          get: (s) => s.backendDb.envName, patch: (v) => ({ backendDb: { envName: v } }), validate: envNameError
        }
      ]
    }]
  },
  {
    id: 'tools',
    title: '실행 파일',
    groups: [{
      fields: [
        { id: 'tools.mysql', label: 'mysql', mono: true, warnEmpty: TOOL_WARN, get: (s) => s.tools.mysql, patch: (v) => ({ tools: { mysql: v } }) },
        { id: 'tools.mysqldump', label: 'mysqldump', mono: true, warnEmpty: TOOL_WARN, get: (s) => s.tools.mysqldump, patch: (v) => ({ tools: { mysqldump: v } }) },
        { id: 'tools.git', label: 'git', mono: true, warnEmpty: TOOL_WARN, get: (s) => s.tools.git, patch: (v) => ({ tools: { git: v } }) }
      ]
    }]
  },
  {
    id: 'terminal',
    title: '터미널',
    groups: [{
      fields: [
        { id: 'terminal.claudeCommand', label: 'Claude 실행 명령어', mono: true, get: (s) => s.terminal.claudeCommand, patch: (v) => ({ terminal: { claudeCommand: v } }) },
        { id: 'terminal.fontSize', label: '글꼴 크기', get: (s) => String(s.terminal.fontSize), patch: (v) => ({ terminal: { fontSize: Number(v) } }), validate: validateFontSize }
      ]
    }]
  },
  {
    id: 'todo',
    title: '할 일',
    groups: [{
      fields: [
        {
          id: 'todo.command', label: '할 일 명령어', mono: true, placeholder: '비어 있으면 위의 Claude 실행 명령어를 씁니다',
          get: (s) => s.todo.command, patch: (v) => ({ todo: { command: v } })
        },
        { id: 'todo.timeoutMin', label: '항목 제한 시간(분)', get: (s) => String(s.todo.timeoutMin), patch: (v) => ({ todo: { timeoutMin: Number(v) } }), validate: validateTimeout }
      ]
    }]
  },
  { id: 'switch', title: '업체 전환', groups: [] },
  {
    id: 'defaults',
    title: '업체 등록 기본값',
    groups: [
      { title: '프론트엔드', fields: defaultsFields('frontend') },
      { title: '백엔드', fields: defaultsFields('backend') }
    ]
  }
]

const ALL_FIELDS: Field[] = SECTIONS.flatMap((s) => s.groups.flatMap((g) => g.fields))

// 입력 중인 값(draft)과 마지막으로 저장된 값(saved). 저장된 값이 바뀐 칸만 draft 를 갱신한다.
const draft = reactive<Record<string, string>>({})
const saved: Record<string, string> = {}
const errors = reactive<Record<string, string>>({})

watch(
  () => settings.data,
  (s) => {
    if (!s) return
    for (const f of ALL_FIELDS) {
      const v = f.get(s)
      if (saved[f.id] !== v) {
        saved[f.id] = v
        draft[f.id] = v
        errors[f.id] = ''
      }
    }
  },
  { immediate: true }
)

const theme = computed<ThemeMode>(() => settings.data?.theme ?? 'system')
const shell = computed<ShellKind>(() => settings.data?.terminal.defaultShell ?? 'powershell')
const hasPassword = computed(() => settings.data?.mysql.hasPassword ?? false)
const password = ref('')

async function commit(f: Field): Promise<void> {
  const v = (draft[f.id] ?? '').trim()
  draft[f.id] = v
  if (v === saved[f.id]) {
    errors[f.id] = ''
    return
  }
  const message = f.validate ? f.validate(v) : ''
  errors[f.id] = message
  if (message !== '') return
  await settings.update(f.patch(v))
}

function onEnter(e: KeyboardEvent): void {
  if (e.isComposing) return
  // blur 가 저장을 일으킨다(Enter 와 blur 가 둘 다 저장하지 않도록 한 곳으로 모은다)
  ;(e.target as HTMLInputElement).blur()
}

async function pick(f: Field): Promise<void> {
  try {
    const dir = await window.api.pickFolder(draft[f.id] ?? '')
    if (dir === null) return
    draft[f.id] = dir
    await commit(f)
  } catch (e: unknown) {
    console.error(e)
    settings.error = '폴더를 선택하지 못했습니다. 다시 시도해 주세요.'
  }
}

async function detect(): Promise<void> {
  try {
    const found = await window.api.detectTools()
    // 못 찾은 항목은 기존에 직접 지정한 경로를 지우지 않도록 건너뛴다.
    const patch: Partial<Record<'mysql' | 'mysqldump' | 'git', string>> = {}
    if (found.mysql !== '') patch.mysql = found.mysql
    if (found.mysqldump !== '') patch.mysqldump = found.mysqldump
    if (found.git !== '') patch.git = found.git
    await settings.update({ tools: patch })
  } catch (e: unknown) {
    console.error(e)
    settings.error = '실행 파일을 찾지 못했습니다. 다시 시도해 주세요.'
  }
}

async function savePassword(plain: string): Promise<void> {
  const ok = await settings.setMysqlPassword(plain)
  if (ok) password.value = ''
}

function onPasswordEnter(e: KeyboardEvent): void {
  if (e.isComposing || password.value === '') return
  void savePassword(password.value)
}

function setTheme(value: ThemeMode): void {
  if (value !== theme.value) void settings.update({ theme: value })
}

function setShell(value: ShellKind): void {
  if (value !== shell.value) void settings.update({ terminal: { defaultShell: value } })
}

// ── 터미널 스킨: 누르면 바로 모든 터미널에 적용된다 ──
const skin = computed<TerminalSkinId>(() => settings.data?.terminal.skin ?? 'default')
const skinEffects = computed(() => settings.data?.terminal.skinEffects ?? true)
const skinSounds = computed(() => settings.data?.terminal.skinSounds ?? false)
function setSkin(value: TerminalSkinId): void {
  if (value !== skin.value) void settings.update({ terminal: { skin: value } })
}
const claudeIntro = computed(() => settings.data?.terminal.claudeIntro ?? true)
function setSkinFlag(key: 'skinEffects' | 'skinSounds' | 'claudeIntro', e: Event): void {
  void settings.update({ terminal: { [key]: (e.target as HTMLInputElement).checked } })
}

const todo = computed(() => settings.data?.todo ?? null)
function setFailurePolicy(value: TodoFailurePolicy): void {
  if (value !== todo.value?.onFailure) void settings.update({ todo: { onFailure: value } })
}
function setTodoFlag(key: 'switchDb' | 'startServers', e: Event): void {
  void settings.update({ todo: { [key]: (e.target as HTMLInputElement).checked } })
}

// ── 전환할 때 버리는 파일(줄마다 glob 하나) ──
const cleanupText = ref('')
let cleanupSaved = ''
watch(
  () => settings.data?.switchCleanup.patterns,
  (p) => {
    const text = (p ?? []).join('\n')
    if (text !== cleanupSaved) {
      cleanupSaved = text
      cleanupText.value = text
    }
  },
  { immediate: true }
)
async function commitCleanup(): Promise<void> {
  const patterns = patternsFromText(cleanupText.value)
  cleanupText.value = patterns.join('\n')
  if (cleanupText.value === cleanupSaved) return
  await settings.update({ switchCleanup: { patterns } })
}

function close(): void {
  // 입력 중인 칸이 있으면 blur 로 먼저 저장시킨 뒤 닫는다.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  emit('close')
}

function onKey(e: KeyboardEvent): void {
  // 이 화면 위에 창(로그아웃 확인, 로그인 창 등)이 떠 있으면 Esc 는 그 창의 것이다
  if (e.key === 'Escape' && !document.querySelector('.dlg')) close()
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <section class="settings" aria-label="설정">
    <div class="inner">
      <div class="head">
        <h1>설정</h1>
        <button class="btn" type="button" title="닫기 (Esc)" @click="close">닫기</button>
      </div>

      <div v-if="settings.error" class="banner" role="alert">{{ settings.error }}</div>

      <div class="sec">
        <h2>화면</h2>
        <div class="line">
          <span id="lab-theme" class="lab">테마</span>
          <div class="seg" role="radiogroup" aria-labelledby="lab-theme">
            <button
              v-for="t in THEMES"
              :key="t.value"
              class="seg-btn"
              :class="{ on: theme === t.value }"
              type="button"
              role="radio"
              :aria-checked="theme === t.value"
              @click="setTheme(t.value)"
            >{{ t.label }}</button>
          </div>
        </div>
      </div>

      <ClaudeAccounts />

      <div v-for="sec in SECTIONS" :key="sec.id" class="sec">
        <h2>{{ sec.title }}</h2>
        <template v-for="(g, gi) in sec.groups" :key="gi">
          <h3 v-if="g.title">{{ g.title }}</h3>
          <div v-for="f in g.fields" :key="f.id" class="field">
            <div class="line">
              <label class="lab" :for="`f-${f.id}`">{{ f.label }}</label>
              <input
                :id="`f-${f.id}`"
                v-model="draft[f.id]"
                class="inp"
                :class="{ mono: f.mono, bad: errors[f.id] }"
                type="text"
                spellcheck="false"
                autocomplete="off"
                :placeholder="f.placeholder"
                :aria-invalid="errors[f.id] ? true : undefined"
                @blur="commit(f)"
                @keydown.enter="onEnter"
              />
              <button v-if="f.browse" class="btn" type="button" @click="pick(f)">찾아보기</button>
            </div>
            <p v-if="errors[f.id]" class="msg err" role="alert">{{ errors[f.id] }}</p>
            <p v-else-if="f.warnEmpty && !draft[f.id]" class="msg warn">{{ f.warnEmpty }}</p>
          </div>
        </template>

        <div v-if="sec.id === 'mysql'" class="line">
          <label class="lab" for="f-mysql-password">비밀번호</label>
          <input
            id="f-mysql-password"
            v-model="password"
            class="inp"
            type="password"
            autocomplete="new-password"
            :placeholder="hasPassword ? '저장됨' : '입력 안 됨'"
            @keydown.enter="onPasswordEnter"
          />
          <button class="btn" type="button" :disabled="password === ''" @click="savePassword(password)">저장</button>
          <button v-if="hasPassword" class="btn ghost danger" type="button" @click="savePassword('')">삭제</button>
        </div>

        <template v-if="sec.id === 'terminal'">
          <div class="line">
            <span id="lab-shell" class="lab">기본 셸</span>
            <div class="seg" role="radiogroup" aria-labelledby="lab-shell">
              <button
                v-for="s in SHELLS"
                :key="s.value"
                class="seg-btn"
                :class="{ on: shell === s.value }"
                type="button"
                role="radio"
                :aria-checked="shell === s.value"
                @click="setShell(s.value)"
              >{{ s.label }}</button>
            </div>
          </div>
          <div class="line top">
            <span id="lab-skin" class="lab">터미널 스킨</span>
            <div class="skins" role="radiogroup" aria-labelledby="lab-skin">
              <button
                v-for="k in SKIN_LIST"
                :key="k.id"
                class="skin"
                :class="{ on: skin === k.id }"
                type="button"
                role="radio"
                :aria-checked="skin === k.id"
                :title="k.hint"
                @click="setSkin(k.id)"
              >
                <img v-if="SKIN_THUMBS[k.id]" class="skin-img" :src="SKIN_THUMBS[k.id]" alt="" draggable="false" />
                <span v-else class="skin-img skin-plain" aria-hidden="true"><i></i><i></i><i></i></span>
                <span class="skin-name">{{ k.name }}</span>
              </button>
            </div>
          </div>
          <p class="msg note">미리보기는 분위기 시안입니다. 터미널 안의 글은 그대로 두고 색·글꼴과 둘레 장식만 바뀝니다.</p>
          <div class="line">
            <span class="lab">반응</span>
            <label class="chk"><input class="cbx" type="checkbox" :checked="skinEffects" @change="setSkinFlag('skinEffects', $event)" /><span>스킨 반응 효과</span></label>
            <label class="chk"><input class="cbx" type="checkbox" :checked="skinSounds" @change="setSkinFlag('skinSounds', $event)" /><span>스킨 효과음</span></label>
            <label class="chk" title="앱을 켠 뒤 처음 여는 Claude 탭에 KIRI 로고 인트로를 2초쯤 보여 줍니다"><input class="cbx" type="checkbox" :checked="claudeIntro" @change="setSkinFlag('claudeIntro', $event)" /><span>시작 인트로</span></label>
          </div>
        </template>

        <template v-if="sec.id === 'todo' && todo">
          <div class="line">
            <span id="lab-todo-fail" class="lab">실패하면</span>
            <div class="seg" role="radiogroup" aria-labelledby="lab-todo-fail">
              <button
                v-for="p in FAILURE_POLICIES"
                :key="p.value"
                class="seg-btn"
                :class="{ on: todo.onFailure === p.value }"
                type="button"
                role="radio"
                :aria-checked="todo.onFailure === p.value"
                @click="setFailurePolicy(p.value)"
              >{{ p.label }}</button>
            </div>
          </div>
          <div class="line">
            <span class="lab">업체가 바뀔 때</span>
            <label class="chk"><input class="cbx" type="checkbox" :checked="todo.switchDb" @change="setTodoFlag('switchDb', $event)" /><span>DB 까지 교체</span></label>
          </div>
          <p class="msg" :class="todo.switchDb ? 'warn' : 'note'">
            {{ todo.switchDb
              ? '켜져 있습니다. 대기열이 업체를 바꿀 때마다 현재 DB 를 작업본으로 저장한 뒤 테이블을 모두 지우고 대상 업체의 덤프(작업본이 있으면 작업본)를 넣습니다.'
              : '꺼져 있으면 브랜치만 바꾸는 가벼운 전환을 합니다(수정사항 보관·복원, 필요하면 npm install). DB 는 건드리지 않습니다.' }}
          </p>
          <div class="line">
            <span class="lab"></span>
            <label class="chk"><input class="cbx" type="checkbox" :checked="todo.startServers" @change="setTodoFlag('startServers', $event)" /><span>서버도 시작</span></label>
          </div>
        </template>

        <div v-if="sec.id === 'switch'" class="line top">
          <label class="lab" for="f-switch-cleanup">전환할 때 버리는 파일</label>
          <textarea
            id="f-switch-cleanup"
            v-model="cleanupText"
            class="inp mono area"
            rows="4"
            spellcheck="false"
            autocomplete="off"
            @blur="commitCleanup"
          />
        </div>

        <p v-if="sec.id === 'backendDb'" class="msg note">
          백엔드 서버를 시작할 때 이 이름의 환경 변수로 비밀번호를 넘깁니다. 비밀번호는 현황 탭의 백엔드 카드에서 정합니다.
        </p>

        <div v-if="sec.id === 'tools'" class="line">
          <span class="lab"></span>
          <button class="btn" type="button" @click="detect">자동 찾기</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings { height: 100%; overflow: auto; min-height: 0; padding: 24px var(--pad) 40px; }
.inner { max-width: 720px; margin: 0 auto; }
.head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
.head h1 { font-size: var(--h2); font-weight: 650; line-height: 1.4; letter-spacing: -.01em; }
.banner {
  margin-bottom: 16px; padding: 8px 12px; border-radius: var(--r);
  background: var(--ti-err); color: var(--err); font-size: var(--fss);
}
.sec { padding: 20px 0; border-top: 1px solid var(--bd); }
.sec h2 { font-size: 15px; font-weight: 600; margin-bottom: 12px; }
.sec h3 { font-size: 12px; font-weight: 600; color: var(--t3); margin: 12px 0 8px; letter-spacing: .04em; }
.field { margin-bottom: 8px; }
.line { display: flex; align-items: center; gap: 8px; min-height: var(--btnh); margin-bottom: 8px; }
.field .line { margin-bottom: 0; }
.lab { width: 140px; flex: none; color: var(--t2); }
.inp {
  flex: 1; min-width: 0; height: var(--btnh); padding: 0 10px; border: 1px solid var(--bd2);
  border-radius: var(--r); background: transparent; color: var(--t1); font-size: var(--fs);
  transition: background-color 120ms ease-out;
}
.inp.mono { font-family: var(--mono); font-size: 12px; }
.inp:hover { background: var(--hover); }
.inp::placeholder { color: var(--t3); }
.inp.bad { border-color: var(--err); }
.msg { margin: 4px 0 0 148px; font-size: var(--fss); }
.msg.err { color: var(--err); }
.msg.warn { color: var(--warn); }
.msg.note { color: var(--t3); margin-top: 0; }
.line.top { align-items: flex-start; }
.line.top .lab { padding-top: 6px; }
.inp.area { height: auto; padding: 6px 10px; line-height: 1.6; resize: vertical; }
.chk { display: inline-flex; align-items: center; gap: 10px; cursor: pointer; }

.skins { flex: 1; display: grid; grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); gap: 10px; }
.skin {
  display: flex; flex-direction: column; gap: 6px; padding: 6px; border: 1px solid var(--bd2); border-radius: var(--r);
  text-align: left; transition: background-color 120ms ease-out, border-color 120ms ease-out;
}
.skin:hover { background: var(--hover); }
.skin:active { background: var(--press); }
.skin.on { border-color: var(--ac); background: var(--ti-neu); box-shadow: 0 0 0 1px var(--ac); }
.skin-img { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: calc(var(--r) - 2px); }
.skin-plain { display: flex; flex-direction: column; justify-content: center; gap: 6px; padding: 0 12px; background: var(--term-bg); border: 1px solid var(--bd); }
.skin-plain i { display: block; height: 4px; border-radius: 2px; background: var(--term-fg); opacity: .5; }
.skin-plain i:nth-child(1) { width: 70%; }
.skin-plain i:nth-child(2) { width: 45%; background: var(--term-green); }
.skin-plain i:nth-child(3) { width: 58%; }
.skin-name { font-size: var(--fss); color: var(--t1); font-weight: 500; }
.skin.on .skin-name { font-weight: 600; }
.line .chk + .chk { margin-left: 16px; }

.seg { display: inline-flex; border: 1px solid var(--bd2); border-radius: var(--r); overflow: hidden; }
.seg-btn {
  height: var(--btnh); padding: 0 14px; color: var(--t2); font-weight: 500;
  transition: background-color 120ms ease-out;
}
.seg-btn + .seg-btn { border-left: 1px solid var(--bd2); }
.seg-btn:hover { background: var(--hover); }
.seg-btn:active { background: var(--press); }
.seg-btn.on { background: var(--ti-neu); color: var(--t1); font-weight: 600; }
.seg-btn:focus-visible { outline-offset: -2px; }
</style>
