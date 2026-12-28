<script setup lang="ts">
import { ref, watch } from 'vue'
import PixelArt from '../PixelArt.vue'
import { ORE_DIAMOND, ORE_EMERALD, ORE_GOLD, PICKAXE, TORCH, type Sprite } from '../sprites'
import { stoneTile } from '../art'
import { useBursts, usePulse, type DecorProps } from '../fx'

/*
 * 블록 동굴: 화면 전체가 돌 블록 벽이고(블록 이음매가 보인다), 광석 블록이 박혀 있고, 양옆 횃불이 벽을 비춘다.
 * 글 영역은 어둡게 비치는 돌 액자 창이다. 아래 여백에 경험치 막대.
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

const WALL = stoneTile(['#4A5058', '#42474E', '#3B4046', '#353A40', '#2F3338'], '#202328', 11)

/** 벽에 박힌 광석(위치 %, 크기 px). 글 뒤에 있는 것은 창의 어두운 막 아래에서 흐리게 보인다 */
const ORES: { x: number; y: number; size: number; sprite: Sprite }[] = [
  { x: 1, y: 1, size: 40, sprite: ORE_DIAMOND }, { x: 95.5, y: 1, size: 40, sprite: ORE_GOLD },
  { x: 1, y: 86, size: 40, sprite: ORE_EMERALD }, { x: 95.5, y: 86, size: 40, sprite: ORE_DIAMOND },
  { x: .5, y: 22, size: 32, sprite: ORE_GOLD }, { x: .5, y: 64, size: 32, sprite: ORE_DIAMOND },
  { x: 96.5, y: 20, size: 32, sprite: ORE_EMERALD }, { x: 96.5, y: 66, size: 32, sprite: ORE_GOLD },
  { x: 74, y: 12, size: 56, sprite: ORE_DIAMOND }, { x: 86, y: 40, size: 64, sprite: ORE_GOLD },
  { x: 70, y: 58, size: 48, sprite: ORE_EMERALD }, { x: 84, y: 72, size: 56, sprite: ORE_DIAMOND },
  { x: 58, y: 80, size: 40, sprite: ORE_GOLD }, { x: 40, y: 70, size: 36, sprite: ORE_EMERALD }
]
const POP_COLORS = ['#7D838C', '#5B6067', '#4FD8E8', '#F2C43A', '#3BCB5A']

const frags = useBursts(() => props.fx.type, on, 8, 650)
const flare = usePulse(() => props.fx.enter, on, 900)
const loot = usePulse(() => props.fx.done, on, 1600)
const lootSprite = ref<Sprite>(ORE_DIAMOND)
/** 경험치: 응답이 끝날 때마다 조금씩 찬다 */
const xp = ref(36)
watch(() => props.fx.done, () => {
  if (!props.effects) return
  lootSprite.value = [ORE_DIAMOND, ORE_GOLD, ORE_EMERALD][Math.floor(Math.random() * 3)]
  xp.value = xp.value >= 96 ? 8 : Math.min(100, xp.value + 12)
})
</script>

<template>
  <div class="decor" :class="{ still: !effects }" :style="{ backgroundImage: WALL }" aria-hidden="true">
    <div class="light left" :class="{ flare: flare.on.value }"></div>
    <div class="light right" :class="{ flare: flare.on.value }"></div>
    <PixelArt
      v-for="(o, i) in ORES"
      :key="i"
      class="ore"
      :style="{ left: `${o.x}%`, top: `${o.y}%`, width: `${o.size}px`, height: `${o.size}px`, animationDelay: `${(i % 5) * .7}s` }"
      :sprite="o.sprite"
    />
    <div class="panel"><span class="plate">[ CLAUDE CAVE ]</span></div>
    <PixelArt class="torch left" :class="{ flare: flare.on.value }" :sprite="TORCH" />
    <PixelArt class="torch right" :class="{ flare: flare.on.value }" :sprite="TORCH" />

    <div class="xp"><div class="xp-fill" :style="{ width: `${xp}%` }"></div></div>
    <PixelArt v-if="effects && fx.responding" class="pick" :sprite="PICKAXE" />
    <i v-for="f in frags" :key="f.id" class="frag" :style="{ left: `${10 + f.x * 80}%`, background: POP_COLORS[Math.floor(f.r * POP_COLORS.length)], '--dx': `${(f.y - .5) * 30}px` }"></i>
    <div v-if="loot.on.value" :key="`loot-${loot.n.value}`" class="loot">
      <PixelArt class="loot-ore" :sprite="lootSprite" /><span>+1 광석 획득</span>
    </div>
  </div>
</template>

<style scoped>
.decor {
  position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  background-color: #3B4046; background-size: 64px 64px; image-rendering: pixelated;
  --pixel: "GalmuriMono11", "Galmuri11", "DungGeunMo", var(--term-font, monospace);
}
/* 횃불 빛: 벽을 주황빛으로 비추고 조금씩 흔들린다 */
.light { position: absolute; top: calc(42% - 170px); width: 380px; height: 380px; border-radius: 50%; background: radial-gradient(circle, rgba(255, 170, 60, .34) 0%, rgba(255, 140, 40, .12) 38%, transparent 68%); animation: glowflick 1.8s ease-in-out infinite alternate; }
.light.left { left: -170px; }
.light.right { right: -170px; animation-delay: -.9s; }
@keyframes glowflick { 0% { opacity: .75; } 40% { opacity: 1; } 70% { opacity: .85; } 100% { opacity: .95; } }
.light.flare { animation: none; opacity: 1; filter: brightness(1.8); transform: scale(1.25); transition: transform 200ms, filter 200ms; }
.ore { position: absolute; animation: glint 3.4s ease-in-out infinite; }
@keyframes glint { 50% { filter: brightness(1.35) drop-shadow(0 0 6px rgba(150, 230, 255, .6)); } }
.panel {
  position: absolute; top: calc(var(--pt) - 10px); right: calc(var(--pr) - 10px); bottom: calc(var(--pb) - 10px); left: calc(var(--pl) - 10px);
  background: rgba(12, 14, 18, .58);
  border: 6px solid; border-color: #2A2E33 #868C95 #868C95 #2A2E33;
  box-shadow: 0 0 0 3px #15181C, inset 0 0 0 3px #0B0D10;
}
.plate {
  position: absolute; left: 50%; top: -30px; transform: translateX(-50%); padding: 2px 20px; white-space: nowrap;
  background: #5B6067; color: #FFD24A; font: 800 16px/20px var(--pixel); letter-spacing: .08em; text-shadow: 2px 2px 0 #2A1E05;
  border: 4px solid; border-color: #868C95 #2A2E33 #2A2E33 #868C95; box-shadow: 0 0 0 3px #15181C;
}
.torch { position: absolute; top: 40%; width: 20px; height: 55px; z-index: 0; }
.torch.left { left: 10px; }
.torch.right { right: 10px; }
.torch :deep(.flame) { transform-box: fill-box; transform-origin: 50% 100%; animation: flicker 500ms steps(2) infinite alternate; }
@keyframes flicker { to { opacity: .75; transform: scaleY(1.15); } }
.torch.flare { filter: drop-shadow(0 0 12px rgba(255, 190, 60, 1)) drop-shadow(0 0 26px rgba(255, 140, 30, .85)) brightness(1.4); }
.torch.flare :deep(.flame) { animation: flare 900ms ease-out; }
@keyframes flare { 0% { transform: scale(1); } 25% { transform: scale(2.2, 2.8); } 100% { transform: scale(1); } }
.xp {
  position: absolute; left: 80px; right: 80px; bottom: 10px; height: 12px;
  background: #1C2618; box-shadow: 0 0 0 3px #0B0F09, inset 0 2px 0 #121910;
}
.xp-fill {
  height: 100%; transition: width 600ms steps(6);
  background: linear-gradient(180deg, #8EF06A 0 30%, #4FC234 30% 100%);
  -webkit-mask: repeating-linear-gradient(90deg, #000 0 10px, transparent 10px 12px);
  mask: repeating-linear-gradient(90deg, #000 0 10px, transparent 10px 12px);
}
.pick { position: absolute; left: 46px; bottom: 6px; width: 26px; height: 26px; transform-origin: 10% 95%; animation: swing 480ms ease-in-out infinite alternate; }
@keyframes swing { from { transform: rotate(-40deg); } to { transform: rotate(28deg); } }
.frag { position: absolute; bottom: 24px; width: 6px; height: 6px; animation: frag 650ms cubic-bezier(.2, .7, .4, 1) forwards; }
@keyframes frag {
  0% { transform: translate(0, 0); opacity: 1; }
  45% { transform: translate(calc(var(--dx) * .5), -18px); }
  100% { transform: translate(var(--dx), 4px); opacity: 0; }
}
.loot {
  position: absolute; right: 84px; bottom: 26px; display: flex; align-items: center; gap: 6px; padding: 2px 10px 2px 4px;
  background: rgba(16, 18, 22, .94); box-shadow: 0 0 0 3px #868C95;
  color: #FFE17A; font: 800 15px/22px var(--pixel); text-shadow: 1px 1px 0 #000;
  animation: loot 1600ms ease-out forwards;
}
.loot-ore { width: 20px; height: 20px; animation: spin-ore 600ms steps(4) 2; }
@keyframes spin-ore { 50% { transform: scaleX(-1); } }
@keyframes loot {
  0% { transform: translateY(10px) scale(.8); opacity: 0; }
  15% { transform: translateY(0) scale(1.08); opacity: 1; }
  25% { transform: scale(1); }
  80% { opacity: 1; }
  100% { transform: translateY(-6px); opacity: 0; }
}
</style>
