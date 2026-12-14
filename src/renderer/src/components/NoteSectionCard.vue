<script setup lang="ts">
import { computed } from 'vue'
import { Calendar, ChevronDown } from 'lucide-vue-next'
import type { NoteSection } from '@shared/noteParse'

/** headHtml: 제목 줄(### 뒤의 글 전부)을 HTML 로 바꾼 것. cardKey: 찾기가 이 카드를 펼칠 때 쓰는 키 */
const props = defineProps<{ section: NoteSection; headHtml: string; html: string; open: boolean; bodyId: string; cardKey: string }>()
const emit = defineEmits<{ toggle: [] }>()

const rest = computed(() => {
  const open = props.section.total - props.section.done
  if (props.section.total === 0) return ''
  return open === 0 ? '모두 완료' : `미완료 ${open}`
})
</script>

<template>
  <div class="card" :data-card="cardKey">
    <button class="card-h" type="button" :aria-expanded="open" :aria-controls="bodyId" @click="emit('toggle')">
      <Calendar class="ico" :size="16" aria-hidden="true" />
      <!-- 제목은 원문 그대로(줄이거나 날짜만 남기지 않는다) -->
      <span class="head md-inline" data-find v-html="headHtml"></span>
      <span class="rest">{{ rest }}</span>
      <ChevronDown class="chev" :class="{ shut: !open }" :size="16" aria-hidden="true" />
    </button>
    <div v-show="open" :id="bodyId" class="card-b md" data-find v-html="html"></div>
  </div>
</template>

<style scoped>
.card { background: var(--panel); border: 1px solid var(--bd); border-radius: var(--rc); margin-bottom: 12px; box-shadow: var(--card-sh); }
.card-h {
  display: flex; align-items: flex-start; gap: 10px; width: 100%; padding: 12px 20px; font-weight: 600; font-size: 15px;
  line-height: 1.5; text-align: left; border-radius: var(--rc); color: var(--t1);
}
.card-h:hover { background: var(--hover); }
.card-h:active { background: var(--press); }
.ico, .chev { flex: none; margin-top: 3px; }
.head { min-width: 0; flex: 1; overflow-wrap: anywhere; }
.rest { font-size: 12px; font-weight: 400; color: var(--t3); white-space: nowrap; line-height: 22px; }
.chev { color: var(--t3); transition: transform 180ms cubic-bezier(0.2, 0, 0, 1); }
.chev.shut { transform: rotate(-90deg); }
.card-b { padding: 0 20px 16px; }
.card-b:empty { padding: 0; }
</style>
