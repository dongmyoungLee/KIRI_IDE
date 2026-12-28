<script setup lang="ts">
import { ref, watch } from 'vue'
import PixelArt from '../PixelArt.vue'
import { DIAMOND, MOON } from '../sprites'
import { starField } from '../art'
import { useBursts, usePulse, type DecorProps } from '../fx'

/*
 * 픽셀 밤하늘: 화면 전체가 별이 뜬 픽셀 밤하늘이고(큰 네모 달, 흘러가는 구름, 아래쪽 언덕과 나무 그림자),
 * 글 영역은 옅게 비치는 대화 상자(회색 픽셀 테두리와 제목 판)다. 아래 여백에 레벨·경험치 막대와 업적 알림.
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

const STARS = starField(150, ['#E9EEF5', '#FFF3B0', '#BFD6FF', '#FFFFFF'])

const flashes = useBursts(() => props.fx.type, on, 8, 600)
const toast = usePulse(() => props.fx.done, on, 3400)
const gain = usePulse(() => props.fx.enter, on, 1100)

/** 경험치: Enter 마다 조금씩 차고, 다 차면 레벨이 오른다 */
const xp = ref(30)
const level = ref(1)
const levelUp = usePulse(() => level.value, on, 900)
watch(() => props.fx.enter, () => {
  if (!props.effects) return
  if (xp.value + 12 >= 100) {
    xp.value = 4
    level.value++
  } else xp.value += 12
})
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <i
      v-for="(s, i) in STARS"
      :key="i"
      class="star"
      :class="{ tw: s.twinkle, flash: flashes.some((f) => Math.floor(f.x * STARS.length) === i) }"
      :style="{ left: `${s.x}%`, top: `${s.y}%`, width: `${s.size}px`, height: `${s.size}px`, background: s.color, animationDelay: `${s.delay}s` }"
    ></i>
    <div class="moon-glow"></div>
    <PixelArt class="moon" :sprite="MOON" />

    <svg class="cloud c1" viewBox="0 0 24 8" shape-rendering="crispEdges"><path d="M6 2h6v-1h5v2h3v2h3v3h-23v-3h3v-2h3z" /></svg>
    <svg class="cloud c2" viewBox="0 0 24 8" shape-rendering="crispEdges"><path d="M4 3h5v-2h7v2h4v2h4v3h-24v-3h4z" /></svg>
    <svg class="cloud c3" viewBox="0 0 24 8" shape-rendering="crispEdges"><path d="M8 2h8v2h5v2h3v2h-24v-2h4v-2h4z" /></svg>
    <i v-if="effects && fx.responding" class="shoot"></i>

    <svg class="hills" viewBox="0 0 400 100" preserveAspectRatio="none" shape-rendering="crispEdges">
      <path class="far" d="M0 40h20v-6h20v-6h30v6h20v8h30v-10h20v-8h30v8h20v10h40v-6h30v-8h30v8h20v10h30v-6h30v-4h30v60h-400z" />
      <path class="near" d="M0 66h30v-8h40v-6h30v6h40v10h40v-8h30v-6h40v6h30v8h40v-6h30v-4h30v52h-400z" />
      <g class="trees">
        <path d="M46 52h4v-6h4v-6h4v-8h4v8h4v6h4v6h4v6h-28z" />
        <path d="M300 54h4v-6h4v-8h4v-6h4v6h4v8h4v6h4v6h-28z" />
        <path d="M330 58h3v-5h3v-6h3v-6h3v6h3v6h3v5h3v6h-21z" />
      </g>
    </svg>

    <div class="panel">
      <i class="nub tl"></i><i class="nub tr"></i><i class="nub bl"></i><i class="nub br"></i>
      <span class="plate">CLAUDE CODE</span>
    </div>

    <div class="hud">
      <span class="lvl" :class="{ up: levelUp.on.value }">{{ level }}</span>
      <span v-if="gain.on.value" :key="`xp-${gain.n.value}`" class="gain">+12 XP</span>
      <div class="xp"><div class="xp-fill" :style="{ width: `${xp}%` }"></div></div>
    </div>

    <div v-if="toast.on.value" :key="`t-${toast.n.value}`" class="toast">
      <PixelArt class="gem" :sprite="DIAMOND" />
      <div class="toast-t"><b>Achievement Get!</b><span>응답 완료</span></div>
    </div>
  </div>
</template>

<style scoped>
.decor {
  position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  background: linear-gradient(180deg, #08112A 0%, #0F1D44 45%, #1A2B4E 80%, #1C2C47 100%);
  --pixel: "GalmuriMono11", "Galmuri11", "DungGeunMo", var(--term-font, monospace);
}
.star { position: absolute; opacity: .85; }
.star.tw { animation: twinkle 3.6s steps(3) infinite; }
@keyframes twinkle { 50% { opacity: .2; } }
.star.flash { animation: flash 600ms ease-out; box-shadow: 0 0 8px 3px rgba(255, 240, 180, .9); background: #FFF3B0 !important; }
@keyframes flash { 0% { transform: scale(3); } 100% { transform: scale(1); } }
.moon { position: absolute; top: 72px; right: 9%; width: 88px; height: 88px; opacity: .9; }
.moon-glow { position: absolute; top: 34px; right: calc(9% - 38px); width: 164px; height: 164px; border-radius: 50%; background: radial-gradient(circle, rgba(200, 220, 255, .28) 0%, rgba(200, 220, 255, .08) 45%, transparent 70%); }
.cloud { position: absolute; fill: #42577F; opacity: .6; animation: drift 140s linear infinite; }
.cloud.c1 { top: 9%; left: 12%; width: 180px; height: 60px; }
.cloud.c2 { top: 26%; left: 55%; width: 140px; height: 46px; opacity: .4; animation-duration: 180s; animation-delay: -60s; }
.cloud.c3 { top: 46%; left: 30%; width: 220px; height: 72px; opacity: .3; animation-duration: 220s; animation-delay: -110s; }
@keyframes drift { from { translate: -30vw 0; } to { translate: 80vw 0; } }
.shoot {
  position: absolute; top: 14%; right: -80px; width: 90px; height: 3px;
  background: linear-gradient(90deg, #FFF3B0, rgba(255, 243, 176, 0));
  animation: shoot 1.5s linear infinite;
}
@keyframes shoot {
  0% { transform: translate(0, 0) rotate(-14deg); opacity: 0; }
  10% { opacity: 1; }
  70% { opacity: 1; }
  100% { transform: translate(-70vw, 22vh) rotate(-14deg); opacity: 0; }
}
.hills { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 30%; }
.hills .far { fill: #15244A; }
.hills .near { fill: #0D1730; }
.hills .trees { fill: #0A1226; }
.panel {
  position: absolute; top: calc(var(--pt) - 10px); right: calc(var(--pr) - 10px); bottom: calc(var(--pb) - 10px); left: calc(var(--pl) - 10px);
  background: rgba(14, 22, 40, .46);
  border: 5px solid; border-color: #A3AAB4 #50565F #50565F #A3AAB4;
  box-shadow: 0 0 0 3px #0A0E16, inset 0 0 0 3px #0A0E16, 0 6px 0 3px rgba(0, 0, 0, .35);
}
.nub { position: absolute; width: 12px; height: 12px; background: #BFC5CE; box-shadow: inset -3px -3px 0 #6B717A, 0 0 0 3px #0A0E16; }
.nub.tl { left: -9px; top: -9px; }
.nub.tr { right: -9px; top: -9px; }
.nub.bl { left: -9px; bottom: -9px; }
.nub.br { right: -9px; bottom: -9px; }
.plate {
  position: absolute; left: 50%; top: -24px; transform: translateX(-50%); padding: 3px 22px; white-space: nowrap;
  background: #B5BBC4; color: #1E2430; font: 800 15px/18px var(--pixel); letter-spacing: .12em;
  border: 4px solid; border-color: #D6DBE2 #6B717A #6B717A #D6DBE2; box-shadow: 0 0 0 3px #0A0E16;
}
.hud { position: absolute; left: 50%; bottom: 8px; width: min(42%, 380px); transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 2px; }
.lvl { color: #8EF06A; font: 800 14px/15px var(--pixel); text-shadow: 1px 0 0 #0B0F09, -1px 0 0 #0B0F09, 0 1px 0 #0B0F09, 0 -1px 0 #0B0F09; }
.lvl.up { animation: lvl 900ms steps(4); }
@keyframes lvl { 30% { transform: scale(1.7); color: #FFE594; } }
.gain {
  position: absolute; right: -10px; bottom: 8px; color: #AEF08E; font: 800 15px/1 var(--pixel);
  text-shadow: 1px 0 0 #0B0F09, -1px 0 0 #0B0F09, 0 1px 0 #0B0F09, 0 -1px 0 #0B0F09;
  animation: gain 1100ms steps(10) forwards;
}
@keyframes gain { 0% { transform: translateY(6px); opacity: 0; } 20% { transform: translateY(-4px) scale(1.25); opacity: 1; } 100% { transform: translateY(-24px); opacity: 0; } }
.xp { width: 100%; height: 9px; background: #1A2418; box-shadow: 0 0 0 2px #0B0F09; }
.xp-fill {
  height: 100%; transition: width 500ms steps(5);
  background: linear-gradient(180deg, #AEF08E 0 35%, #5BC83A 35% 100%);
  -webkit-mask: repeating-linear-gradient(90deg, #000 0 12px, transparent 12px 14px);
  mask: repeating-linear-gradient(90deg, #000 0 12px, transparent 12px 14px);
}
.toast {
  position: absolute; right: 24px; bottom: 6px; display: flex; align-items: center; gap: 8px; padding: 3px 12px 3px 8px;
  background: #1B1A17; box-shadow: 0 0 0 3px #C9A43A, 0 0 0 5px #1B1A17; font-family: var(--pixel);
  animation: toast 3400ms steps(12) forwards;
}
.gem { width: 20px; height: 17px; }
.toast-t { display: flex; flex-direction: column; line-height: 15px; }
.toast-t b { color: #FFD866; font-size: 13px; }
.toast-t span { color: #F1F3F7; font-size: 12px; }
@keyframes toast {
  0% { transform: translateX(130%); }
  10% { transform: translateX(0); }
  88% { transform: translateX(0); }
  100% { transform: translateX(130%); }
}
</style>
