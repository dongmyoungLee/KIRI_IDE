<script setup lang="ts">
import { computed } from 'vue'
import { DialogContent, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'

const props = withDefaults(defineProps<{
  open: boolean
  title: string
  /** true 이면 제목을 화면에는 숨기고 스크린 리더에만 읽힌다 */
  hideTitle?: boolean
  width?: number
  /** CSS top 값. 기본은 화면 위에서 12% */
  top?: string
  /** 제목 앞에 둘 작은 아이콘(이미지 주소). 없으면 '' */
  icon?: string
}>(), { hideTitle: false, width: 480, top: '12%', icon: '' })

const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const style = computed(() => ({ width: `${props.width}px`, maxWidth: 'calc(100vw - 32px)', top: props.top }))
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogPortal>
      <DialogOverlay class="dlg-scrim" />
      <DialogContent class="dlg" :style="style" :aria-describedby="undefined">
        <DialogTitle :class="hideTitle ? 'sr-only' : 'dlg-title'"><img v-if="icon && !hideTitle" class="dlg-title-icon" :src="icon" alt="" aria-hidden="true" />{{ title }}</DialogTitle>
        <slot />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
