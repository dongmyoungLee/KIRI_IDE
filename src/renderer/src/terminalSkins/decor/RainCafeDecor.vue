<script setup lang="ts">
import { ref, watch } from 'vue'
import { seeded } from '../art'
import { usePulse, type DecorProps } from '../fx'

/*
 * 비 오는 카페 창가: 화면 전체가 밤비 내리는 카페 유리창이다. 창밖에는 흐릿한 거리 불빛(보케)과 네온,
 * 유리에는 맺힌 물방울과 흘러내리는 빗방울. 둘레는 나무 창틀, 아래는 창턱에 김 나는 커피잔과 작은 화분.
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

const rnd = seeded(2112)
/** 창밖 불빛 번짐(위치 %, 크기 px, 색) */
const BOKEH = Array.from({ length: 34 }, () => ({
  x: rnd() * 100,
  y: 18 + rnd() * 70,
  size: 18 + rnd() * 70,
  color: ['rgba(255, 176, 90, .5)', 'rgba(255, 214, 140, .42)', 'rgba(255, 140, 70, .4)', 'rgba(90, 220, 210, .36)', 'rgba(240, 110, 150, .32)'][Math.floor(rnd() * 5)],
  delay: rnd() * 6
}))
/** 건물 창 불빛(흐릿한 네모) */
const WINDOWS = Array.from({ length: 22 }, () => ({ x: rnd() * 100, y: 4 + rnd() * 50, w: 10 + rnd() * 18, h: 14 + rnd() * 20, o: .18 + rnd() * .25 }))
/** 유리에 맺힌 물방울 */
const BEADS = Array.from({ length: 90 }, () => ({ x: rnd() * 100, y: rnd() * 100, size: 2 + rnd() * 5 }))
/** 흘러내리는 빗방울(가로 %, 길이, 시간, 지연) */
const RUNS = Array.from({ length: 12 }, () => ({ x: 3 + rnd() * 94, size: 5 + rnd() * 4, dur: 5 + rnd() * 7, delay: -rnd() * 12 }))

// Enter: 큰 물방울이 주르륵 흘러내린다
const bigDrop = usePulse(() => props.fx.enter, on, 1500)
const dropX = ref(50)
watch(() => props.fx.enter, () => { dropX.value = 12 + Math.random() * 76 })
// 응답이 끝나면 커피를 한 잔 더 채운다
const refill = usePulse(() => props.fx.done, on, 1800)
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <div class="outside">
      <i v-for="(w, i) in WINDOWS" :key="`w${i}`" class="win" :style="{ left: `${w.x}%`, top: `${w.y}%`, width: `${w.w}px`, height: `${w.h}px`, opacity: w.o }"></i>
      <i v-for="(b, i) in BOKEH" :key="`b${i}`" class="bokeh" :style="{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.size}px`, height: `${b.size}px`, background: b.color, animationDelay: `${b.delay}s` }"></i>
      <i class="neon n1"></i><i class="neon n2"></i>
      <div class="rain"></div>
    </div>
    <div class="glass">
      <i v-for="(b, i) in BEADS" :key="`d${i}`" class="bead" :style="{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.size}px`, height: `${b.size * 1.15}px` }"></i>
      <i v-for="(r, i) in RUNS" :key="`r${i}`" class="run" :style="{ left: `${r.x}%`, '--s': `${r.size}px`, animationDuration: `${r.dur}s`, animationDelay: `${r.delay}s` }"></i>
      <i v-if="bigDrop.on.value" :key="`big${bigDrop.n.value}`" class="big" :style="{ left: `${dropX}%` }"></i>
    </div>
    <div class="scrim"></div>

    <div class="frame"></div>
    <div class="sill"></div>
    <div class="cup" :class="{ strong: effects && fx.responding, refill: refill.on.value }">
      <svg class="steam" viewBox="0 0 60 80">
        <path class="s1" d="M20 78 C 10 64, 30 56, 20 42 C 12 30, 28 22, 20 8" />
        <path class="s2" d="M32 78 C 24 62, 42 54, 32 38 C 24 26, 40 18, 32 2" />
        <path class="s3" d="M44 78 C 36 66, 52 58, 44 46 C 38 36, 50 28, 44 16" />
      </svg>
      <i class="saucer"></i>
      <i class="handle"></i>
      <i class="mug"><i :key="`c${refill.n.value}`" class="coffee"></i></i>
    </div>
    <div class="plant">
      <i class="leaf l1"></i><i class="leaf l2"></i><i class="leaf l3"></i><i class="leaf l4"></i><i class="leaf l5"></i>
      <i class="pot"></i>
    </div>
  </div>
</template>

<style scoped>
.decor { position: absolute; inset: 0; pointer-events: none; overflow: hidden; background: linear-gradient(180deg, #121722 0%, #1A1F2A 55%, #241F1E 100%); }
.outside { position: absolute; inset: 0; filter: blur(3px); }
.win { position: absolute; background: #F2C27A; border-radius: 2px; }
.bokeh { position: absolute; border-radius: 50%; transform: translate(-50%, -50%); filter: blur(2px); animation: shimmer 6s ease-in-out infinite; }
@keyframes shimmer { 50% { opacity: .6; } }
.neon { position: absolute; border-radius: 4px; filter: blur(1px); }
.neon.n1 { right: 18%; top: 44%; width: 70px; height: 18px; background: rgba(90, 230, 210, .5); box-shadow: 0 0 18px 6px rgba(90, 230, 210, .3); animation: neon 4s steps(1) infinite; }
.neon.n2 { left: 22%; top: 52%; width: 16px; height: 60px; background: rgba(250, 120, 160, .42); box-shadow: 0 0 18px 6px rgba(250, 120, 160, .25); }
@keyframes neon { 0%, 88%, 94% { opacity: 1; } 90%, 96% { opacity: .35; } }
/* 창밖의 빗줄기 */
.rain {
  position: absolute; inset: -40px 0 0; opacity: .32;
  background-image: repeating-linear-gradient(100deg, transparent 0 22px, rgba(200, 220, 240, .6) 22px 23px, transparent 23px 47px);
  background-size: 100% 90px; animation: pour .5s linear infinite;
}
@keyframes pour { to { background-position: -12px 90px; } }
.glass { position: absolute; inset: 0; }
.bead {
  position: absolute; border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, rgba(255, 255, 255, .7) 0 20%, rgba(180, 200, 220, .18) 30%, rgba(20, 30, 40, .25) 75%);
  box-shadow: 0 1px 1px rgba(0, 0, 0, .3);
}
.run {
  position: absolute; top: -40px; width: var(--s); height: calc(var(--s) * 1.3); border-radius: 50% 50% 50% 50% / 60% 60% 40% 40%;
  background: radial-gradient(circle at 35% 35%, rgba(255, 255, 255, .8) 0 18%, rgba(190, 210, 230, .25) 35%, rgba(20, 30, 40, .3) 80%);
  animation: run linear infinite;
}
.run::before { content: ''; position: absolute; left: 35%; bottom: 100%; width: 30%; height: 90px; background: linear-gradient(0deg, rgba(200, 220, 240, .22), transparent); border-radius: 2px; }
@keyframes run { 0% { transform: translateY(0); } 100% { transform: translateY(calc(100vh + 80px)); } }
.big {
  position: absolute; top: -30px; width: 14px; height: 18px; border-radius: 50% 50% 50% 50% / 60% 60% 40% 40%;
  background: radial-gradient(circle at 35% 30%, #FFFFFF 0 16%, rgba(200, 225, 245, .5) 30%, rgba(30, 45, 60, .45) 85%);
  box-shadow: 0 0 10px rgba(200, 230, 255, .5); animation: big 1500ms cubic-bezier(.5, 0, .9, .6) forwards;
}
.big::before { content: ''; position: absolute; left: 3px; bottom: 100%; width: 8px; height: 60vh; background: linear-gradient(0deg, rgba(220, 235, 250, .35), rgba(220, 235, 250, 0)); border-radius: 4px; }
@keyframes big { 0% { transform: translateY(0); } 100% { transform: translateY(110vh); } }
/* 글이 잘 보이게 글 영역만 살짝 어둡게(유리 김 서린 느낌) */
.scrim {
  position: absolute; top: calc(var(--pt) - 8px); right: calc(var(--pr) - 10px); bottom: calc(var(--pb) - 8px); left: calc(var(--pl) - 10px);
  background: rgba(14, 16, 22, .44); border-radius: 8px; box-shadow: 0 0 30px 10px rgba(14, 16, 22, .35);
}
.frame {
  position: absolute; inset: 0; border: 14px solid #4A3020; border-bottom: 0;
  box-shadow: inset 0 0 0 2px #2A1A10, inset 0 0 0 5px #6A4A30, inset 0 0 0 7px #2A1A10, inset 0 10px 24px rgba(0, 0, 0, .5);
}
.sill {
  position: absolute; left: 0; right: 0; bottom: 0; height: 52px;
  background: linear-gradient(180deg, #7A5232 0, #6A4428 8px, #5A3A22 60%, #3E2816 100%);
  box-shadow: 0 -3px 0 #8E6440, 0 -6px 14px rgba(0, 0, 0, .45);
}
.sill::after { content: ''; position: absolute; inset: 0; background: repeating-linear-gradient(90deg, rgba(0, 0, 0, .08) 0 2px, transparent 2px 37px, rgba(255, 220, 180, .05) 37px 39px, transparent 39px 83px); }
.cup { position: absolute; left: 30px; bottom: 16px; width: 64px; height: 56px; transform: scale(1.3); transform-origin: 0 100%; }
.mug { position: absolute; left: 8px; bottom: 6px; width: 40px; height: 40px; border-radius: 4px 4px 14px 14px; background: linear-gradient(90deg, #CFC3AE, #EFE6D6 40%, #BDB09A); overflow: hidden; box-shadow: inset 0 -4px 6px rgba(0, 0, 0, .15); }
.coffee { position: absolute; left: 3px; right: 3px; top: 4px; height: 6px; border-radius: 50%; background: #3A2214; box-shadow: inset 0 2px 2px #1E1008; }
.refill .coffee { animation: pour-in 1800ms ease-out; }
@keyframes pour-in { 0% { top: 26px; } 60% { top: 3px; } 100% { top: 4px; } }
.handle { position: absolute; left: 44px; bottom: 14px; width: 14px; height: 20px; border: 5px solid #DCD0BC; border-left: 0; border-radius: 0 12px 12px 0; }
.saucer { position: absolute; left: 0; bottom: 0; width: 58px; height: 9px; border-radius: 50%; background: linear-gradient(180deg, #E8DFCF, #B8AC98); }
.steam { position: absolute; left: 0; bottom: 44px; width: 60px; height: 80px; fill: none; stroke: rgba(240, 236, 228, .42); stroke-width: 3; stroke-linecap: round; filter: blur(1.5px); }
.steam path { opacity: 0; animation: steam 3.2s ease-out infinite; }
.steam .s2 { animation-delay: -1.1s; }
.steam .s3 { animation-delay: -2.2s; }
@keyframes steam { 0% { transform: translateY(14px) scaleY(.7); opacity: 0; } 30% { opacity: 1; } 100% { transform: translateY(-18px) scaleY(1.1); opacity: 0; } }
.cup.strong .steam { stroke: rgba(250, 246, 238, .7); stroke-width: 4.5; height: 110px; }
.cup.strong .steam path { animation-duration: 1.5s; }
.cup.refill .steam { stroke: rgba(255, 250, 240, .85); }
.plant { position: absolute; right: 30px; bottom: 16px; width: 54px; height: 64px; }
.pot { position: absolute; left: 8px; bottom: 0; width: 38px; height: 30px; background: linear-gradient(90deg, #A0522D, #C8743E 45%, #8A4422); clip-path: polygon(0 0, 100% 0, 88% 100%, 12% 100%); }
.pot::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 7px; background: #B5603A; }
.leaf { position: absolute; bottom: 26px; left: 22px; width: 12px; height: 26px; border-radius: 50% 50% 40% 40% / 70% 70% 30% 30%; background: linear-gradient(90deg, #5E9468, #8CC08E); transform-origin: 50% 100%; }
.leaf.l1 { transform: rotate(-50deg); }
.leaf.l2 { transform: rotate(-22deg); height: 30px; }
.leaf.l3 { transform: rotate(0deg); height: 34px; }
.leaf.l4 { transform: rotate(24deg); height: 30px; }
.leaf.l5 { transform: rotate(52deg); }
</style>
