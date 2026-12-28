<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import { seeded } from '../art'
import { useBursts, usePulse, type DecorProps } from '../fx'

/*
 * 한지 먹: 결이 보이는 한지 바탕에 아래쪽으로 옅은 먹 산수(겹겹의 산), 오른쪽에 큰 먹 대나무, 오른쪽 위 낙관.
 * 둘레는 족자처럼 비단 띠로 감싼다. 그림은 모두 옅게 글 뒤에 깔린다.
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects
// 터미널이 여러 개라 SVG 필터 id 가 겹치지 않게 한다
const uid = useId()
const rough = `hanji-rough-${uid}`
const wash = `hanji-wash-${uid}`
const m1 = `hanji-m1-${uid}`
const m2 = `hanji-m2-${uid}`

/** 한지에 박힌 긴 섬유(위치 %, 길이 px, 각도) */
const rnd = seeded(1984)
const FIBERS = Array.from({ length: 70 }, () => ({ x: rnd() * 100, y: rnd() * 100, w: 14 + rnd() * 40, a: rnd() * 180, o: .1 + rnd() * .16 }))

// 글자: 아래 여백에 먹이 번진다
const spots = useBursts(() => props.fx.type, on, 6, 1600)
// Enter: 낙관을 꾹 찍는다
const stamp = usePulse(() => props.fx.enter, on, 700)
// 응답이 끝나면 붓자국이 마른다
const dry = usePulse(() => props.fx.done, on, 1800)
const brushing = ref(false)
watch(() => props.fx.responding, (v) => { brushing.value = v && props.effects })
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <i v-for="(f, i) in FIBERS" :key="i" class="fiber" :style="{ left: `${f.x}%`, top: `${f.y}%`, width: `${f.w}px`, transform: `rotate(${f.a}deg)`, opacity: f.o }"></i>

    <svg class="mountains" viewBox="0 0 1000 300" preserveAspectRatio="none">
      <defs>
        <filter :id="wash" x="-5%" y="-20%" width="110%" height="140%"><feGaussianBlur stdDeviation="3" /></filter>
        <linearGradient :id="m1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2A2520" stop-opacity=".22" /><stop offset="1" stop-color="#2A2520" stop-opacity="0" /></linearGradient>
        <linearGradient :id="m2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2A2520" stop-opacity=".34" /><stop offset="1" stop-color="#2A2520" stop-opacity=".02" /></linearGradient>
      </defs>
      <g :filter="`url(#${wash})`">
        <path d="M0 170 C 60 150 90 110 140 120 C 190 130 210 80 270 70 C 330 60 350 120 400 130 C 450 140 480 100 540 90 C 600 80 640 40 700 50 C 760 60 790 110 850 100 C 910 90 950 120 1000 110 L 1000 300 L 0 300 Z" :fill="`url(#${m1})`" />
        <path d="M0 230 C 80 210 120 170 190 180 C 250 190 280 150 340 160 C 410 170 440 210 520 200 C 600 190 630 140 700 130 C 770 120 820 170 880 180 C 930 188 970 170 1000 175 L 1000 300 L 0 300 Z" :fill="`url(#${m2})`" />
      </g>
    </svg>

    <svg class="bamboo" viewBox="0 0 220 420" preserveAspectRatio="xMaxYMax meet">
      <g fill="#2A2520">
        <g opacity=".85">
          <rect x="120" y="30" width="10" height="70" rx="4" /><rect x="120" y="104" width="10" height="84" rx="4" />
          <rect x="120" y="192" width="10" height="96" rx="4" /><rect x="120" y="292" width="10" height="128" rx="4" />
        </g>
        <g opacity=".5">
          <rect x="170" y="0" width="7" height="60" rx="3" /><rect x="170" y="64" width="7" height="80" rx="3" />
          <rect x="170" y="148" width="7" height="96" rx="3" /><rect x="170" y="248" width="7" height="172" rx="3" />
        </g>
        <g opacity=".7">
          <path d="M130 102 q 40 -22 80 -12 q -40 3 -80 12z" /><path d="M130 108 q 28 6 54 34 q -34 -18 -54 -34z" />
          <path d="M120 190 q -44 -16 -88 -4 q 44 -6 88 4z" /><path d="M120 196 q -30 12 -52 44 q 24 -30 52 -44z" />
          <path d="M120 290 q -48 -6 -80 16 q 34 -20 80 -16z" /><path d="M130 294 q 36 -4 62 20 q -30 -14 -62 -20z" />
          <path d="M125 32 q -20 -24 -50 -26 q 26 8 50 26z" />
        </g>
        <g opacity=".42">
          <path d="M177 62 q 22 -28 42 -30 q -20 10 -42 30z" /><path d="M170 146 q -38 -16 -70 -6 q 34 0 70 6z" />
          <path d="M177 246 q 26 -6 40 12 q -18 -10 -40 -12z" />
        </g>
      </g>
    </svg>

    <div class="mount"></div>

    <i v-if="stamp.on.value" :key="`splash-${stamp.n.value}`" class="splash"></i>
    <svg :key="`seal-${stamp.n.value}`" class="seal" :class="{ thump: stamp.on.value }" viewBox="0 0 48 48">
      <defs>
        <filter :id="rough" x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="3" />
          <feDisplacementMap in="SourceGraphic" scale="2.2" />
        </filter>
      </defs>
      <g :filter="`url(#${rough})`">
        <rect x="2" y="2" width="44" height="44" rx="4" fill="#A8322A" />
        <rect x="5.5" y="5.5" width="37" height="37" rx="2" fill="none" stroke="#F1E9D8" stroke-width="1.4" />
        <text x="24" y="21" text-anchor="middle" class="seal-t">韓</text>
        <text x="24" y="39" text-anchor="middle" class="seal-t">紙</text>
      </g>
    </svg>

    <div v-for="s in spots" :key="s.id" class="spot" :style="{ left: `calc(var(--pl) + ${4 + s.x * 55}%)`, '--sz': `${8 + s.r * 8}px` }"></div>
    <div v-if="brushing && effects" class="brush"><span class="tip"></span></div>
    <div v-if="dry.on.value" :key="`dry-${dry.n.value}`" class="dry"></div>
  </div>
</template>

<style scoped>
.decor {
  position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  background-color: #F1E9D8;
  background-image:
    radial-gradient(ellipse at 50% 45%, transparent 50%, rgba(130, 96, 52, .2) 100%),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='300'%3E%3Cfilter id='f'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.01 .18' numOctaves='3' seed='7'/%3E%3CfeColorMatrix values='0 0 0 0 .42 0 0 0 0 .33 0 0 0 0 .2 0 0 0 .32 -.08'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23f)'/%3E%3C/svg%3E"),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .3 0 0 0 0 .24 0 0 0 0 .15 0 0 0 .14 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
}
.fiber { position: absolute; height: 1px; background: #8A7458; border-radius: 1px; }
.mountains { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 46%; }
.bamboo { position: absolute; right: 8px; bottom: 8px; height: min(78%, 520px); width: auto; aspect-ratio: 220 / 420; opacity: .3; }
/* 족자: 바깥 비단 띠와 안쪽 가는 선 */
.mount { position: absolute; inset: 0; border: 10px solid #D9C9A3; box-shadow: inset 0 0 0 1px #8C7A58, inset 0 0 0 4px #EFE4CC, inset 0 0 0 5px rgba(140, 122, 88, .6), 0 0 0 1px #8C7A58; }
.seal { position: absolute; top: 18px; right: 8px; width: 46px; height: 46px; opacity: .82; transform: rotate(-3deg); transform-origin: 70% 30%; }
.seal-t { font-family: "Batang", "Noto Serif KR", "Noto Serif CJK KR", serif; font-size: 15px; font-weight: 700; fill: #F1E9D8; }
.seal.thump { animation: thump 700ms cubic-bezier(.3, 1.3, .5, 1); }
@keyframes thump {
  0% { transform: rotate(-14deg) scale(3); opacity: 0; }
  30% { transform: rotate(-3deg) scale(.86); opacity: 1; }
  40% { transform: rotate(-3deg) scale(1.08) translateX(-3px); }
  50% { transform: rotate(-3deg) scale(1) translateX(3px); }
  60% { transform: rotate(-3deg) translateX(-2px); }
  70% { transform: rotate(-3deg) translateX(1px); opacity: 1; }
  100% { transform: rotate(-3deg) scale(1); opacity: .82; }
}
.splash { position: absolute; top: 5px; right: -5px; width: 72px; height: 72px; border-radius: 50%; background: radial-gradient(circle, rgba(168, 50, 42, .35) 0 40%, transparent 70%); animation: splash 700ms ease-out forwards; }
@keyframes splash { 0% { transform: scale(.4); opacity: 0; } 30% { transform: scale(1.6); opacity: 1; } 100% { transform: scale(2.4); opacity: 0; } }
.spot {
  position: absolute; bottom: 12px; width: var(--sz); height: var(--sz); border-radius: 50%;
  background: radial-gradient(circle, rgba(42, 37, 32, .55) 0%, rgba(42, 37, 32, .25) 45%, transparent 70%);
  animation: bleed 1600ms ease-out forwards;
}
@keyframes bleed {
  0% { transform: scale(.2); opacity: .9; }
  35% { transform: scale(1); opacity: .8; }
  100% { transform: scale(1.4); opacity: 0; }
}
.brush, .dry { position: absolute; left: var(--pl); bottom: 14px; height: 6px; border-radius: 4px; }
.brush { width: 0; background: linear-gradient(90deg, rgba(42, 37, 32, .1), rgba(42, 37, 32, .7)); animation: stroke 1800ms ease-in-out infinite; }
.brush .tip { position: absolute; right: -6px; top: -5px; width: 14px; height: 14px; border-radius: 50% 50% 50% 0; background: #2A2520; transform: rotate(-45deg); }
@keyframes stroke {
  0% { width: 0; opacity: 1; }
  70% { width: 45%; opacity: 1; }
  100% { width: 45%; opacity: 0; }
}
.dry { width: 45%; background: rgba(42, 37, 32, .7); animation: dry 1800ms ease-out forwards; }
@keyframes dry {
  0% { background: rgba(42, 37, 32, .7); }
  60% { background: rgba(120, 104, 84, .45); }
  100% { background: rgba(120, 104, 84, 0); }
}
</style>
