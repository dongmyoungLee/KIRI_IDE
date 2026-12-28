<script setup lang="ts">
import { ref, watch } from 'vue'
import PixelArt from '../PixelArt.vue'
import { ORE_DIAMOND, ORE_EMERALD, ORE_GOLD, PICKAXE, TORCH, type Sprite } from '../sprites'
import { useBursts, usePulse, type DecorProps } from '../fx'

/** 블록 동굴: 돌 블록 둘레, 모서리의 빛나는 광석, 양옆 횃불, 아래 여백의 경험치 막대 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

/** 둘레의 광석 블록(모서리 넷과 양옆 가장자리). side 는 가장자리 블록의 세로 위치(%) */
const ORES: { cls: string; sprite: Sprite; side?: number }[] = [
  { cls: 'tl', sprite: ORE_DIAMOND }, { cls: 'tr', sprite: ORE_GOLD },
  { cls: 'bl', sprite: ORE_EMERALD }, { cls: 'br', sprite: ORE_DIAMOND },
  { cls: 'l', sprite: ORE_GOLD, side: 22 }, { cls: 'l', sprite: ORE_EMERALD, side: 66 }, { cls: 'l', sprite: ORE_DIAMOND, side: 80 },
  { cls: 'r', sprite: ORE_EMERALD, side: 18 }, { cls: 'r', sprite: ORE_DIAMOND, side: 62 }, { cls: 'r', sprite: ORE_GOLD, side: 78 }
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
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <div class="panel"></div>
    <PixelArt v-for="(o, i) in ORES" :key="i" class="ore" :class="o.cls" :style="o.side === undefined ? undefined : { top: `${o.side}%`, animationDelay: `${i * .45}s` }" :sprite="o.sprite" />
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
  background-color: #3A3F45;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32' shape-rendering='crispEdges'%3E%3Crect width='32' height='32' fill='%233A3F45'/%3E%3Crect x='0' y='0' width='8' height='8' fill='%23444950'/%3E%3Crect x='16' y='4' width='8' height='4' fill='%23323639'/%3E%3Crect x='8' y='12' width='8' height='8' fill='%2334383D'/%3E%3Crect x='24' y='16' width='8' height='8' fill='%23474C53'/%3E%3Crect x='4' y='24' width='8' height='8' fill='%23313539'/%3E%3Crect x='20' y='26' width='4' height='4' fill='%234B5057'/%3E%3Crect x='28' y='0' width='4' height='8' fill='%23353A3F'/%3E%3Crect x='12' y='28' width='8' height='4' fill='%23404549'/%3E%3C/svg%3E");
  background-size: 32px 32px;
  image-rendering: pixelated;
}
.panel {
  position: absolute; top: calc(var(--pt) - 7px); right: calc(var(--pr) - 7px); bottom: calc(var(--pb) - 7px); left: calc(var(--pl) - 7px);
  background: rgba(18, 21, 25, .94);
  border: 4px solid; border-color: #2A2E33 #7D838C #7D838C #2A2E33;
  box-shadow: 0 0 0 2px #16191C, inset 0 0 0 2px #0D0F12;
}
.ore { position: absolute; width: 24px; height: 24px; animation: glint 3.2s ease-in-out infinite; }
.ore.tl { left: 2px; top: 1px; }
.ore.tr { right: 2px; top: 1px; animation-delay: .8s; }
.ore.bl { left: 2px; bottom: 6px; animation-delay: 1.6s; }
.ore.br { right: 2px; bottom: 6px; animation-delay: 2.4s; }
.ore.l { left: 1px; }
.ore.r { right: 1px; }
@keyframes glint { 50% { filter: brightness(1.35) drop-shadow(0 0 4px rgba(150, 230, 255, .55)); } }
.torch { position: absolute; top: 42%; width: 10px; height: 28px; }
.torch.left { left: 8px; }
.torch.right { right: 8px; }
.torch :deep(.flame) { transform-box: fill-box; transform-origin: 50% 100%; animation: flicker 600ms steps(2) infinite alternate; }
@keyframes flicker { to { opacity: .8; } }
.torch.flare { filter: drop-shadow(0 0 6px rgba(255, 190, 60, .95)) brightness(1.3); transition: filter 120ms; }
.torch.flare :deep(.flame) { animation: flare 900ms ease-out; }
@keyframes flare { 0% { transform: scale(1); } 25% { transform: scale(1.8, 2.2); } 100% { transform: scale(1); } }
.xp {
  position: absolute; left: 60px; right: 60px; bottom: 11px; height: 10px;
  background: #1C2618; box-shadow: 0 0 0 2px #0B0F09, inset 0 2px 0 #121910;
}
.xp-fill {
  height: 100%; transition: width 600ms steps(6);
  background: linear-gradient(180deg, #8EF06A 0 30%, #4FC234 30% 100%);
  -webkit-mask: repeating-linear-gradient(90deg, #000 0 9px, transparent 9px 11px);
  mask: repeating-linear-gradient(90deg, #000 0 9px, transparent 9px 11px);
}
.pick { position: absolute; left: 32px; bottom: 6px; width: 20px; height: 20px; transform-origin: 10% 95%; animation: swing 520ms ease-in-out infinite alternate; }
@keyframes swing { from { transform: rotate(-35deg); } to { transform: rotate(25deg); } }
.frag { position: absolute; bottom: 20px; width: 4px; height: 4px; animation: frag 650ms cubic-bezier(.2, .7, .4, 1) forwards; }
@keyframes frag {
  0% { transform: translate(0, 0); opacity: 1; }
  45% { transform: translate(calc(var(--dx) * .5), -16px); }
  100% { transform: translate(var(--dx), 4px); opacity: 0; }
}
.loot {
  position: absolute; right: 64px; bottom: 24px; display: flex; align-items: center; gap: 4px; padding: 1px 6px 1px 2px;
  background: rgba(16, 18, 22, .9); box-shadow: 0 0 0 2px #7D838C;
  color: #FFE17A; font-size: 11px; font-weight: 700; line-height: 14px; text-shadow: 1px 1px 0 #000;
  font-family: "GalmuriMono11", "Galmuri11", "DungGeunMo", var(--term-font, monospace);
  animation: loot 1600ms ease-out forwards;
}
.loot-ore { width: 12px; height: 12px; }
@keyframes loot {
  0% { transform: translateY(8px); opacity: 0; }
  15% { transform: translateY(0); opacity: 1; }
  80% { opacity: 1; }
  100% { transform: translateY(-4px); opacity: 0; }
}
</style>
