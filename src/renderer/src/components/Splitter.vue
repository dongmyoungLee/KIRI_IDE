<script setup lang="ts">
import { ref } from 'vue'

const props = defineProps<{ direction: 'vertical' | 'horizontal'; label: string }>()
const emit = defineEmits<{
  start: []
  drag: [delta: number]
  end: []
}>()

const KEY_STEP = 16
const dragging = ref(false)
let origin = 0

function pos(e: PointerEvent): number {
  return props.direction === 'vertical' ? e.clientX : e.clientY
}

function onDown(e: PointerEvent): void {
  if (e.button !== 0) return
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  dragging.value = true
  origin = pos(e)
  emit('start')
}

function onMove(e: PointerEvent): void {
  if (!dragging.value) return
  emit('drag', pos(e) - origin)
}

function onUp(): void {
  if (!dragging.value) return
  dragging.value = false
  emit('end')
}

/** 키보드로도 크기를 바꿀 수 있게 한다. 방향키는 화면 좌표 기준 이동량이다. */
function onKey(e: KeyboardEvent): void {
  const keys = props.direction === 'vertical' ? { dec: 'ArrowLeft', inc: 'ArrowRight' } : { dec: 'ArrowUp', inc: 'ArrowDown' }
  if (e.key !== keys.dec && e.key !== keys.inc) return
  e.preventDefault()
  emit('start')
  emit('drag', e.key === keys.inc ? KEY_STEP : -KEY_STEP)
  emit('end')
}
</script>

<template>
  <div
    class="splitter"
    :class="[direction, { on: dragging }]"
    role="separator"
    :aria-orientation="direction"
    :aria-label="label"
    tabindex="0"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
    @keydown="onKey"
  ></div>
</template>

<style scoped>
.splitter { position: relative; background: transparent; transition: background-color 120ms ease-out; touch-action: none; }
.splitter::before { content: ""; position: absolute; background: var(--bd); }
.vertical { cursor: col-resize; }
.vertical::before { left: 50%; top: 0; bottom: 0; width: 1px; }
.horizontal { cursor: row-resize; }
.horizontal::before { top: 50%; left: 0; right: 0; height: 1px; }
.splitter:hover, .splitter.on { background: color-mix(in srgb, var(--ac) 40%, transparent); }
</style>
