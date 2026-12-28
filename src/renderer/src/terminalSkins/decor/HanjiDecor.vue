<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import { useBursts, usePulse, type DecorProps } from '../fx'

/** 한지 먹: 한지 결 바탕, 오른쪽 위 낙관, 오른쪽 아래 먹 대나무. 모두 글 뒤(투명한 바탕 아래)에 옅게 그린다 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects
// 터미널이 여러 개라 SVG 필터 id 가 겹치지 않게 한다
const rough = `hanji-rough-${useId()}`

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

    <svg class="bamboo" viewBox="0 0 160 240" preserveAspectRatio="xMaxYMax meet">
      <g fill="#2A2520">
        <g opacity=".9">
          <rect x="96" y="40" width="7" height="44" rx="3" /><rect x="96" y="87" width="7" height="50" rx="3" />
          <rect x="96" y="140" width="7" height="52" rx="3" /><rect x="96" y="195" width="7" height="45" rx="3" />
        </g>
        <g opacity=".55">
          <rect x="128" y="10" width="5" height="40" rx="2" /><rect x="128" y="53" width="5" height="46" rx="2" />
          <rect x="128" y="102" width="5" height="52" rx="2" /><rect x="128" y="157" width="5" height="83" rx="2" />
        </g>
        <g opacity=".75">
          <path d="M103 86 q 26 -14 52 -8 q -26 2 -52 8z" />
          <path d="M103 90 q 18 4 36 22 q -22 -12 -36 -22z" />
          <path d="M96 138 q -28 -10 -56 -2 q 28 -4 56 2z" />
          <path d="M96 142 q -20 8 -34 28 q 16 -20 34 -28z" />
          <path d="M96 194 q -30 -4 -50 10 q 22 -12 50 -10z" />
        </g>
        <g opacity=".45">
          <path d="M133 52 q 14 -18 26 -20 q -12 6 -26 20z" />
          <path d="M128 100 q -24 -10 -44 -4 q 22 0 44 4z" />
          <path d="M133 156 q 16 -4 26 8 q -12 -6 -26 -8z" />
        </g>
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
    radial-gradient(ellipse at 50% 45%, transparent 55%, rgba(130, 96, 52, .14) 100%),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='260' height='260'%3E%3Cfilter id='f'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.012 .22' numOctaves='3' seed='7'/%3E%3CfeColorMatrix values='0 0 0 0 .45 0 0 0 0 .36 0 0 0 0 .22 0 0 0 .16 -.03'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23f)'/%3E%3C/svg%3E"),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .3 0 0 0 0 .24 0 0 0 0 .15 0 0 0 .1 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
}
.seal { position: absolute; top: 6px; right: 8px; width: 40px; height: 40px; opacity: .78; transform: rotate(-3deg); }
.seal-t { font-family: "Batang", "Noto Serif KR", "Noto Serif CJK KR", serif; font-size: 15px; font-weight: 700; fill: #F1E9D8; }
.seal.thump { animation: thump 600ms cubic-bezier(.3, 1.6, .5, 1); }
@keyframes thump {
  0% { transform: rotate(-3deg) scale(1.5); opacity: 0; }
  40% { transform: rotate(-3deg) scale(.92); opacity: 1; }
  100% { transform: rotate(-3deg) scale(1); opacity: .78; }
}
.bamboo { position: absolute; right: 0; bottom: 0; height: min(46%, 260px); width: auto; aspect-ratio: 160 / 240; opacity: .26; }
.spot {
  position: absolute; bottom: 2px; width: var(--sz); height: var(--sz); border-radius: 50%;
  background: radial-gradient(circle, rgba(42, 37, 32, .55) 0%, rgba(42, 37, 32, .25) 45%, transparent 70%);
  animation: bleed 1600ms ease-out forwards;
}
@keyframes bleed {
  0% { transform: scale(.2); opacity: .9; }
  35% { transform: scale(1); opacity: .8; }
  100% { transform: scale(1.4); opacity: 0; }
}
.brush, .dry { position: absolute; left: var(--pl); bottom: 4px; height: 4px; border-radius: 3px; }
.brush { width: 0; background: linear-gradient(90deg, rgba(42, 37, 32, .1), rgba(42, 37, 32, .7)); animation: stroke 1800ms ease-in-out infinite; }
.brush .tip { position: absolute; right: -4px; top: -3px; width: 10px; height: 10px; border-radius: 50% 50% 50% 0; background: #2A2520; transform: rotate(-45deg); }
@keyframes stroke {
  0% { width: 0; opacity: 1; }
  70% { width: 32%; opacity: 1; }
  100% { width: 32%; opacity: 0; }
}
.dry { width: 32%; background: rgba(42, 37, 32, .7); animation: dry 1800ms ease-out forwards; }
@keyframes dry {
  0% { background: rgba(42, 37, 32, .7); }
  60% { background: rgba(120, 104, 84, .45); }
  100% { background: rgba(120, 104, 84, 0); }
}
</style>
