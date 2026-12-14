<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { TerminalInfo } from '@shared/terminal'
import { errorText } from '@shared/errorText'
import { useClaude } from '@/stores/claude'
import { useTerminals } from '@/stores/terminals'
import BaseDialog from './BaseDialog.vue'
import TerminalPane from './TerminalPane.vue'
import iconClaude from '../assets/brand/tab-claude.svg'

/**
 * 로그인 창. 이 앱의 로그인 화면이 아니다: 그 계정의 설정 폴더(CLAUDE_CONFIG_DIR)로 `claude auth login` 을 띄운 터미널을 보여 줄 뿐이고,
 * 로그인은 Claude Code 가 브라우저에서 한다. 코드를 붙여 넣어야 할 수 있어 터미널에 입력할 수 있다.
 */
const props = defineProps<{ id: string; email: string }>()

const claude = useClaude()
const terminals = useTerminals()

const account = computed(() => claude.accounts.find((a) => a.id === props.id) ?? null)
/** starting: 터미널을 띄우는 중 / running: 로그인 진행 중 / checking: 끝나서 상태를 다시 읽는 중 / done */
const phase = ref<'starting' | 'running' | 'checking' | 'done'>('starting')
const error = ref('')
const first = ref<TerminalInfo | null>(null)
const info = computed<TerminalInfo | null>(() => {
  const id = first.value?.id
  return id === undefined ? null : terminals.list.find((t) => t.id === id) ?? first.value
})
const loggedIn = computed(() => account.value?.auth?.state === 'in')
const resultText = computed(() => {
  if (phase.value !== 'done') return ''
  const auth = account.value?.auth
  if (auth?.state === 'in') return auth.email !== '' ? `로그인됐습니다(${auth.email}).` : '로그인됐습니다.'
  if (auth?.state === 'error') return `로그인 상태를 확인하지 못했습니다: ${auth.error}`
  return '로그인되지 않았습니다. 아래 터미널의 안내를 확인한 뒤 다시 시도해 주세요.'
})

/** 터미널은 뒤에서 돌리고 기본으로는 보여 주지 않는다. 브라우저가 코드를 보여 줄 때만 펼쳐서 붙여 넣는다. */
const showTerm = ref(false)

let closed = false

async function start(): Promise<void> {
  try {
    const t = await window.api.claudeLoginStart(props.id, props.email, 100, 22)
    if (closed) {
      await window.api.closeTerminal(t.id)
      return
    }
    first.value = t
    phase.value = 'running'
  } catch (e: unknown) {
    console.error(e)
    error.value = errorText(e)
    phase.value = 'done'
  }
}

// 명령이 끝나면 셸도 끝난다(터미널이 "종료됨"이 된다). 그때 한 번 로그인 상태를 다시 읽는다.
watch(() => info.value?.state, async (state) => {
  if (state !== 'exited' || phase.value !== 'running') return
  phase.value = 'checking'
  await claude.refresh(props.id)
  phase.value = 'done'
  // 로그인됐으면 창을 알아서 닫는다. 안 됐으면 무슨 일이 있었는지 볼 수 있게 터미널을 펼친다.
  // 쓸 수 있는 계정이 없던 상태였으면 방금 로그인한 계정을 바로 현재 계정으로 삼는다
  if (loggedIn.value && claude.activeHidden) await claude.doSwitch(props.id, 'keep')
  if (loggedIn.value) setTimeout(() => { void close() }, 1200)
  else showTerm.value = true
})

async function close(): Promise<void> {
  if (closed) return
  closed = true
  const id = first.value?.id
  claude.closeLogin()
  try {
    // 아직 진행 중이면 프로세스 트리를 종료한다
    if (id !== undefined) await window.api.closeTerminal(id)
  } catch (e: unknown) {
    console.error('로그인 터미널을 닫지 못했습니다', e)
  }
}

/** 바깥을 누르거나 Esc 로는 진행 중인 로그인을 끊지 않는다(버튼으로만 닫는다) */
function onOpenChange(open: boolean): void {
  if (!open && phase.value === 'done') void close()
}

onMounted(start)
onBeforeUnmount(() => { void close() })
</script>

<template>
  <BaseDialog :open="true" :title="`Claude 로그인 · ${account?.name ?? ''}`" :icon="iconClaude" :width="showTerm ? 820 : 440" :top="showTerm ? '7%' : '22%'" @update:open="onOpenChange">
    <div class="lg">
      <p class="note">브라우저에서 로그인을 마치면 자동으로 완료됩니다.</p>
      <div v-show="showTerm" class="term">
        <TerminalPane v-if="info && showTerm" :info="info" :visible="true" plain />
      </div>
      <p v-if="error" class="res err" role="alert">{{ error }}</p>
      <p v-else-if="phase === 'checking'" class="res" role="status">로그인 명령이 끝났습니다. 상태를 다시 읽는 중…</p>
      <p v-else-if="phase === 'done'" class="res" :class="loggedIn ? 'ok' : 'warn'" role="status">{{ resultText }}</p>
      <p v-else class="res" role="status">{{ phase === 'starting' ? '브라우저를 여는 중…' : '브라우저에서 로그인을 기다리는 중…' }}</p>
      <div class="btns">
        <button v-if="phase !== 'done' && !showTerm" class="btn link" type="button" @click="showTerm = true">브라우저가 코드를 보여 주면 여기를 누르세요</button>
        <button class="btn" :class="{ pri: phase === 'done' }" type="button" @click="close">{{ phase === 'done' ? '닫기' : '취소' }}</button>
      </div>
    </div>
  </BaseDialog>
</template>

<style scoped>
.lg { padding: 12px 24px 20px; display: flex; flex-direction: column; gap: 10px; min-height: 0; }
.note { color: var(--t2); font-size: var(--fss); line-height: 1.6; }
.dir { color: var(--t3); font-size: 11.5px; overflow-wrap: anywhere; user-select: text; }
.term { height: 340px; border: 1px solid var(--bd); border-radius: var(--r); overflow: hidden; background: var(--term-bg); display: grid; }
.wait { place-self: center; color: var(--t3); }
.res { font-size: var(--fss); color: var(--t2); min-height: 20px; user-select: text; }
.res.ok { color: var(--run); }
.res.warn { color: var(--warn); }
.res.err { color: var(--err); }
.btns { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
.btn.link { margin-right: auto; border: 0; background: none; padding: 0; color: var(--t3); font-size: var(--fss); text-decoration: underline; cursor: pointer; }
.btn.link:hover { color: var(--t1); }
</style>
