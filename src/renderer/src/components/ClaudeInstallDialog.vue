<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { TerminalInfo } from '@shared/terminal'
import { errorText } from '@shared/errorText'
import { INSTALL_DONE_TEXT, INSTALL_FAILED_TEXT, NOT_INSTALLED_TEXT, NO_GIT_TEXT } from '@shared/claudeInstall'
import { useClaude } from '@/stores/claude'
import { useTerminals } from '@/stores/terminals'
import BaseDialog from './BaseDialog.vue'
import TerminalPane from './TerminalPane.vue'
import iconClaude from '../assets/brand/tab-claude.svg'

/**
 * Claude Code 설치 창. 공식 설치 명령을 PowerShell 터미널에서 실행하는 모습을 그대로 보여 준다.
 * 명령이 끝나면(셸도 끝난다) 설치 여부를 다시 확인하고, 설치됐으면 창을 닫고 바로 로그인(계정이 없으면 계정 추가)으로 이어 간다.
 */
const claude = useClaude()
const terminals = useTerminals()

/** idle: 안내와 설치 버튼 / running: 설치 중 / checking: 끝나서 다시 확인하는 중 / done: 결과 */
const phase = ref<'idle' | 'running' | 'checking' | 'done'>('idle')
const error = ref('')
const first = ref<TerminalInfo | null>(null)
const info = computed<TerminalInfo | null>(() => {
  const id = first.value?.id
  return id === undefined ? null : terminals.list.find((t) => t.id === id) ?? first.value
})
const installed = computed(() => claude.state.install.installed)
const install = computed(() => claude.state.install)

let closed = false
let leadTimer: ReturnType<typeof setTimeout> | null = null

async function closeTerm(): Promise<void> {
  const id = first.value?.id
  if (id === undefined) return
  try {
    await window.api.closeTerminal(id)
  } catch (e: unknown) {
    console.error('설치 터미널을 닫지 못했습니다', e)
  }
}

async function start(): Promise<void> {
  if (phase.value === 'running' || phase.value === 'checking') return
  error.value = ''
  await closeTerm()
  first.value = null
  phase.value = 'running'
  try {
    const t = await window.api.claudeInstallStart(100, 20)
    if (closed) {
      await window.api.closeTerminal(t.id)
      return
    }
    first.value = t
  } catch (e: unknown) {
    console.error(e)
    error.value = errorText(e)
    phase.value = 'done'
  }
}

/** 설치 여부를 다시 확인하고, 있으면 로그인으로 이어 간다 */
async function recheck(): Promise<void> {
  phase.value = 'checking'
  await claude.checkInstall()
  phase.value = 'done'
  if (!installed.value) return
  leadTimer = setTimeout(() => {
    leadTimer = null
    void finish()
  }, 1200)
}

async function finish(): Promise<void> {
  await close()
  await claude.continueAfterInstall()
}

// 설치 명령이 끝나면 셸도 끝난다(터미널이 "종료됨"이 된다). 그때 한 번 다시 확인한다.
watch(() => info.value?.state, (state) => {
  if (state === 'exited' && phase.value === 'running') void recheck()
})

async function close(): Promise<void> {
  if (closed) return
  closed = true
  if (leadTimer) clearTimeout(leadTimer)
  leadTimer = null
  claude.closeInstall()
  // 아직 진행 중이면 프로세스 트리를 종료한다
  await closeTerm()
}

/** 바깥을 누르거나 Esc 로는 진행 중인 설치를 끊지 않는다 */
function onOpenChange(open: boolean): void {
  if (!open && phase.value !== 'running' && phase.value !== 'checking') void close()
}

onBeforeUnmount(() => { void close() })
</script>

<template>
  <BaseDialog :open="true" title="Claude Code 설치" :icon="iconClaude" :width="info ? 820 : 460" :top="info ? '7%' : '22%'" @update:open="onOpenChange">
    <div class="ins">
      <template v-if="phase === 'idle'">
        <p class="note">{{ NOT_INSTALLED_TEXT }} Claude 탭과 계정 로그인은 Claude Code 가 있어야 동작합니다.</p>
        <p class="note">"설치"를 누르면 Anthropic 공식 설치 명령을 PowerShell 에서 실행합니다. 관리자 권한은 필요 없습니다.</p>
        <p v-if="install.gitMissing" class="note dim">{{ NO_GIT_TEXT }}</p>
      </template>
      <div v-if="info" class="term">
        <TerminalPane :info="info" :visible="true" plain />
      </div>
      <p v-if="error" class="res err" role="alert">{{ error }}</p>
      <p v-else-if="phase === 'running'" class="res" role="status">설치하는 중… 내려받는 동안에는 진행 표시가 없습니다.</p>
      <p v-else-if="phase === 'checking'" class="res" role="status">설치 명령이 끝났습니다. 설치 여부를 다시 확인하는 중…</p>
      <p v-else-if="phase === 'done'" class="res" :class="installed ? 'ok' : 'warn'" role="status">{{ installed ? INSTALL_DONE_TEXT : INSTALL_FAILED_TEXT }}</p>
      <div class="btns">
        <button v-if="phase === 'idle' || (phase === 'done' && !installed)" class="btn link" type="button" :disabled="install.checking" @click="recheck">이미 설치했다면 재확인</button>
        <button class="btn" type="button" @click="close">{{ phase === 'running' ? '취소' : '닫기' }}</button>
        <button v-if="phase === 'idle' || (phase === 'done' && !installed)" class="btn pri" type="button" data-act="install-run" @click="start">
          {{ phase === 'idle' ? '설치' : '다시 설치' }}
        </button>
        <button v-if="phase === 'done' && installed" class="btn pri" type="button" @click="finish">로그인</button>
      </div>
    </div>
  </BaseDialog>
</template>

<style scoped>
.ins { padding: 12px 24px 20px; display: flex; flex-direction: column; gap: 10px; min-height: 0; }
.note { color: var(--t2); font-size: var(--fss); line-height: 1.6; }
.note.dim { color: var(--t3); }
.term { height: 340px; border: 1px solid var(--bd); border-radius: var(--r); overflow: hidden; background: var(--term-bg); display: grid; }
.res { font-size: var(--fss); color: var(--t2); min-height: 20px; user-select: text; }
.res.ok { color: var(--run); }
.res.warn { color: var(--warn); }
.res.err { color: var(--err); }
.btns { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
.btn.link { margin-right: auto; border: 0; background: none; padding: 0; color: var(--t3); font-size: var(--fss); text-decoration: underline; cursor: pointer; }
.btn.link:hover { color: var(--t1); }
</style>
