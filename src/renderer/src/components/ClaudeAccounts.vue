<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { CircleAlert, CircleCheck, CircleX, LoaderCircle, TriangleAlert } from 'lucide-vue-next'
import { accountNameProblem, agoText, authSummary, type ClaudeAccountView } from '@shared/claudeAccount'
import { NOT_INSTALLED_TEXT, NO_GIT_TEXT } from '@shared/claudeInstall'
import { useClaude } from '@/stores/claude'
import { useSettings } from '@/stores/settings'
import { useSwitch } from '@/stores/switch'
import BaseDialog from './BaseDialog.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import ClaudeUsageBars from './ClaudeUsageBars.vue'
import ClaudeUsageRefresh from './ClaudeUsageRefresh.vue'
import iconClaude from '../assets/brand/tab-claude.svg'

/** 설정 화면의 "Claude 계정" 구역. 로그인은 Claude Code 가 하고, 앱은 계정마다 설정 폴더를 따로 줄 뿐이다. */
const claude = useClaude()
const settings = useSettings()
const sw = useSwitch()

const root = ref<HTMLElement | null>(null)

// ── 계정 추가 ──
// 이름이나 이메일을 묻지 않는다: 계정을 만들고 바로 Claude Code 의 로그인을 띄운다. 이름은 나중에 바꿀 수 있다.
const addError = ref('')
const busy = ref(false)

async function startAdd(): Promise<void> {
  if (busy.value) return
  busy.value = true
  addError.value = ''
  try {
    await claude.addAndLogin()
  } catch (e: unknown) {
    console.error('계정을 추가하지 못했습니다', e)
    addError.value = '계정을 추가하지 못했습니다.'
  } finally {
    busy.value = false
  }
}

// ── 이름 변경 ──
const renaming = ref('')
const renameValue = ref('')
const renameError = ref('')

function startRename(a: ClaudeAccountView): void {
  renaming.value = a.id
  renameValue.value = a.name
  renameError.value = ''
  void nextTick(() => root.value?.querySelector<HTMLInputElement>('.rename-inp')?.select())
}

async function submitRename(a: ClaudeAccountView): Promise<void> {
  const name = renameValue.value.trim()
  if (name === a.name) {
    renaming.value = ''
    return
  }
  const problem = accountNameProblem(name, claude.accounts.filter((x) => x.id !== a.id).map((x) => x.name))
  renameError.value = problem
  if (problem !== '') return
  if (await claude.rename(a.id, name)) renaming.value = ''
}

// ── 로그아웃, 제거 ──
const confirmLogout = ref<ClaudeAccountView | null>(null)
const confirmRemove = ref<ClaudeAccountView | null>(null)

async function doLogout(): Promise<void> {
  const a = confirmLogout.value
  confirmLogout.value = null
  if (a) await claude.logout(a.id)
}

async function doRemove(): Promise<void> {
  const a = confirmRemove.value
  confirmRemove.value = null
  if (a) await claude.remove(a.id)
}

function statusClass(a: ClaudeAccountView): string {
  if (!a.auth) return ''
  return a.auth.state === 'in' ? 'run' : a.auth.state === 'out' ? 'warn' : 'err'
}

/** 카드의 상태 한 줄: "로그인됨 · dev@example.com · Max 20x". 아직 한 번도 읽지 못했고 읽는 중이면 "확인 중…" */
function statusText(a: ClaudeAccountView): string {
  if (a.checking && !a.auth) return '확인 중…'
  return authSummary(a.auth)
}

/** 조직 · 로그인 방식 가운데 있는 것만(상태 줄 아래의 덧붙임) */
function who(a: ClaudeAccountView): string {
  if (!a.auth || a.auth.state !== 'in') return ''
  return [a.auth.org, a.auth.authMethod].filter((t) => t !== '').join(' · ')
}

/** 로그인 버튼: 로그인돼 있으면 숨긴다. 로그아웃 버튼: 로그인돼 있지 않으면 숨긴다. 확인 실패이거나 아직 모르면 둘 다 보인다 */
function canLogin(a: ClaudeAccountView): boolean {
  return a.auth?.state !== 'in'
}
function canLogout(a: ClaudeAccountView): boolean {
  return a.auth?.state !== 'out'
}

function hintOf(a: ClaudeAccountView): string {
  return claude.usageHint && claude.usageHint.id === a.id ? claude.usageHint.text : ''
}

function expires(a: ClaudeAccountView): string {
  const at = a.auth?.state === 'in' ? a.auth.expiresAt : null
  return at === null ? '' : `로그인 만료 ${new Date(at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })}`
}

/** 계정을 바꿀 수 없는 이유(할 일 실행 중, 업체 전환 중) */
const switchLock = computed(() => (sw.locked ? `${sw.lockReason} 끝난 뒤에 계정을 바꿀 수 있습니다.` : ''))

// 상단의 "계정 관리"로 들어왔으면 이 구역이 보이게 한다
watch(() => claude.focusTick, () => {
  void nextTick(() => root.value?.scrollIntoView({ block: 'start' }))
})

onMounted(() => {
  if (claude.focusTick > 0) void nextTick(() => root.value?.scrollIntoView({ block: 'start' }))
  // 이 구역을 열 때 한 번 로그인 상태를 다시 읽는다(주기적으로 읽지는 않는다)
  void claude.refresh(null)
})
</script>

<template>
  <div ref="root" class="cl" aria-label="Claude 계정">
    <div class="cl-head">
      <h2><img class="ci" :src="iconClaude" alt="" aria-hidden="true" />Claude 계정</h2>
      <button v-if="claude.missing" class="btn pri" type="button" data-act="install" @click="claude.openInstall()">Claude Code 설치</button>
      <button v-else class="btn" type="button" :disabled="busy" @click="startAdd">계정 추가</button>
    </div>

    <div v-if="claude.missing" class="band warn inst" role="alert" data-install="missing">
      <TriangleAlert :size="14" aria-hidden="true" />
      <div class="inst-tx">
        <span>{{ NOT_INSTALLED_TEXT }} 설치한 뒤에 계정을 추가하고 로그인할 수 있습니다.</span>
        <span v-if="claude.state.install.gitMissing" class="inst-sub">{{ NO_GIT_TEXT }}</span>
      </div>
      <button class="btn" type="button" :disabled="claude.state.install.checking" @click="claude.checkInstall()">재확인</button>
    </div>
    <p v-else-if="claude.state.install.version" class="ver">Claude Code {{ claude.state.install.version }}</p>

    <p v-if="claude.state.envOverrides.length > 0" class="band warn" role="alert">
      <TriangleAlert :size="14" aria-hidden="true" />
      <span>환경 변수 <b class="mono">{{ claude.state.envOverrides.join(', ') }}</b> 가 잡혀 있습니다. 환경 변수가 로그인보다 우선하므로, 어느 계정을 골라도 이 값으로 인증됩니다.</span>
    </p>
    <p v-if="claude.error" class="band err" role="alert">
      <span>{{ claude.error }}</span>
      <button class="btn" type="button" @click="claude.clearError()">닫기</button>
    </p>
    <ul v-if="claude.notes.length > 0" class="band warn notes" role="status">
      <li v-for="n in claude.notes" :key="n">{{ n }}</li>
      <li><button class="btn" type="button" @click="claude.notes = []">닫기</button></li>
    </ul>

    <p v-if="addError" class="msg err" role="alert">{{ addError }}</p>

    <p v-if="claude.accounts.length === 0 && !claude.missing" class="note">연결된 계정이 없습니다. "계정 추가"를 누르면 브라우저에서 로그인합니다.</p>
    <ul class="cards">
      <li v-for="a in claude.accounts" :key="a.id" class="card" :class="{ on: a.id === claude.state.active }" :data-account="a.id">
        <div class="top">
          <form v-if="renaming === a.id" class="rename" @submit.prevent="submitRename(a)">
            <input v-model="renameValue" class="inp rename-inp" type="text" maxlength="30" spellcheck="false" :aria-label="`${a.name} 의 새 이름`" @keydown.esc.stop="renaming = ''" />
            <button class="btn pri" type="submit">저장</button>
            <button class="btn" type="button" @click="renaming = ''">취소</button>
          </form>
          <template v-else>
            <img class="ci" :src="iconClaude" alt="" aria-hidden="true" />
            <b class="nm">{{ a.name }}</b>
            <span v-if="a.id === claude.state.active" class="tag info">현재 계정</span>
          </template>
        </div>
        <p v-if="renaming === a.id && renameError" class="msg err" role="alert">{{ renameError }}</p>

        <p class="auth" :class="statusClass(a)" role="status" :data-auth="a.auth?.state ?? 'unknown'">
          <LoaderCircle v-if="a.checking && !a.auth" class="spin" :size="15" aria-hidden="true" />
          <CircleCheck v-else-if="a.auth?.state === 'in'" :size="15" aria-hidden="true" />
          <CircleX v-else-if="a.auth?.state === 'error'" :size="15" aria-hidden="true" />
          <CircleAlert v-else :size="15" aria-hidden="true" />
          <span>{{ statusText(a) }}</span>
          <LoaderCircle v-if="a.checking && a.auth" class="spin dim" :size="13" aria-label="상태 확인 중" />
        </p>
        <p v-if="who(a)" class="who">{{ who(a) }}</p>
        <p v-if="a.auth?.state === 'error' && !a.checking" class="msg err">{{ a.auth.error || '상태를 확인하지 못했습니다.' }}</p>
        <p class="sub">
          <span v-if="expires(a)">{{ expires(a) }}</span>
          <span v-if="a.auth && !a.checking">상태 {{ agoText(a.auth.checkedAt, claude.now).replace('마지막 ', '') }}</span>
        </p>

        <div v-if="a.auth?.state !== 'out'" class="urow">
          <ClaudeUsageBars :usage="a.usage" :limit-at="a.limitAt" :now="claude.now" :probing="a.probing" :error="a.usageError" :hint="hintOf(a)" />
          <ClaudeUsageRefresh :id="a.id" :probing="a.probing" />
        </div>

        <div class="acts">
          <button
            v-if="a.id !== claude.state.active"
            class="btn pri"
            type="button"
            :disabled="switchLock !== '' || claude.switching"
            :title="switchLock"
            @click="claude.requestSwitch(a.id)"
          >사용</button>
          <button v-if="canLogin(a)" class="btn" :class="{ pri: a.auth?.state === 'out' && a.id === claude.state.active }" type="button" data-act="login" @click="claude.openLogin(a.id, a.auth?.email ?? '')">로그인</button>
          <button v-if="canLogout(a)" class="btn" type="button" data-act="logout" @click="confirmLogout = a">로그아웃</button>
          <button class="btn" type="button" :disabled="a.checking" @click="claude.refresh(a.id)">상태 새로 고침</button>
          <button class="btn ghost" type="button" @click="startRename(a)">이름 변경</button>
          <button
            v-if="a.kind === 'profile'"
            class="btn ghost danger"
            type="button"
            :disabled="a.id === claude.state.active"
            :title="a.id === claude.state.active ? '현재 계정은 제거할 수 없습니다. 먼저 다른 계정으로 전환해 주세요.' : ''"
            @click="confirmRemove = a"
          >삭제</button>
        </div>
      </li>
    </ul>
    <p v-if="switchLock" class="note">{{ switchLock }}</p>

    <p v-if="claude.state.usageNote" class="msg warn">{{ claude.state.usageNote }}</p>

    <ConfirmDialog
      v-if="confirmLogout"
      title="로그아웃"
      :message="`${confirmLogout.name} 계정에서 로그아웃합니다. 이 계정으로 열려 있는 Claude 탭은 다시 로그인해야 쓸 수 있습니다.`"
      confirm-label="로그아웃"
      cancel-label="취소"
      @confirm="doLogout"
      @cancel="confirmLogout = null"
    />

    <BaseDialog v-if="confirmRemove" :open="true" :title="`${confirmRemove.name} 삭제`" :width="380" top="24%" @update:open="confirmRemove = null">
      <div class="rm">
        <p>정말 삭제하시겠습니까?</p>
        <div class="btns">
          <span class="spacer"></span>
          <button class="btn" type="button" @click="confirmRemove = null">취소</button>
          <button class="btn pri" type="button" @click="doRemove">삭제</button>
        </div>
      </div>
    </BaseDialog>
  </div>
</template>

<style scoped>
.cl { padding: 20px 0; border-top: 1px solid var(--bd); scroll-margin-top: 8px; }
.cl-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.cl-head h2 { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 600; }
.ci { width: 16px; height: 16px; flex: none; }
.top .ci { width: 15px; height: 15px; }
.note { color: var(--t3); font-size: var(--fss); line-height: 1.6; margin-bottom: 12px; }
.band {
  display: flex; align-items: flex-start; gap: 8px; padding: 8px 12px; margin-bottom: 12px; border-radius: var(--r);
  font-size: var(--fss); line-height: 1.55; user-select: text;
}
.band svg { flex: none; margin-top: 2px; }
.band.warn { background: var(--ti-warn); color: var(--warn); }
.band.err { background: var(--ti-err); color: var(--err); }
.band .btn { height: 26px; padding: 0 12px; margin-left: auto; flex: none; }
.notes { list-style: none; flex-direction: column; }
.inst-tx { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.inst-sub { color: var(--t2); }
.ver { color: var(--t3); font-size: var(--fss); margin-bottom: 8px; user-select: text; }
.notes li:last-child { align-self: flex-end; }

.add { display: flex; flex-direction: column; gap: 8px; padding: 12px; margin-bottom: 12px; border: 1px solid var(--bd2); border-radius: var(--rc); }
.add-row { display: flex; align-items: center; gap: 8px; }
.add-row.end { justify-content: flex-end; }
.lab { width: 96px; flex: none; color: var(--t2); }
.inp {
  flex: 1; min-width: 0; height: var(--btnh); padding: 0 10px; border: 1px solid var(--bd2);
  border-radius: var(--r); background: transparent; color: var(--t1); font-size: var(--fs);
  transition: background-color 120ms ease-out;
}
.inp.mono { font-size: 12px; }
.inp:hover { background: var(--hover); }
.inp::placeholder { color: var(--t3); }
.msg { font-size: var(--fss); }
.msg.err { color: var(--err); user-select: text; }
.msg.warn { color: var(--warn); }

.cards { list-style: none; padding: 0; display: flex; flex-direction: column; gap: 10px; margin-bottom: 12px; }
.card { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border: 1px solid var(--bd); border-radius: var(--rc); background: var(--panel); min-width: 0; }
.card.on { border-color: var(--ac); }
.top { display: flex; align-items: center; gap: 8px; min-height: var(--btnh); min-width: 0; }
.nm { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rename { display: flex; gap: 8px; flex: 1; min-width: 0; }
.auth { display: flex; align-items: center; gap: 6px; color: var(--t2); font-weight: 500; user-select: text; overflow-wrap: anywhere; min-width: 0; }
.auth svg { flex: none; }
.auth.run { color: var(--run); }
.auth.warn { color: var(--warn); }
.auth.err { color: var(--err); }
.auth .dim { color: var(--t3); }
.spin { animation: cl-spin 900ms linear infinite; }
@keyframes cl-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
.who { color: var(--t3); font-size: var(--fss); user-select: text; overflow-wrap: anywhere; }
.urow { display: flex; align-items: flex-start; gap: 8px; min-width: 0; }
.sub { display: flex; gap: 12px; flex-wrap: wrap; color: var(--t3); font-size: var(--fss); }
.sub:empty { display: none; }
.dir { color: var(--t3); font-size: 11.5px; overflow-wrap: anywhere; user-select: text; }
.acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
.acts .btn { height: 28px; padding: 0 12px; }
.chk { display: inline-flex; align-items: center; gap: 10px; cursor: pointer; margin-bottom: 6px; }

.rm { padding: 12px 24px 20px; display: flex; flex-direction: column; gap: 12px; }
.rm p { color: var(--t2); line-height: 1.65; }
.rm p b { color: var(--t1); font-weight: 600; }
.btns { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
</style>
