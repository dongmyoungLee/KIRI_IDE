<script setup lang="ts">
import { computed } from 'vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from 'reka-ui'
import { ChevronDown } from 'lucide-vue-next'
import { limitActive, pillBars, pillLevel, usageBars, type ClaudeAccountView, type UsageLevel } from '@shared/claudeAccount'
import { useClaude } from '@/stores/claude'
import { useSwitch } from '@/stores/switch'
import iconClaude from '../assets/brand/tab-claude.svg'

/** 상단 표시줄의 계정 알약: 현재 계정과 5시간 사용률. 누르면 계정을 바꾸거나 계정 관리(설정)로 간다. */
const emit = defineEmits<{ manage: [] }>()
const claude = useClaude()
const sw = useSwitch()

/** 알약의 색 단계: 현재 계정의 5시간·주간·Fable 사용률 가운데 가장 높은 단계(없거나 옛 값이면 평소 색) */
const level = computed<UsageLevel>(() => {
  const a = claude.active
  if (claude.missing) return 'warn'
  if (!a) return 'ok'
  if (limitActive(a.limitAt, a.usage, claude.now)) return 'err'
  return pillLevel(a.usage, claude.now)
})

const title = computed(() => {
  const a = claude.active
  if (claude.missing) return 'Claude Code 가 설치되어 있지 않습니다. 눌러서 설치하세요.'
  if (!a || claude.activeHidden) return 'Claude 계정이 없습니다. 눌러서 계정을 추가하세요.'
  const lines = [`Claude 계정: ${a.name}`]
  for (const b of usageBars(a.usage, claude.now)) lines.push(b.stale ? `${b.label} ${b.text}` : `${b.label} ${b.pct}%${b.text === '' ? '' : ` · ${b.text}`}`)
  if (limitActive(a.limitAt, a.usage, claude.now)) lines.push('할 일 실행 중 사용량 한도에 걸렸습니다')
  return lines.join('\n')
})

/** 계정을 바꿀 수 없는 이유(할 일 실행 중, 업체 전환 중) */
const lock = computed(() => (sw.locked ? `${sw.lockReason} 끝난 뒤에 계정을 바꿀 수 있습니다.` : ''))

/** 메뉴 항목 오른쪽의 짧은 상태 */
function side(a: ClaudeAccountView): string {
  if (a.auth?.state === 'out') return '로그인 안 됨'
  return pillBars(a.usage, claude.now).map((b) => `${b.label} ${b.pct}%`).join(' · ')
}

function manage(): void {
  claude.focusSettings()
  emit('manage')
}
</script>

<template>
  <DropdownMenuRoot v-if="claude.loaded && claude.active">
    <DropdownMenuTrigger class="acct" :class="level" :title="title" aria-label="Claude 계정">
      <img class="ci" :src="iconClaude" alt="" aria-hidden="true" />
      <span class="tx">{{ claude.pill }}</span>
      <ChevronDown :size="13" aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent class="menu acct-menu" align="end" :side-offset="6" @close-auto-focus.prevent>
        <DropdownMenuLabel class="menu-label acct-menu-label"><img :src="iconClaude" alt="" aria-hidden="true" />Claude 계정</DropdownMenuLabel>
        <template v-if="claude.missing">
          <p class="menu-hint">Claude Code 가 설치되어 있지 않습니다.</p>
          <DropdownMenuItem class="menu-item" data-act="install" @select="claude.openInstall()">Claude Code 설치</DropdownMenuItem>
        </template>
        <DropdownMenuItem
          v-for="a in (claude.missing ? [] : claude.accounts)"
          :key="a.id"
          class="menu-item radio"
          :disabled="a.id !== claude.state.active && (lock !== '' || claude.switching)"
          @select="claude.requestSwitch(a.id)"
        >
          <span v-if="a.id === claude.state.active" class="menu-radio-dot" aria-hidden="true"></span>
          <span class="an">{{ a.name }}</span>
          <span v-if="a.id === claude.state.active" class="sr-only">(현재 계정)</span>
          <span class="as">{{ side(a) }}</span>
        </DropdownMenuItem>
        <p v-if="lock" class="menu-hint">{{ lock }}</p>
        <DropdownMenuSeparator class="menu-sep" />
        <DropdownMenuItem class="menu-item" @select="manage">계정 관리</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

<style scoped>
.acct {
  display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px; border-radius: 999px; flex: none;
  background: var(--ti-neu); font-size: 12px; color: var(--t1); white-space: nowrap; max-width: 320px;
  -webkit-app-region: no-drag; transition: background-color 120ms ease-out;
}
.acct:hover, .acct[data-state=open] { background: var(--press); }
.acct .ci { width: 14px; height: 14px; flex: none; }
.acct .tx { overflow: hidden; text-overflow: ellipsis; }
.acct svg { color: var(--t3); flex: none; }
.acct.warn { background: var(--ti-warn); color: var(--warn); }
.acct.err { background: var(--ti-err); color: var(--err); }
.acct.warn svg, .acct.err svg { color: inherit; }
</style>

<style>
/* 메뉴는 포털로 body 아래에 그려지므로 전역으로 둔다 */
.acct-menu { min-width: 220px; max-width: 400px; }
.acct-menu-label { display: flex; align-items: center; gap: 6px; }
.acct-menu-label img { width: 14px; height: 14px; flex: none; }
.acct-menu .an { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.acct-menu .as { margin-left: auto; padding-left: 12px; color: var(--t3); font-size: var(--fss); font-family: var(--mono); flex: none; }
</style>
