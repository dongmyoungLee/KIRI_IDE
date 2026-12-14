<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { TriangleAlert } from 'lucide-vue-next'
import BaseDialog from './BaseDialog.vue'

/** 변경 취소·커밋 취소 확인 창. 되돌릴 수 없는 동작이라 기본 포커스는 "취소" 버튼에 둔다. */
defineProps<{
  title: string
  /** 무엇을 하는지 한 줄 */
  lead: string
  /** 대상(파일 경로나 커밋 제목). 길면 앞부분만 넘기고 more 에 나머지 개수를 준다. */
  items: string[]
  more: number
  /** 알아 둘 것(백업 위치, 스테이지에 남는다는 점 등) */
  notes: string[]
  /** 경고(충돌 파일 제외, 머지 커밋 등) */
  warnings: string[]
  confirmLabel: string
}>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()

const cancelBtn = ref<HTMLButtonElement | null>(null)
onMounted(() => {
  void nextTick(() => cancelBtn.value?.focus())
})
</script>

<template>
  <BaseDialog :open="true" :title="title" :width="480" top="18%" @update:open="emit('cancel')">
    <div class="ud">
      <p class="lead">{{ lead }}</p>
      <ul v-if="items.length > 0" class="items mono">
        <li v-for="(t, i) in items" :key="i" :title="t">{{ t }}</li>
        <li v-if="more > 0" class="more">외 {{ more.toLocaleString() }}개</li>
      </ul>
      <p v-for="n in notes" :key="n" class="note">{{ n }}</p>
      <p v-for="w in warnings" :key="w" class="warn"><TriangleAlert :size="14" aria-hidden="true" /><span>{{ w }}</span></p>
      <div class="btns">
        <button ref="cancelBtn" class="btn" type="button" @click="emit('cancel')">취소</button>
        <button class="btn danger" type="button" @click="emit('confirm')">{{ confirmLabel }}</button>
      </div>
    </div>
  </BaseDialog>
</template>

<style scoped>
.ud { padding: 12px 24px 20px; display: flex; flex-direction: column; gap: 10px; min-height: 0; overflow: auto; }
.lead { color: var(--t1); line-height: 1.6; }
.items {
  list-style: none; padding: 8px 12px; border: 1px solid var(--bd); border-radius: var(--r); font-size: 12px; line-height: 1.7;
  max-height: 180px; overflow: auto; user-select: text;
}
.items li { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.items .more { color: var(--t3); font-family: var(--ui); }
.note { color: var(--t2); font-size: var(--fss); line-height: 1.6; overflow-wrap: anywhere; user-select: text; }
.warn {
  display: flex; gap: 8px; align-items: flex-start; padding: 8px 12px; border-radius: var(--r); background: var(--ti-warn); color: var(--warn);
  font-size: var(--fss); line-height: 1.55;
}
.warn svg { flex: none; margin-top: 2px; }
.btns { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.btn.danger { border-color: var(--err); }
</style>
