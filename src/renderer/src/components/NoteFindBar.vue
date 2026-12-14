<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { ChevronDown, ChevronUp, X } from 'lucide-vue-next'

/** 노트 안에서 찾기 줄. 찾는 일 자체는 NoteView 가 하고, 여기는 입력과 버튼만 그린다 */
defineProps<{ label: string; disabled: boolean }>()
const query = defineModel<string>({ required: true })
const emit = defineEmits<{ next: []; prev: []; close: [] }>()

const inputEl = ref<HTMLInputElement | null>(null)

/** 입력란으로 초점을 옮기고 적힌 글을 모두 선택한다(Ctrl+F 를 다시 눌렀을 때 바로 고쳐 쓸 수 있게) */
function focus(): void {
  void nextTick(() => {
    inputEl.value?.focus()
    inputEl.value?.select()
  })
}
defineExpose({ focus })

function onKey(e: KeyboardEvent): void {
  // 한글 조합 중의 Enter 는 글자를 확정하는 키다
  if (e.isComposing) return
  if (e.key === 'Enter') {
    e.preventDefault()
    if (e.shiftKey) emit('prev')
    else emit('next')
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    emit('close')
  }
}

onMounted(focus)
</script>

<template>
  <div class="find" role="search" aria-label="노트에서 찾기" @keydown="onKey">
    <input
      ref="inputEl"
      v-model="query"
      class="in"
      type="text"
      spellcheck="false"
      placeholder="노트에서 찾기"
      aria-label="찾을 글"
    />
    <span class="cnt" aria-live="polite">{{ label }}</span>
    <button class="icon-btn" type="button" aria-label="이전 결과" title="이전 (Shift Enter)" :disabled="disabled" @click="emit('prev')">
      <ChevronUp :size="16" aria-hidden="true" />
    </button>
    <button class="icon-btn" type="button" aria-label="다음 결과" title="다음 (Enter)" :disabled="disabled" @click="emit('next')">
      <ChevronDown :size="16" aria-hidden="true" />
    </button>
    <button class="icon-btn" type="button" aria-label="찾기 닫기" title="닫기 (Esc)" @click="emit('close')">
      <X :size="16" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
/* 노트를 스크롤해도 위쪽에 붙어 있다 */
.find {
  position: sticky; top: 0; z-index: 3; display: flex; align-items: center; gap: 4px; margin-bottom: 14px; padding: 6px 8px;
  background: var(--float); border: 1px solid var(--bd2); border-radius: var(--r); box-shadow: var(--pop);
}
.in {
  flex: 1; min-width: 0; height: 28px; padding: 0 10px; border: 1px solid var(--bd2); border-radius: var(--r);
  background: transparent; font-size: var(--fs);
}
.in::placeholder { color: var(--t3); }
.cnt { min-width: 72px; padding: 0 6px; text-align: right; font-size: var(--fss); color: var(--t2); white-space: nowrap; font-variant-numeric: tabular-nums; }
.icon-btn {
  width: 28px; height: 28px; display: grid; place-items: center; border-radius: var(--r); color: var(--t2); flex: none;
  transition: background-color 120ms ease-out;
}
.icon-btn:hover { background: var(--hover); color: var(--t1); }
.icon-btn:active { background: var(--press); }
.icon-btn:disabled { color: var(--t3); cursor: not-allowed; background: transparent; }
</style>
