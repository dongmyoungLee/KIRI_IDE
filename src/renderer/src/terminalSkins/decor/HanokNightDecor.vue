<script setup lang="ts">
import { computed, useId } from 'vue'
import { seeded } from '../art'
import { usePulse, type DecorProps } from '../fx'

/*
 * 한옥 창호지 밤: 화면 전체가 등불이 뒤에서 비치는 창호지 문이다. 종이 위에 달 그림자와 매화 가지 그림자가 옅게 드리우고,
 * 둘레는 나무 문틀과 창살 띠가 감싼다. 그림자는 모두 낮은 대비로 글 뒤에 깔린다.
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects
const uid = useId()
const soft = `hanok-soft-${uid}`

const rnd = seeded(1592)
/** 창호지 섬유 */
const FIBERS = Array.from({ length: 60 }, () => ({ x: rnd() * 100, y: rnd() * 100, w: 10 + rnd() * 34, a: rnd() * 180, o: .08 + rnd() * .14 }))
/** 매화 가지의 꽃 자리(가지 그림 좌표) */
const BLOSSOMS = [
  { x: 250, y: 92, r: 9 }, { x: 205, y: 140, r: 8 }, { x: 168, y: 178, r: 10 }, { x: 128, y: 214, r: 7 }, { x: 92, y: 236, r: 9 },
  { x: 300, y: 60, r: 7 }, { x: 228, y: 196, r: 8 }, { x: 186, y: 250, r: 7 }, { x: 150, y: 120, r: 6 }, { x: 60, y: 262, r: 6 }
]
/** 완료 때 흩날리는 꽃잎 */
const PETALS = Array.from({ length: 12 }, (_, i) => ({ x: 40 + rnd() * 55, delay: i * 90, drift: -(80 + rnd() * 220), rot: rnd() * 360, dur: 2200 + rnd() * 1200 }))

const glow = usePulse(() => props.fx.enter, on, 900)
const petals = usePulse(() => props.fx.done, on, 3600)
const swaying = computed(() => props.effects && props.fx.responding)
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <div class="lantern" :class="{ pulse: glow.on.value }"></div>
    <div class="lantern second"></div>
    <i v-for="(f, i) in FIBERS" :key="i" class="fiber" :style="{ left: `${f.x}%`, top: `${f.y}%`, width: `${f.w}px`, transform: `rotate(${f.a}deg)`, opacity: f.o }"></i>
    <div class="grid"></div>

    <div class="moon"></div>
    <svg class="branch" :class="{ sway: swaying }" viewBox="0 0 340 300" preserveAspectRatio="xMaxYMin meet">
      <defs><filter :id="soft"><feGaussianBlur stdDeviation="1.1" /></filter></defs>
      <g :filter="`url(#${soft})`" fill="#4A3A30">
        <path d="M340 30 C 300 50 270 80 240 104 C 200 136 170 170 130 206 C 100 232 70 250 30 270 L 34 276 C 76 258 108 240 138 214 C 178 180 208 146 246 114 C 276 90 306 64 340 46 Z" />
        <path d="M246 112 C 250 140 240 170 226 198 L 232 200 C 246 172 256 142 252 112 Z" />
        <path d="M168 178 C 160 150 150 132 146 118 L 152 116 C 156 130 166 150 174 176 Z" />
        <path d="M130 208 C 150 226 170 240 188 252 L 184 256 C 166 244 146 230 126 212 Z" />
        <path d="M300 56 C 310 40 316 26 318 12 L 324 14 C 322 28 316 44 306 60 Z" />
      </g>
      <g :filter="`url(#${soft})`" fill="#8A6266">
        <g v-for="(b, i) in BLOSSOMS" :key="i" :transform="`translate(${b.x} ${b.y}) rotate(${i * 23})`">
          <circle v-for="k in 5" :key="k" :cx="Math.cos((k * 72 * Math.PI) / 180) * b.r * .62" :cy="Math.sin((k * 72 * Math.PI) / 180) * b.r * 1.05" :r="b.r * .85" />
          <circle r="3" fill="#4A3A30" />
        </g>
      </g>
    </svg>

    <div class="door">
      <i class="band top"></i><i class="band bottom"></i><i class="band left"></i><i class="band right"></i>
      <i class="knot tl"></i><i class="knot tr"></i><i class="knot bl"></i><i class="knot br"></i>
    </div>

    <template v-if="petals.on.value">
      <i
        v-for="(p, i) in PETALS"
        :key="`p${petals.n.value}-${i}`"
        class="fall"
        :style="{ left: `${p.x}%`, animationDelay: `${p.delay}ms`, animationDuration: `${p.dur}ms`, '--drift': `${p.drift}px`, '--rot': `${p.rot}deg` }"
      ></i>
    </template>
  </div>
</template>

<style scoped>
.decor {
  position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  background-color: #F2EADA;
  background-image:
    radial-gradient(ellipse at 50% 50%, transparent 55%, rgba(110, 80, 40, .22) 100%),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.7' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .35 0 0 0 0 .27 0 0 0 0 .16 0 0 0 .12 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
}
/* 문 뒤 등불: 따뜻한 빛이 종이에 번지고 조금씩 흔들린다 */
.lantern { position: absolute; left: 12%; bottom: -18%; width: 70%; height: 80%; border-radius: 50%; background: radial-gradient(ellipse, rgba(255, 190, 100, .32) 0%, rgba(255, 170, 80, .12) 45%, transparent 70%); animation: flicker 3.2s ease-in-out infinite alternate; }
.lantern.second { left: auto; right: -10%; bottom: 10%; width: 45%; height: 60%; opacity: .6; animation-duration: 4.4s; }
@keyframes flicker { 0% { opacity: .85; } 30% { opacity: 1; } 55% { opacity: .9; } 80% { opacity: 1; } 100% { opacity: .88; } }
.lantern.pulse { animation: lantern-pulse 900ms ease-out; }
@keyframes lantern-pulse { 0% { opacity: 1; filter: brightness(1); } 30% { opacity: 1; filter: brightness(1.9); transform: scale(1.12); } 100% { opacity: .9; filter: brightness(1); transform: scale(1); } }
.fiber { position: absolute; height: 1px; background: #8A7254; border-radius: 1px; }
/* 문살 그림자: 큰 칸으로 아주 옅게 */
.grid {
  position: absolute; inset: 0;
  background-image: linear-gradient(90deg, rgba(90, 60, 34, .07) 0 3px, transparent 3px), linear-gradient(180deg, rgba(90, 60, 34, .07) 0 3px, transparent 3px);
  background-size: 33.4% 100%, 100% 50%; background-position: -2px 0, 0 -2px;
}
.moon { position: absolute; right: 18%; top: 10%; width: 150px; height: 150px; border-radius: 50%; background: radial-gradient(circle at 42% 40%, rgba(255, 252, 240, .9), rgba(236, 226, 204, .6) 60%, rgba(220, 208, 182, .25) 75%, transparent 76%); box-shadow: 0 0 60px 20px rgba(255, 248, 230, .45); filter: blur(.6px); }
.branch { position: absolute; right: 0; top: 4%; width: min(52%, 520px); height: auto; aspect-ratio: 340 / 300; opacity: .26; transform-origin: 100% 10%; }
.branch.sway { animation: sway 2.6s ease-in-out infinite alternate; }
@keyframes sway { from { transform: rotate(-1.5deg); } to { transform: rotate(2.5deg) translateY(4px); } }
/* 나무 문틀과 창살 띠 */
.door { position: absolute; inset: 0; border: 9px solid #5A3A22; box-shadow: inset 0 0 0 2px #3A2414, inset 0 0 18px rgba(60, 36, 16, .35); }
.band { position: absolute; background-color: rgba(242, 234, 218, .55); }
.band.top, .band.bottom {
  left: 0; right: 0; height: 18px;
  background-image:
    linear-gradient(180deg, #6E4A2C 0 3px, transparent 3px 15px, #6E4A2C 15px 18px),
    repeating-linear-gradient(90deg, transparent 0 34px, #6E4A2C 34px 37px, transparent 37px 42px, #6E4A2C 42px 45px, transparent 45px 50px, #6E4A2C 50px 53px, transparent 53px 140px);
}
.band.top { top: 0; }
.band.bottom { bottom: 0; }
.band.left, .band.right {
  top: 18px; bottom: 18px; width: 18px;
  background-image:
    linear-gradient(90deg, #6E4A2C 0 3px, transparent 3px 15px, #6E4A2C 15px 18px),
    repeating-linear-gradient(180deg, transparent 0 34px, #6E4A2C 34px 37px, transparent 37px 42px, #6E4A2C 42px 45px, transparent 45px 50px, #6E4A2C 50px 53px, transparent 53px 140px);
}
.band.left { left: 0; }
.band.right { right: 0; }
.knot { position: absolute; width: 26px; height: 26px; border: 3px solid #6E4A2C; background: repeating-linear-gradient(90deg, transparent 0 5px, #6E4A2C 5px 8px), rgba(242, 234, 218, .6); }
.knot.tl { left: -4px; top: -4px; }
.knot.tr { right: -4px; top: -4px; }
.knot.bl { left: -4px; bottom: -4px; }
.knot.br { right: -4px; bottom: -4px; }
.fall {
  position: absolute; top: -12px; width: 10px; height: 8px; border-radius: 70% 0 70% 0; background: #F2B8C6; box-shadow: inset -2px -1px 0 #E890A8;
  animation: fall linear forwards;
}
@keyframes fall {
  0% { transform: translate(0, 0) rotate(0); opacity: 0; }
  10% { opacity: 1; }
  100% { transform: translate(var(--drift), 110vh) rotate(calc(var(--rot) + 540deg)); opacity: .6; }
}
</style>
