<script setup lang="ts">
import BaseDialog from './BaseDialog.vue'

defineProps<{ title: string; message: string; confirmLabel: string; cancelLabel: string }>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()
</script>

<template>
  <BaseDialog :open="true" :title="title" :width="420" top="26%" @update:open="emit('cancel')">
    <div class="cf-body">
      <p>{{ message }}</p>
      <div class="btns">
        <button class="btn" type="button" @click="emit('cancel')">{{ cancelLabel }}</button>
        <button class="btn pri" type="button" @click="emit('confirm')">{{ confirmLabel }}</button>
      </div>
    </div>
  </BaseDialog>
</template>

<style scoped>
.cf-body { padding: 12px 24px 20px; }
.cf-body p { color: var(--t2); line-height: 1.65; margin-bottom: 20px; }
.btns { display: flex; justify-content: flex-end; gap: 8px; }
</style>
