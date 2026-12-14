<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { TriangleAlert } from 'lucide-vue-next'
import type { ClaudeSwitchPreview } from '@shared/claudeAccount'
import { useClaude } from '@/stores/claude'
import BaseDialog from './BaseDialog.vue'
import iconClaude from '../assets/brand/tab-claude.svg'

/** 계정 전환 확인 창: 열려 있는 Claude 탭을 새 계정으로 다시 열지, 그대로 둘지 */
const props = defineProps<{ preview: ClaudeSwitchPreview }>()
const claude = useClaude()
const okBtn = ref<HTMLButtonElement | null>(null)

// 창이 열리며 첫 버튼으로 가는 포커스보다 늦게, 기본 선택지(다시 열기 / 전환)에 포커스를 둔다
onMounted(async () => {
  await nextTick()
  setTimeout(() => okBtn.value?.focus(), 0)
})
</script>

<template>
  <BaseDialog :open="true" :title="`${props.preview.name} 계정으로 전환`" :icon="iconClaude" :width="500" top="22%" @update:open="claude.closeSwitchDialog()">
    <div class="sd">
      <p v-if="props.preview.tabs > 0">Claude 탭 {{ props.preview.tabs }}개를 새 계정으로 다시 엽니다. 응답 중인 작업은 끊깁니다.</p>
      <p v-else>앞으로 여는 Claude 탭과 할 일 실행이 이 계정을 씁니다.</p>
      <p v-if="props.preview.tabs > 0" class="dim">같은 탭 자리에서 같은 대화를 이어 엽니다(--resume). 셸 탭(PowerShell, cmd)은 건드리지 않습니다.</p>
      <p v-if="props.preview.fixed > 0" class="dim">세션을 직접 정한 Claude 탭 {{ props.preview.fixed }}개는 이어 열 수 없어 그대로 둡니다.</p>
      <p v-if="props.preview.loggedIn === false" class="warn" role="alert">
        <TriangleAlert :size="14" aria-hidden="true" />
        <span>이 계정은 로그인돼 있지 않습니다. 전환은 할 수 있지만 Claude 를 쓰려면 먼저 로그인해야 합니다.</span>
      </p>
      <div class="btns">
        <button v-if="props.preview.loggedIn === false" class="btn" type="button" :disabled="claude.switching" @click="claude.openLogin(props.preview.target)">로그인</button>
        <span class="spacer"></span>
        <button class="btn" type="button" :disabled="claude.switching" @click="claude.closeSwitchDialog()">취소</button>
        <template v-if="props.preview.tabs > 0">
          <button class="btn" type="button" :disabled="claude.switching" @click="claude.doSwitch(props.preview.target, 'keep')">탭은 그대로 두기</button>
          <button ref="okBtn" class="btn pri" type="button" :disabled="claude.switching" @click="claude.doSwitch(props.preview.target, 'reopen')">다시 열기</button>
        </template>
        <button v-else ref="okBtn" class="btn pri" type="button" :disabled="claude.switching" @click="claude.doSwitch(props.preview.target, 'keep')">전환</button>
      </div>
    </div>
  </BaseDialog>
</template>

<style scoped>
.sd { padding: 12px 24px 20px; display: flex; flex-direction: column; gap: 8px; }
.sd p { color: var(--t1); line-height: 1.65; }
.sd .dim { color: var(--t3); font-size: var(--fss); }
.warn { display: flex; gap: 8px; align-items: flex-start; padding: 8px 12px; border-radius: var(--r); background: var(--ti-warn); color: var(--warn) !important; font-size: var(--fss); }
.warn svg { flex: none; margin-top: 3px; }
.btns { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
</style>
