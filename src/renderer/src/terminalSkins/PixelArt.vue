<script setup lang="ts">
import { computed } from 'vue'
import type { Sprite } from './sprites'

/** 글자 격자로 그린 픽셀 그림. 같은 글자가 가로로 이어지면 사각형 하나로 묶는다 */
const props = defineProps<{ sprite: Sprite }>()

interface Run { x: number; y: number; w: number; fill: string; cls: string }

const width = computed(() => Math.max(...props.sprite.rows.map((r) => r.length)))
const runs = computed<Run[]>(() => {
  const out: Run[] = []
  props.sprite.rows.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      const ch = row[x]
      let w = 1
      while (x + w < row.length && row[x + w] === ch) w++
      const fill = props.sprite.colors[ch]
      if (fill) out.push({ x, y, w, fill, cls: props.sprite.classes?.[ch] ?? '' })
      x += w
    }
  })
  return out
})
</script>

<template>
  <svg class="pixel" :viewBox="`0 0 ${width} ${sprite.rows.length}`" shape-rendering="crispEdges" aria-hidden="true">
    <rect v-for="(r, i) in runs" :key="i" :class="r.cls" :x="r.x" :y="r.y" :width="r.w" height="1" :fill="r.fill" />
  </svg>
</template>

<style scoped>
.pixel { display: block; overflow: visible; }
</style>
