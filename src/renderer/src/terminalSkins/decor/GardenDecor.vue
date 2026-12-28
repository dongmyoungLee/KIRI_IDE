<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import PixelArt from '../PixelArt.vue'
import { CLOVER, FLOWER_COLORS, LADYBUG, SPROUT, WATERING_CAN, flower, type Sprite } from '../sprites'
import { useBursts, type DecorProps } from '../fx'

/** 터미널 정원: 흙빛 액자, 아래 여백의 흙과 풀, 오른쪽 덩굴과 무당벌레 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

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
    <div class="frame"></div>
    <div class="vine"></div>
    <PixelArt class="ladybug" :sprite="LADYBUG" />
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
  background: linear-gradient(180deg, #213320 0%, #1D2B20 55%, #1B271C 100%);
}
.frame { position: absolute; inset: 2px; border: 3px solid #4A3726; border-radius: 8px; box-shadow: inset 0 0 0 1px #2E2218, 0 0 0 1px #2E2218; }
.vine {
  position: absolute; top: 10px; right: 6px; bottom: 20px; width: 22px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='22' height='72' viewBox='0 0 22 72'%3E%3Cpath d='M11 0 C 4 12, 18 24, 11 36 C 4 48, 18 60, 11 72' fill='none' stroke='%233E7F35' stroke-width='2.4'/%3E%3Cpath d='M12 14 q 8 -6 10 2 q -6 4 -10 -2z' fill='%235FB04A'/%3E%3Cpath d='M10 50 q -8 -6 -10 2 q 6 4 10 -2z' fill='%237CC96A'/%3E%3Ccircle cx='6' cy='30' r='1.4' fill='none' stroke='%235FB04A' stroke-width='1'/%3E%3C/svg%3E");
  background-repeat: repeat-y; opacity: .9;
}
.ladybug { position: absolute; right: 9px; top: 60%; width: 14px; height: 12px; animation: crawl 28s ease-in-out infinite alternate; }
@keyframes crawl { 0% { top: 70%; } 45% { top: 30%; } 55% { top: 30%; } 100% { top: 15%; } }
.soil {
  position: absolute; left: 5px; right: 5px; bottom: 5px; height: 14px; border-radius: 0 0 5px 5px;
  background-color: #5A3E2A;
  background-image:
    radial-gradient(circle at 20% 40%, #7A5638 0 1.5px, transparent 2px),
    radial-gradient(circle at 70% 70%, #3E2A1C 0 1.5px, transparent 2px),
    radial-gradient(circle at 45% 20%, #6B4A30 0 1px, transparent 1.5px);
  background-size: 23px 14px, 31px 14px, 17px 14px;
  box-shadow: inset 0 2px 0 #6E4C33;
}
.plant { position: absolute; bottom: 17px; width: 28px; height: 28px; transform: translateX(-50%); transform-origin: 50% 100%; }
.plant.flower { width: 20px; height: 28px; }
.plant.grow { animation: grow 900ms steps(6) both; }
@keyframes grow { from { transform: translateX(-50%) scaleY(0); } to { transform: translateX(-50%) scaleY(1); } }
.plant.flower.grow { animation: bloom 900ms cubic-bezier(.3, 1.6, .5, 1) both; }
@keyframes bloom { from { transform: translateX(-50%) scale(.2); } to { transform: translateX(-50%) scale(1); } }
.speck { position: absolute; bottom: 14px; width: 3px; height: 3px; background: #8A6240; animation: speck 700ms ease-out forwards; }
@keyframes speck {
  0% { transform: translate(0, 0); opacity: 1; }
  50% { transform: translate(calc(var(--dx) / 2), -12px); }
  100% { transform: translate(var(--dx), 0); opacity: 0; }
}
.can { position: absolute; left: 8px; bottom: 26px; width: 28px; height: 18px; animation: tilt 1.4s ease-in-out infinite alternate; transform-origin: 30% 80%; }
.can-img { width: 28px; height: 18px; }
@keyframes tilt { from { transform: rotate(4deg); } to { transform: rotate(18deg); } }
.drop { position: absolute; left: 30px; top: 6px; width: 2px; height: 4px; background: #8FD0F0; opacity: 0; animation: drop 900ms linear infinite; }
.drop.d2 { left: 33px; animation-delay: 300ms; }
.drop.d3 { left: 31px; animation-delay: 600ms; }
@keyframes drop { 0% { transform: translateY(0); opacity: .9; } 100% { transform: translateY(14px); opacity: 0; } }
</style>
