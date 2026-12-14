<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Search } from 'lucide-vue-next'
import type { ClientSummary } from '@shared/client'
import BaseDialog from './BaseDialog.vue'
import StatusDot from './StatusDot.vue'
import { useClients } from '@/stores/clients'
import { moveActive, paletteResults, splitMatch } from '@/clientList'

const emit = defineEmits<{ close: [] }>()

const clients = useClients()

const query = ref('')
const active = ref(0)
const listEl = ref<HTMLElement | null>(null)

const results = computed(() => paletteResults(clients.list, query.value))
const showRecentLabel = computed(() => query.value.trim() === '' && results.value.length > 0)
const emptyText = computed(() => (query.value.trim() === '' ? '최근 작업이 없습니다. 이름을 입력해 찾아 보세요.' : '일치하는 업체가 없습니다.'))
const activeId = computed(() => (results.value.length > 0 ? `pal-opt-${active.value}` : undefined))

watch(query, () => { active.value = 0 })

function aux(c: ClientSummary): string {
  const parts: string[] = []
  if (c.name === clients.selected) parts.push('선택됨')
  if (c.status === 'invalid') parts.push('설정 오류')
  return parts.join(' · ')
}

function scrollToActive(): void {
  void nextTick(() => {
    listEl.value?.querySelector<HTMLElement>(`#pal-opt-${active.value}`)?.scrollIntoView({ block: 'nearest' })
  })
}

function pick(c: ClientSummary | undefined): void {
  if (!c) return
  // 먼저 닫는다. 저장하지 않은 변경 확인 창이 뜨면 팔레트 위가 아니라 화면 위에 보이게 하기 위해서다.
  emit('close')
  void clients.select(c.name)
}

function onKey(e: KeyboardEvent): void {
  if (e.isComposing) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    active.value = moveActive(active.value, e.key === 'ArrowDown' ? 1 : -1, results.value.length)
    scrollToActive()
  } else if (e.key === 'Enter') {
    e.preventDefault()
    pick(results.value[active.value])
  }
}

function onOpen(open: boolean): void {
  if (!open) emit('close')
}
</script>

<template>
  <BaseDialog :open="true" title="업체 검색" :hide-title="true" :width="600" top="18%" @update:open="onOpen">
    <div class="pal">
      <div class="pal-in">
        <Search :size="18" aria-hidden="true" />
        <input
          v-model="query"
          class="pal-input"
          type="text"
          placeholder="업체 이름으로 찾기"
          aria-label="업체 이름으로 찾기"
          role="combobox"
          aria-expanded="true"
          aria-controls="pal-list"
          aria-autocomplete="list"
          :aria-activedescendant="activeId"
          autocomplete="off"
          spellcheck="false"
          @keydown="onKey"
        />
      </div>

      <div id="pal-list" ref="listEl" class="pal-list" role="listbox" aria-label="업체 검색 결과">
        <div v-if="showRecentLabel" class="sec" role="presentation">최근 작업</div>
        <div
          v-for="(c, i) in results"
          :id="`pal-opt-${i}`"
          :key="c.name"
          class="row"
          :class="{ on: i === active, muted: c.status !== 'registered' }"
          role="option"
          :aria-selected="i === active"
          @mousemove="active = i"
          @click="pick(c)"
        >
          <StatusDot kind="stopped" />
          <span class="nm" :title="c.name">
            <template v-for="(p, k) in splitMatch(c.name, query)" :key="k"><b v-if="p.hit">{{ p.text }}</b><template v-else>{{ p.text }}</template></template>
          </span>
          <span class="aux">{{ aux(c) }}</span>
        </div>
        <p v-if="results.length === 0" class="none">{{ emptyText }}</p>
      </div>

      <div class="pal-ft">
        <span>↑↓ 이동</span><span>Enter 선택</span><span>Esc 닫기</span>
      </div>
    </div>
  </BaseDialog>
</template>

<style scoped>
.pal { display: flex; flex-direction: column; min-height: 0; animation: pal-in 160ms cubic-bezier(0.2, 0, 0, 1); }
@keyframes pal-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
.pal-in {
  height: 48px; display: flex; align-items: center; gap: 10px; padding: 0 16px; border-bottom: 1px solid var(--bd);
  font-size: 15px; color: var(--t3); flex: none;
}
.pal-input { flex: 1; height: 100%; border: 0; background: transparent; font-size: 15px; color: var(--t1); min-width: 0; }
.pal-input::placeholder { color: var(--t3); }
.pal-input:focus-visible { outline: none; }
.pal-in:focus-within { box-shadow: inset 0 -2px 0 var(--ac); }
.pal-list { max-height: calc(8 * (var(--row) + 4px) + 12px); overflow: auto; padding: 6px 0; }
.sec { font-size: 11px; font-weight: 600; color: var(--t3); padding: 6px 16px 4px; letter-spacing: .04em; }
.row {
  display: flex; align-items: center; gap: 10px; height: var(--row); margin: 2px 6px; padding: 0 10px;
  border-radius: var(--r); cursor: pointer;
}
.row.on { background: var(--sel); }
.nm { font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.nm b { font-weight: 600; }
.row.muted .nm { color: var(--t3); }
.aux { margin-left: auto; font-size: 11.5px; color: var(--t3); white-space: nowrap; }
.none { padding: 16px; text-align: center; color: var(--t3); }
.pal-ft {
  display: flex; gap: 16px; height: 32px; align-items: center; padding: 0 16px; border-top: 1px solid var(--bd);
  font-size: 11.5px; color: var(--t3); flex: none;
}
</style>
