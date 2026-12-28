<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import PixelArt from '../PixelArt.vue'
import { CLOVER, FLOWER_COLORS, LADYBUG, SPROUT, WATERING_CAN, flower, type Sprite } from '../sprites'
import { seeded } from '../art'
import { useBursts, type DecorProps } from '../fx'

/*
 * 터미널 정원: 짙은 초록 바탕에 아래쪽 1/4 쯤까지 풀이 자라 오르고, 양옆으로 덩굴이 내려오고,
 * 오른쪽에 꽃이 달린 큰 덩굴 기둥과 무당벌레. 맨 아래는 흙과 새싹(Enter 마다 하나씩 돋는다).
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

/** 풀잎(가로 위치 %, 높이 %, 기울기, 색). 글 뒤에 낮은 대비로 깔린다 */
const rnd = seeded(4242)
const BLADES = Array.from({ length: 90 }, (_, i) => ({
  x: (i / 90) * 100 + rnd() * 1.2,
  h: 22 + rnd() * 70,
  tilt: (rnd() - .5) * 26,
  color: ['#2B4A2A', '#335A30', '#264226', '#3B6636'][Math.floor(rnd() * 4)]
}))
/** 풀 속의 꽃(가로 %, 높이 px) */
const MEADOW = [
  { x: 58, y: 92, s: flower(...FLOWER_COLORS[0]) }, { x: 66, y: 120, s: flower(...FLOWER_COLORS[2]) },
  { x: 74, y: 84, s: flower(...FLOWER_COLORS[1]) }, { x: 81, y: 132, s: flower(...FLOWER_COLORS[3]) },
  { x: 88, y: 100, s: flower(...FLOWER_COLORS[0]) }, { x: 47, y: 110, s: flower(...FLOWER_COLORS[1]) }
]

/** 늘 있는 풀(아래 여백, 가로 위치 %) */
const BASE: { x: number; sprite: Sprite }[] = [
  { x: 12, sprite: CLOVER }, { x: 24, sprite: SPROUT }, { x: 37, sprite: flower(...FLOWER_COLORS[0]) },
  { x: 50, sprite: CLOVER }, { x: 62, sprite: SPROUT }, { x: 75, sprite: flower(...FLOWER_COLORS[1]) }, { x: 88, sprite: CLOVER }
]
/** Enter 로 새싹이 돋는 자리(%). 다 차면 가장 오래된 자리부터 다시 쓴다 */
const SLOTS = [18, 30, 43, 56, 68, 81, 94]

interface Plant { id: number; kind: 'sprout' | 'flower'; sprite: Sprite }
const plants = ref<(Plant | null)[]>(SLOTS.map(() => null))
let next = 0
let last = -1
let seq = 0

watch(() => props.fx.enter, () => {
  if (!props.effects) return
  last = next
  plants.value = plants.value.map((p, i) => (i === next ? { id: ++seq, kind: 'sprout', sprite: SPROUT } : p))
  next = (next + 1) % SLOTS.length
})
watch(() => props.fx.done, () => {
  if (!props.effects) return
  // 마지막에 돋은 새싹이 꽃을 피운다(새싹이 없으면 아무 자리나)
  const at = last >= 0 && plants.value[last]?.kind === 'sprout' ? last : Math.floor(Math.random() * SLOTS.length)
  const [petal, light] = FLOWER_COLORS[seq % FLOWER_COLORS.length]
  plants.value = plants.value.map((p, i) => (i === at ? { id: ++seq, kind: 'flower', sprite: flower(petal, light) } : p))
  last = -1
})

const specks = useBursts(() => props.fx.type, on, 8, 700)
const watering = ref(false)
let stopTimer: ReturnType<typeof setTimeout> | undefined
watch(() => props.fx.responding, (v) => {
  if (stopTimer !== undefined) clearTimeout(stopTimer)
  stopTimer = undefined
  if (v && props.effects) watering.value = true
  // 응답이 잠깐 멈출 때마다 물뿌리개가 깜빡이지 않게 조금 늦게 내린다
  else stopTimer = setTimeout(() => { watering.value = false }, 600)
})
onBeforeUnmount(() => { if (stopTimer !== undefined) clearTimeout(stopTimer) })
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <div class="meadow">
      <i v-for="(b, i) in BLADES" :key="i" class="blade" :style="{ left: `${b.x}%`, height: `${b.h}%`, transform: `rotate(${b.tilt}deg)`, background: b.color, animationDelay: `${(i % 9) * -.7}s` }"></i>
      <PixelArt v-for="(m, i) in MEADOW" :key="`m${i}`" class="bloom" :style="{ left: `${m.x}%`, bottom: `${m.y}px` }" :sprite="m.s" />
    </div>
    <div class="vine left"></div>
    <div class="vine right"></div>
    <div class="garland"></div>
    <div class="pole">
      <PixelArt class="pole-flower f1" :sprite="flower(...FLOWER_COLORS[0])" />
      <PixelArt class="pole-flower f2" :sprite="flower(...FLOWER_COLORS[1])" />
      <PixelArt class="pole-flower f3" :sprite="flower(...FLOWER_COLORS[2])" />
    </div>
    <PixelArt class="ladybug" :sprite="LADYBUG" />
    <div class="frame"></div>
    <div class="soil"></div>
    <PixelArt v-for="(b, i) in BASE" :key="`b${i}`" class="plant" :style="{ left: `${b.x}%` }" :sprite="b.sprite" />
    <template v-for="(p, i) in plants" :key="p ? p.id : `e${i}`">
      <PixelArt v-if="p" class="plant grow" :class="p.kind" :style="{ left: `${SLOTS[i]}%` }" :sprite="p.sprite" />
    </template>
    <i v-for="s in specks" :key="s.id" class="speck" :style="{ left: `${6 + s.x * 86}%`, '--dx': `${(s.r - .5) * 16}px` }"></i>
    <div v-if="watering && effects" class="can">
      <PixelArt class="can-img" :sprite="WATERING_CAN" />
      <i class="drop d1"></i><i class="drop d2"></i><i class="drop d3"></i>
    </div>
  </div>
</template>

<style scoped>
.decor {
  position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  background:
    radial-gradient(ellipse at 70% 30%, rgba(90, 140, 70, .16), transparent 60%),
    linear-gradient(180deg, #1A2A1C 0%, #1D2F1F 50%, #20361F 100%);
}
.meadow { position: absolute; left: 0; right: 0; bottom: 18px; height: 24%; }
.blade { position: absolute; bottom: 0; width: 5px; border-radius: 4px 4px 0 0; transform-origin: 50% 100%; opacity: .85; animation: sway 6s ease-in-out infinite alternate; }
@keyframes sway { to { rotate: 5deg; } }
.bloom { position: absolute; width: 20px; height: 28px; opacity: .6; }
.vine { position: absolute; top: 0; bottom: 40px; width: 34px; background-repeat: repeat-y; opacity: .95;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='34' height='96' viewBox='0 0 34 96'%3E%3Cpath d='M17 0 C 6 16, 28 32, 17 48 C 6 64, 28 80, 17 96' fill='none' stroke='%233E7F35' stroke-width='3'/%3E%3Cpath d='M19 18 q 13 -9 15 3 q -9 6 -15 -3z' fill='%235FB04A'/%3E%3Cpath d='M15 66 q -13 -9 -15 3 q 9 6 15 -3z' fill='%237CC96A'/%3E%3Cpath d='M18 40 q 9 2 10 10 q -8 -2 -10 -10z' fill='%234E9E45'/%3E%3Ccircle cx='8' cy='40' r='2' fill='none' stroke='%235FB04A' stroke-width='1.4'/%3E%3C/svg%3E"); }
.vine.left { left: 4px; }
.vine.right { right: 4px; transform: scaleX(-1); }
.garland { position: absolute; top: 4px; left: 40px; right: 40px; height: 22px; opacity: .85;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='22' viewBox='0 0 80 22'%3E%3Cpath d='M0 6 Q 20 16, 40 6 T 80 6' fill='none' stroke='%233E7F35' stroke-width='2.4'/%3E%3Cpath d='M18 11 q 4 8 -2 10 q -3 -6 2 -10z' fill='%235FB04A'/%3E%3Cpath d='M58 11 q -4 8 2 10 q 3 -6 -2 -10z' fill='%237CC96A'/%3E%3Ccircle cx='40' cy='6' r='3' fill='%23F28FB5'/%3E%3C/svg%3E");
  background-repeat: repeat-x; }
.pole { position: absolute; right: 52px; top: 12%; bottom: 44px; width: 10px; border-radius: 5px; background: linear-gradient(90deg, #2E5A2A, #4E8A44, #2E5A2A); opacity: .75; }
.pole-flower { position: absolute; width: 25px; height: 35px; left: -8px; }
.pole-flower.f1 { top: 6%; }
.pole-flower.f2 { top: 38%; left: -14px; }
.pole-flower.f3 { top: 68%; }
.ladybug { position: absolute; right: 50px; top: 50%; width: 20px; height: 17px; animation: crawl 30s ease-in-out infinite alternate; }
@keyframes crawl { 0% { top: 78%; } 45% { top: 34%; } 55% { top: 34%; } 100% { top: 18%; } }
.frame { position: absolute; inset: 0; border: 6px solid #4A3726; border-radius: 10px; box-shadow: inset 0 0 0 2px #2E2218, inset 0 0 0 4px rgba(120, 90, 60, .35), inset 0 0 40px rgba(0, 0, 0, .35); }
.soil {
  position: absolute; left: 6px; right: 6px; bottom: 6px; height: 16px; border-radius: 0 0 6px 6px;
  background-color: #5A3E2A;
  background-image:
    radial-gradient(circle at 20% 40%, #7A5638 0 1.5px, transparent 2px),
    radial-gradient(circle at 70% 70%, #3E2A1C 0 1.5px, transparent 2px),
    radial-gradient(circle at 45% 20%, #6B4A30 0 1px, transparent 1.5px);
  background-size: 23px 16px, 31px 16px, 17px 16px;
  box-shadow: inset 0 2px 0 #6E4C33;
}
.plant { position: absolute; bottom: 20px; width: 28px; height: 28px; transform: translateX(-50%); transform-origin: 50% 100%; }
.plant.flower { width: 20px; height: 28px; }
.plant.grow { animation: grow 800ms cubic-bezier(.3, 1.5, .5, 1) both; }
@keyframes grow { 0% { transform: translateX(-50%) scale(.4, 0); filter: brightness(1.8); } 60% { transform: translateX(-50%) scale(1.25, 1.45); } 100% { transform: translateX(-50%) scale(1); filter: none; } }
.plant.flower.grow { animation: bloom 1100ms cubic-bezier(.3, 1.6, .5, 1) both; }
@keyframes bloom { 0% { transform: translateX(-50%) scale(.2); filter: brightness(2); } 45% { transform: translateX(-50%) scale(2.2); } 100% { transform: translateX(-50%) scale(1); filter: none; } }
.speck { position: absolute; bottom: 16px; width: 4px; height: 4px; background: #8A6240; animation: speck 700ms ease-out forwards; }
@keyframes speck {
  0% { transform: translate(0, 0); opacity: 1; }
  50% { transform: translate(calc(var(--dx) / 2), -14px); }
  100% { transform: translate(var(--dx), 0); opacity: 0; }
}
.can { position: absolute; left: 10px; bottom: 52px; width: 44px; height: 28px; animation: tilt 1.4s ease-in-out infinite alternate; transform-origin: 30% 80%; }
.can-img { width: 44px; height: 28px; }
@keyframes tilt { from { transform: rotate(4deg); } to { transform: rotate(18deg); } }
.drop { position: absolute; left: 46px; top: 10px; width: 3px; height: 6px; background: #8FD0F0; opacity: 0; animation: drop 900ms linear infinite; }
.drop.d2 { left: 51px; animation-delay: 300ms; }
.drop.d3 { left: 48px; animation-delay: 600ms; }
@keyframes drop { 0% { transform: translateY(0); opacity: .9; } 100% { transform: translateY(34px); opacity: 0; } }
</style>
