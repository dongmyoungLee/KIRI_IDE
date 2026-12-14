<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Folder, Search } from 'lucide-vue-next'
import type { ClientSummary } from '@shared/client'
import { importCandidates, moveActive, splitMatch } from '@/clientList'

/** "옵시디언 폴더 가져오기": 옵시디언 업체 폴더 중 아직 등록하지 않은 폴더를 하나 고른다. */
const props = defineProps<{ candidates: ClientSummary[] }>()
const emit = defineEmits<{ pick: [name: string]; back: [] }>()

const query = ref('')
const active = ref(0)
const inputEl = ref<HTMLInputElement | null>(null)
const listEl = ref<HTMLElement | null>(null)

const total = computed(() => importCandidates(props.candidates, '').length)
const results = computed(() => importCandidates(props.candidates, query.value))
const countText = computed(() => (query.value.trim() === '' ? `폴더 ${total.value}개` : `${results.value.length}개 일치 · 전체 ${total.value}개`))
const activeId = computed(() => (results.value.length > 0 ? `fp-opt-${active.value}` : undefined))

watch(query, () => { active.value = 0 })
// 폴더가 밖에서 지워져 목록이 줄어도 가리키는 줄이 범위를 벗어나지 않게 한다
watch(() => results.value.length, (n) => { active.value = moveActive(active.value, 0, n) })

onMounted(() => {
  void nextTick(() => inputEl.value?.focus())
})

function scrollToActive(): void {
  void nextTick(() => {
    listEl.value?.querySelector<HTMLElement>(`#fp-opt-${active.value}`)?.scrollIntoView({ block: 'nearest' })
  })
}

function pick(c: ClientSummary | undefined): void {
  if (c) emit('pick', c.name)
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
</script>

<template>
  <div class="fp">
    <p v-if="total === 0" class="fp-none">가져올 폴더가 없습니다.</p>
    <template v-else>
      <div class="fp-in">
        <Search :size="16" aria-hidden="true" />
        <input
          ref="inputEl"
          v-model="query"
          class="fp-input"
          type="text"
          placeholder="폴더 이름으로 찾기"
          aria-label="폴더 이름으로 찾기"
          role="combobox"
          aria-expanded="true"
          aria-controls="fp-list"
          aria-autocomplete="list"
          :aria-activedescendant="activeId"
          autocomplete="off"
          spellcheck="false"
          @keydown="onKey"
        />
        <span class="fp-count" aria-live="polite">{{ countText }}</span>
      </div>
      <div id="fp-list" ref="listEl" class="fp-list" role="listbox" aria-label="가져올 옵시디언 폴더">
        <div
          v-for="(c, i) in results"
          :id="`fp-opt-${i}`"
          :key="c.name"
          class="fp-row"
          :class="{ on: i === active }"
          role="option"
          :aria-selected="i === active"
          @mousemove="active = i"
          @click="pick(c)"
        >
          <Folder :size="14" aria-hidden="true" />
          <span class="fp-nm" :title="c.name">
            <template v-for="(p, k) in splitMatch(c.name, query)" :key="k"><b v-if="p.hit">{{ p.text }}</b><template v-else>{{ p.text }}</template></template>
          </span>
          <span class="fp-aux">노트 {{ c.notes.length }}개</span>
        </div>
        <p v-if="results.length === 0" class="fp-none">일치하는 폴더가 없습니다.</p>
      </div>
    </template>
    <div class="fp-ft">
      <span v-if="total > 0" class="fp-keys"><span>↑↓ 이동</span><span>Enter 선택</span></span>
      <button class="btn" type="button" @click="emit('back')">뒤로</button>
    </div>
  </div>
</template>

<style scoped>
.fp { display: flex; flex-direction: column; min-height: 0; padding: 16px 24px 18px; gap: 10px; }
.fp-in {
  height: 34px; display: flex; align-items: center; gap: 8px; padding: 0 10px; flex: none;
  border: 1px solid var(--bd2); border-radius: var(--r); color: var(--t3);
}
.fp-in:focus-within { border-color: var(--ac); }
.fp-input { flex: 1; height: 100%; border: 0; background: transparent; font-size: var(--fs); color: var(--t1); min-width: 0; }
.fp-input::placeholder { color: var(--t3); }
.fp-input:focus-visible { outline: none; }
.fp-count { font-size: 11.5px; white-space: nowrap; flex: none; }
.fp-list {
  height: calc(10 * (var(--row) + 2px) + 8px); overflow: auto; padding: 4px;
  border: 1px solid var(--bd); border-radius: var(--r);
}
.fp-row {
  display: flex; align-items: center; gap: 8px; height: var(--row); margin-bottom: 2px; padding: 0 10px;
  border-radius: var(--r); cursor: pointer; color: var(--t3);
}
.fp-row.on { background: var(--sel); }
.fp-nm { color: var(--t1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.fp-nm b { font-weight: 600; }
.fp-aux { margin-left: auto; font-size: 11.5px; white-space: nowrap; flex: none; }
.fp-none { padding: 16px 0; text-align: center; color: var(--t3); }
.fp-ft { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex: none; }
.fp-keys { display: flex; gap: 16px; margin-right: auto; font-size: 11.5px; color: var(--t3); }
</style>
