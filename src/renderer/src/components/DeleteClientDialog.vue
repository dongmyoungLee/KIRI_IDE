<script setup lang="ts">
import BaseDialog from './BaseDialog.vue'

/** 업체 삭제 확인. 짧게 묻기만 한다(폴더는 휴지통으로 가므로 복원할 수 있다). */
const props = defineProps<{ name: string; folder: string; noteCount: number; busy: boolean; error: string }>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()

function submit(): void {
  if (!props.busy) emit('confirm')
}
</script>

<template>
  <BaseDialog :open="true" :title="`${name} 삭제`" :width="380" top="26%" @update:open="emit('cancel')">
    <form class="del-body" @submit.prevent="submit">
      <p>정말 삭제하시겠습니까?</p>
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <div class="btns">
        <button class="btn" type="button" @click="emit('cancel')">취소</button>
        <button class="btn del" type="submit" :disabled="busy">삭제</button>
      </div>
    </form>
  </BaseDialog>
</template>

<style scoped>
.del-body { padding: 12px 24px 20px; display: flex; flex-direction: column; gap: 8px; color: var(--t2); line-height: 1.6; }
.path { font-size: 12px; color: var(--t1); word-break: break-all; user-select: text; padding: 8px 10px; border-radius: var(--r); background: var(--ti-neu); }
.dim { color: var(--t3); font-size: var(--fss); }
.lbl { margin-top: 8px; font-size: var(--fss); }
.lbl b { color: var(--t1); font-weight: 600; user-select: text; }
.in {
  width: 100%; height: 30px; padding: 0 10px; border: 1px solid var(--bd2); border-radius: var(--r);
  background: transparent; font-size: var(--fs);
}
.err { color: var(--err); font-size: var(--fss); user-select: text; }
.btns { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
.btn.del { background: var(--err); border-color: var(--err); color: var(--ac-on); }
.btn.del:disabled { background: transparent; border-color: var(--bd2); color: var(--t3); }
</style>
