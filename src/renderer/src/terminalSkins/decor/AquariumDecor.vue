<script setup lang="ts">
import { computed } from 'vue'
import PixelArt from '../PixelArt.vue'
import { CHEST, CHEST_OPEN, FISH_BLUE, FISH_CLOWN, FISH_SMALL, FISH_YELLOW, type Sprite } from '../sprites'
import { seeded } from '../art'
import { usePulse, type DecorProps } from '../fx'

/*
 * 픽셀 수족관: 화면 전체가 깊고 푸른 어항이다. 위에서 빛줄기가 내려오고, 물고기들이 주로 오른쪽·아래 빈자리를 천천히 헤엄치고,
 * 거품이 줄지어 오른다. 바닥은 모래와 해초·산호, 보물 상자. 둘레는 유리 어항 테두리와 금빛 모서리.
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

interface Fish { sprite: Sprite; size: number; y: number; dur: number; delay: number; right: boolean }
/** 물고기(세로 위치 %, 크기 px). right 면 왼쪽에서 오른쪽으로 헤엄친다 */
const FISH: Fish[] = [
  { sprite: FISH_CLOWN, size: 56, y: 58, dur: 34, delay: -6, right: true },
  { sprite: FISH_YELLOW, size: 52, y: 72, dur: 40, delay: -22, right: false },
  { sprite: FISH_BLUE, size: 64, y: 62, dur: 46, delay: -30, right: false },
  { sprite: FISH_SMALL, size: 28, y: 66, dur: 26, delay: -4, right: false },
  { sprite: FISH_SMALL, size: 24, y: 69, dur: 26, delay: -5.2, right: false },
  { sprite: FISH_CLOWN, size: 38, y: 40, dur: 52, delay: -40, right: true }
]
const rnd = seeded(707)
/** 거품 줄(가로 %) 과 그 안의 거품들 */
const STREAMS = [8, 63, 78, 91].map((x) => ({
  x,
  bubbles: Array.from({ length: 6 }, () => ({ size: 4 + rnd() * 8, delay: -rnd() * 6, dur: 4.5 + rnd() * 3, dx: (rnd() - .5) * 14 }))
}))
/** 해초(가로 %, 높이 px, 색) */
const WEEDS = [
  { x: 2, h: 130, c: '#2E8A4E' }, { x: 5, h: 90, c: '#3BA85E' }, { x: 56, h: 80, c: '#2E8A4E' },
  { x: 70, h: 150, c: '#3BA85E' }, { x: 74, h: 110, c: '#2E8A4E' }, { x: 94, h: 170, c: '#2E8A4E' }, { x: 97, h: 120, c: '#3BA85E' }
]

const dart = usePulse(() => props.fx.enter, on, 900)
const open = usePulse(() => props.fx.done, on, 2800)
const bubbling = computed(() => props.effects && props.fx.responding)
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <div class="rays"><i class="ray r1"></i><i class="ray r2"></i><i class="ray r3"></i><i class="ray r4"></i></div>
    <div class="surface"></div>

    <div v-for="(s, i) in STREAMS" :key="`s${i}`" class="stream" :style="{ left: `${s.x}%` }">
      <i v-for="(b, j) in s.bubbles" :key="j" class="bub" :style="{ width: `${b.size}px`, height: `${b.size}px`, animationDelay: `${b.delay}s`, animationDuration: `${b.dur}s`, '--dx': `${b.dx}px` }"></i>
    </div>

    <div
      v-for="(f, i) in FISH"
      :key="`f${i}`"
      class="fish"
      :class="f.right ? 'to-right' : 'to-left'"
      :style="{ top: `${f.y}%`, width: `${f.size}px`, animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s` }"
    ><PixelArt class="fish-img" :sprite="f.sprite" /></div>
    <div v-if="dart.on.value" :key="`d${dart.n.value}`" class="dart"><PixelArt class="fish-img" :sprite="FISH_CLOWN" /></div>

    <div class="sand"></div>
    <i v-for="(w, i) in WEEDS" :key="`w${i}`" class="weed" :style="{ left: `${w.x}%`, height: `${w.h}px`, '--c': w.c, animationDelay: `${i * -.6}s` }"></i>
    <svg class="coral c1" viewBox="0 0 20 16" shape-rendering="crispEdges"><path d="M9 16v-5h-3v-4h-2v-4h2v3h2v-5h2v6h2v-3h2v-3h2v5h-2v3h-3v7z" /></svg>
    <svg class="coral c2" viewBox="0 0 20 16" shape-rendering="crispEdges"><path d="M8 16v-4h-4v-3h-2v-3h2v2h2v-4h2v5h2v-7h2v4h2v-2h2v4h-2v3h-3v5z" /></svg>
    <svg class="coral c3" viewBox="0 0 20 16" shape-rendering="crispEdges"><path d="M9 16v-6h-4v-4h2v2h2v-6h2v4h2v-3h2v5h-4v8z" /></svg>

    <div class="chest-wrap" :class="{ bubbling }">
      <PixelArt :key="open.on.value ? 'open' : 'shut'" class="chest" :class="{ opened: open.on.value }" :sprite="open.on.value ? CHEST_OPEN : CHEST" />
      <template v-if="bubbling">
        <i class="cb b1"></i><i class="cb b2"></i><i class="cb b3"></i>
      </template>
      <template v-if="open.on.value">
        <i v-for="i in 5" :key="`sp${open.n.value}-${i}`" class="sparkle" :class="`k${i}`"></i>
      </template>
    </div>

    <div class="scrim"></div>
    <div class="tank">
      <i class="bracket tl"></i><i class="bracket tr"></i><i class="bracket bl"></i><i class="bracket br"></i>
    </div>
  </div>
</template>

<style scoped>
.decor { position: absolute; inset: 0; pointer-events: none; overflow: hidden; background: linear-gradient(180deg, #1F6A94 0%, #15507A 22%, #0F3B60 55%, #0B2C4A 100%); }
.rays { position: absolute; inset: 0; mix-blend-mode: screen; }
.ray { position: absolute; top: -10%; width: 90px; height: 130%; background: linear-gradient(180deg, rgba(190, 240, 255, .3), rgba(190, 240, 255, 0) 80%); transform-origin: 50% 0; animation: ray 9s ease-in-out infinite alternate; }
.ray.r1 { left: 14%; transform: rotate(16deg); }
.ray.r2 { left: 38%; width: 60px; transform: rotate(14deg); animation-delay: -3s; }
.ray.r3 { left: 60%; width: 120px; transform: rotate(18deg); animation-delay: -5s; }
.ray.r4 { left: 82%; width: 70px; transform: rotate(15deg); animation-delay: -7s; }
@keyframes ray { 50% { opacity: .45; } }
/* 수면: 픽셀 물결 */
.surface {
  position: absolute; left: 0; right: 0; top: 0; height: 22px;
  background:
    repeating-linear-gradient(90deg, rgba(220, 250, 255, .55) 0 12px, transparent 12px 20px, rgba(220, 250, 255, .3) 20px 36px, transparent 36px 48px) 0 4px / 48px 4px repeat-x,
    linear-gradient(180deg, rgba(140, 220, 245, .55), rgba(140, 220, 245, 0));
  animation: wave 3s steps(6) infinite;
}
@keyframes wave { to { background-position: 48px 4px, 0 0; } }
.stream { position: absolute; bottom: 40px; top: 20px; width: 20px; }
.bub {
  position: absolute; bottom: 0; left: 4px; border: 2px solid rgba(200, 245, 255, .7); border-radius: 50%;
  background: radial-gradient(circle at 30% 30%, rgba(255, 255, 255, .8) 0 18%, transparent 24%);
  animation: up linear infinite;
}
@keyframes up { 0% { transform: translate(0, 0); opacity: 0; } 10% { opacity: 1; } 50% { transform: translate(var(--dx), -45vh); } 100% { transform: translate(0, -90vh); opacity: .2; } }
.fish { position: absolute; left: 0; animation: linear infinite; }
.fish-img { width: 100%; height: auto; }
.fish.to-right { animation-name: swim-right; }
.fish.to-left { animation-name: swim-left; }
@keyframes swim-right { 0% { transform: translate(-80px, 0); } 25% { transform: translate(25vw, -10px); } 50% { transform: translate(50vw, 6px); } 75% { transform: translate(75vw, -6px); } 100% { transform: translate(calc(100vw + 40px), 0); } }
@keyframes swim-left { 0% { transform: translate(calc(100vw + 40px), 0); } 25% { transform: translate(75vw, 8px); } 50% { transform: translate(50vw, -6px); } 75% { transform: translate(25vw, 6px); } 100% { transform: translate(-90px, 0); } }
.dart { position: absolute; left: 0; top: 40%; width: 70px; animation: dart 900ms cubic-bezier(.6, 0, .4, 1) forwards; filter: drop-shadow(0 0 6px rgba(255, 220, 160, .7)); }
@keyframes dart { 0% { transform: translate(-90px, 30px); } 100% { transform: translate(calc(100vw + 60px), -40px); } }
.sand {
  position: absolute; left: 0; right: 0; bottom: 0; height: 44px;
  background-color: #C8A86A;
  background-image:
    linear-gradient(180deg, #E0C488 0 4px, transparent 4px),
    radial-gradient(circle at 30% 50%, #A88A52 0 2px, transparent 2.5px), radial-gradient(circle at 70% 30%, #E8D09A 0 2px, transparent 2.5px),
    radial-gradient(ellipse at 50% 60%, #8A8A9A 0 5px, transparent 5.5px);
  background-size: 100% 100%, 26px 14px, 34px 18px, 170px 44px;
  image-rendering: pixelated;
}
.weed {
  position: absolute; bottom: 30px; width: 10px; transform-origin: 50% 100%; animation: weed 3.6s ease-in-out infinite alternate;
  background: repeating-linear-gradient(180deg, var(--c) 0 12px, transparent 12px 14px);
  clip-path: polygon(30% 0, 70% 0, 100% 100%, 0 100%);
}
@keyframes weed { from { transform: skewX(-8deg); } to { transform: skewX(8deg); } }
.coral { position: absolute; bottom: 28px; }
.coral.c1 { right: 20%; width: 90px; height: 72px; fill: #E8707A; }
.coral.c2 { right: 2%; width: 80px; height: 64px; fill: #B070D8; }
.coral.c3 { left: 9%; width: 60px; height: 48px; fill: #F0907A; }
.chest-wrap { position: absolute; right: 31%; bottom: 12px; width: 96px; height: 62px; }
.chest { width: 96px; height: 62px; }
.chest.opened { filter: drop-shadow(0 0 10px rgba(255, 220, 120, .9)); animation: pop-open 500ms steps(3); }
@keyframes pop-open { 0% { transform: scale(1); } 50% { transform: scale(1.15, .9); } 100% { transform: scale(1); } }
.chest-wrap.bubbling .chest { animation: jiggle 300ms steps(2) infinite; }
@keyframes jiggle { 50% { transform: translateY(-2px); } }
.cb { position: absolute; left: 30px; bottom: 40px; width: 8px; height: 8px; border: 2px solid rgba(220, 250, 255, .85); border-radius: 50%; animation: cb 1.2s ease-in infinite; }
.cb.b2 { left: 40px; animation-delay: .4s; width: 6px; height: 6px; }
.cb.b3 { left: 24px; animation-delay: .8s; width: 10px; height: 10px; }
@keyframes cb { 0% { transform: translateY(0); opacity: 0; } 20% { opacity: 1; } 100% { transform: translateY(-70px); opacity: 0; } }
.sparkle { position: absolute; width: 12px; height: 12px; background: #FFE594; clip-path: polygon(50% 0, 60% 40%, 100% 50%, 60% 60%, 50% 100%, 40% 60%, 0 50%, 40% 40%); animation: sparkle 1.2s ease-out infinite; }
.sparkle.k1 { left: 8px; top: -14px; }
.sparkle.k2 { left: 32px; top: -30px; animation-delay: .2s; width: 16px; height: 16px; }
.sparkle.k3 { left: 56px; top: -12px; animation-delay: .4s; }
.sparkle.k4 { left: 20px; top: -40px; animation-delay: .6s; width: 9px; height: 9px; }
.sparkle.k5 { left: 48px; top: -44px; animation-delay: .8s; width: 10px; height: 10px; }
@keyframes sparkle { 0% { transform: scale(0) rotate(0); opacity: 1; } 50% { transform: scale(1.3) rotate(45deg); opacity: 1; } 100% { transform: scale(0) rotate(90deg); opacity: 0; } }
/* 글 영역은 조금 어둡게(유리 안쪽 패널) */
.scrim {
  position: absolute; top: calc(var(--pt) - 8px); right: calc(var(--pr) - 8px); bottom: calc(var(--pb) - 8px); left: calc(var(--pl) - 8px);
  background: rgba(8, 28, 48, .42); box-shadow: 0 0 0 2px rgba(150, 215, 240, .35), inset 0 0 0 1px rgba(8, 28, 48, .5);
}
.tank { position: absolute; inset: 0; border: 8px solid rgba(150, 215, 240, .55); box-shadow: inset 0 0 0 2px rgba(230, 250, 255, .6), inset 0 0 0 10px rgba(20, 70, 110, .35), 0 0 0 2px #0A2238; }
.bracket { position: absolute; width: 22px; height: 22px; border: 6px solid #D8A84A; box-shadow: 0 0 0 2px #5A3A10; }
.bracket.tl { left: -6px; top: -6px; border-right: 0; border-bottom: 0; }
.bracket.tr { right: -6px; top: -6px; border-left: 0; border-bottom: 0; }
.bracket.bl { left: -6px; bottom: -6px; border-right: 0; border-top: 0; }
.bracket.br { right: -6px; bottom: -6px; border-left: 0; border-top: 0; }
</style>
