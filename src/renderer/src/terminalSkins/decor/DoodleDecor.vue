<script setup lang="ts">
import { ref, watch } from 'vue'
import { useBursts, type DecorProps } from '../fx'

/*
 * 공책 낙서: 화면 전체가 줄 공책(줄은 글 줄 높이에 맞춘다). 왼쪽에 스프링과 빨간 여백선, 여백을 따라 작은 낙서가 이어지고,
 * 글 영역은 연필로 그린 창 테두리로 감싼다. 오른쪽 빈자리에 큰 낙서(로켓·커피·벌레)와 노란 메모지.
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

const scratches = useBursts(() => props.fx.type, on, 6, 1200)

/** 응답이 끝날 때마다 붙는 작은 메모지(많아야 3장) */
const NOTE_COLORS = ['#FFC9D6', '#C9F0C9', '#C9E2FF']
const notes = ref<{ id: number; color: string; tilt: number }[]>([])
let seq = 0
watch(() => props.fx.done, () => {
  if (!props.effects) return
  seq++
  notes.value = [...notes.value.slice(-2), { id: seq, color: NOTE_COLORS[seq % NOTE_COLORS.length], tilt: (Math.random() - .5) * 10 }]
})
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <div class="rings"></div>
    <div class="margin-doodles"></div>
    <div class="margin-line"></div>

    <svg class="sketch-frame" preserveAspectRatio="none" viewBox="0 0 100 100">
      <path d="M1 1.5 L 99 1 L 99.2 99 L 0.8 99.3 Z" vector-effect="non-scaling-stroke" />
      <path d="M0.6 2 L 98.6 1.4 L 99.6 98.4 L 1.3 99 Z" vector-effect="non-scaling-stroke" class="second" />
    </svg>

    <div class="doodles">
      <svg class="rocket" viewBox="0 0 60 64">
        <path d="M30 4 C 41 13 43 33 37 46 L 23 46 C 17 33 19 13 30 4 Z" />
        <circle cx="30" cy="23" r="5" /><circle cx="30" cy="23" r="2.4" />
        <path d="M23 36 L 14 48 L 23 45" /><path d="M37 36 L 46 48 L 37 45" />
        <path d="M25 48 Q 30 60 35 48" /><path d="M28 49 Q 30 55 32 49" />
        <path d="M6 10 l 2 4 l 4 1 l -3 3 l 1 4 l -4 -2 l -4 2 l 1 -4 l -3 -3 l 4 -1 z" />
        <path d="M52 30 l 1.4 2.6 l 2.8 .6 l -2 2 l .6 2.8 l -2.8 -1.4 l -2.6 1.4 l .4 -2.8 l -2 -2 l 2.8 -.6 z" />
      </svg>
      <svg class="cup" viewBox="0 0 56 60">
        <path d="M18 12 q 3 -4 0 -8" /><path d="M26 12 q 3 -4 0 -8" /><path d="M34 12 q 3 -4 0 -8" />
        <ellipse cx="25" cy="18" rx="16" ry="4" />
        <path d="M9 18 L 12 50 Q 25 56 38 50 L 41 18" />
        <path d="M41 24 Q 52 25 50 35 Q 48 42 39 40" />
        <path d="M15 30 h 18 M 15 36 h 14" />
      </svg>
      <svg class="bug" viewBox="0 0 64 52">
        <ellipse cx="36" cy="30" rx="16" ry="12" /><path d="M36 18 L 36 42" />
        <circle cx="16" cy="28" r="7" /><circle cx="14" cy="26" r="1" /><circle cx="19" cy="26" r="1" />
        <path d="M13 31 q 3 3 6 0" />
        <path d="M12 21 q -4 -10 -8 -10" /><path d="M18 21 q 0 -10 4 -12" />
        <path d="M26 40 l -4 8 M 34 42 l -2 8 M 44 41 l 2 8 M 50 36 l 6 6" />
        <path d="M40 24 l 2 2 m 4 -2 l -2 3" />
      </svg>
      <svg class="braces" viewBox="0 0 60 40"><path d="M14 4 q -6 0 -6 6 v 6 q 0 4 -4 4 q 4 0 4 4 v 6 q 0 6 6 6 M 46 4 q 6 0 6 6 v 6 q 0 4 4 4 q -4 0 -4 4 v 6 q 0 6 -6 6" /></svg>
      <svg class="bits" viewBox="0 0 80 30"><text x="2" y="12">0 1 1</text><text x="20" y="27">1 0 1 0</text></svg>
      <svg class="cat" viewBox="0 0 70 40">
        <path d="M8 32 q 0 -14 16 -16 q 4 -8 2 -12 l 6 6 q 6 -2 10 0 l 6 -6 q -2 6 2 12 q 10 4 8 16 q -10 6 -26 4 q -16 2 -24 -4 z" />
        <path d="M28 22 q 2 2 4 0 M 40 22 q 2 2 4 0 M 34 27 q 2 1 4 0" /><path d="M58 30 q 10 -2 8 -12" />
      </svg>
    </div>

    <div class="sticky">
      <b>TODO</b>
      <span><i class="box on"></i>코드 읽기</span>
      <span><i class="box on"></i>커피 마시기</span>
      <span><i class="box"></i>버그 잡기</span>
      <span><i class="box"></i>배포(무서움)</span>
    </div>
    <div v-for="(n, i) in notes" :key="n.id" class="mini" :style="{ background: n.color, top: `${150 + i * 44}px`, transform: `rotate(${n.tilt}deg)` }">
      <span>응답 완료 ✓</span>
    </div>

    <svg v-for="s in scratches" :key="s.id" class="scratch" :style="{ left: `${28 + s.r * 26}px`, top: `${8 + s.y * 84}%` }" viewBox="0 0 12 8">
      <path d="M1 6 L 4 2 L 6 6 L 9 2 L 11 5" />
    </svg>

    <div v-if="effects && fx.responding" class="pencil">
      <svg class="scribble" viewBox="0 0 40 10"><path d="M1 6 q 3 -6 6 0 t 6 0 t 6 0 t 6 0 t 6 0 t 6 0" /></svg>
      <svg class="pencil-img" viewBox="0 0 24 24"><path d="M3 21 L 5 15 L 17 3 L 21 7 L 9 19 Z" /><path d="M15 5 L 19 9 M 5 15 L 9 19" /></svg>
    </div>
  </div>
</template>

<style scoped>
.decor {
  position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  background-color: #FAF8F1;
  background-image: repeating-linear-gradient(180deg, transparent 0, transparent calc(var(--cell-h, 20px) - 1px), rgba(122, 154, 210, .5) calc(var(--cell-h, 20px) - 1px), rgba(122, 154, 210, .5) var(--cell-h, 20px));
  background-position: 0 var(--pt);
}
.rings {
  position: absolute; left: 0; top: 0; bottom: 0; width: 24px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='28'%3E%3Ccircle cx='16' cy='14' r='3.6' fill='%23DCD8CC' stroke='%23A9A59B' stroke-width='1'/%3E%3Cpath d='M0 9 C 9 6, 17 9, 16 14' fill='none' stroke='%235E5E68' stroke-width='2.6' stroke-linecap='round'/%3E%3C/svg%3E");
  background-repeat: repeat-y;
}
/* 여백을 따라 이어지는 작은 낙서(별·소용돌이·하트·화살표·번개) */
.margin-doodles {
  position: absolute; left: 26px; top: 10px; bottom: 0; width: 36px; opacity: .6;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='36' height='220' fill='none' stroke='%233B4A7A' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M18 6 l 3 6 l 6 1 l -4.5 4 l 1 6 l -5.5 -3 l -5.5 3 l 1 -6 l -4.5 -4 l 6 -1 z'/%3E%3Cpath d='M18 56 m -1 0 a 1 1 0 1 1 2 0 a 3 3 0 1 1 -6 0 a 5 5 0 1 1 10 0 a 7 7 0 1 1 -14 0'/%3E%3Cpath d='M18 112 c -6 -8 -14 0 0 10 c 14 -10 6 -18 0 -10 z'/%3E%3Cpath d='M8 150 q 10 -6 20 4 M 22 148 l 6 6 l -8 2'/%3E%3Cpath d='M20 180 l -6 12 h 6 l -4 12 l 10 -16 h -6 l 4 -8 z'/%3E%3C/svg%3E");
  background-repeat: repeat-y;
}
.margin-line { position: absolute; left: 64px; top: 0; bottom: 0; width: 0; border-left: 2px solid rgba(220, 110, 110, .75); }
.sketch-frame {
  position: absolute; top: calc(var(--pt) - 12px); left: calc(var(--pl) - 12px);
  width: calc(100% - var(--pl) - var(--pr) + 24px); height: calc(100% - var(--pt) - var(--pb) + 24px);
  fill: none; stroke: #2B3A7A; stroke-width: 2.2; stroke-linejoin: round; opacity: .55;
}
.sketch-frame .second { stroke-width: 1; opacity: .7; }
.doodles svg { position: absolute; fill: none; stroke: #3B4A7A; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; opacity: .42; }
.rocket { right: 60px; top: 170px; width: 96px; height: 102px; transform: rotate(18deg); }
.cup { right: 190px; top: 46%; width: 96px; height: 104px; }
.bug { right: 36px; bottom: 34px; width: 120px; height: 98px; }
.braces { right: 30%; bottom: 40px; width: 70px; height: 46px; }
.bits { right: 18%; top: 30%; width: 90px; height: 34px; }
.bits text { font: 13px "Segoe Print", "Nanum Pen Script", cursive; fill: #3B4A7A; stroke: none; }
.cat { right: 26%; top: 62%; width: 84px; height: 48px; }
.sticky {
  position: absolute; top: 18px; right: 18px; width: 118px; padding: 8px 10px 10px; display: flex; flex-direction: column; gap: 3px;
  background: #FFF19A; box-shadow: 2px 3px 5px rgba(60, 50, 20, .25); transform: rotate(3deg); opacity: .78;
  font-family: "Nanum Pen Script", "Gaegu", "Segoe Print", cursive; color: #2B2B33; font-size: 14px; line-height: 1.2;
}
.sticky::before { content: ''; position: absolute; left: 36px; top: -9px; width: 56px; height: 16px; background: rgba(220, 220, 210, .7); transform: rotate(-4deg); }
.sticky b { font-size: 18px; text-decoration: underline; }
.sticky span { display: flex; align-items: center; gap: 5px; white-space: nowrap; }
.box { width: 10px; height: 10px; border: 1.4px solid #2B2B33; flex: none; }
.box.on { background: linear-gradient(135deg, transparent 40%, #1E3A8F 40% 60%, transparent 60%); }
.mini {
  position: absolute; right: 36px; width: 110px; height: 38px; display: grid; place-items: center; font-weight: 700;
  box-shadow: 2px 3px 4px rgba(60, 50, 20, .22); opacity: .8;
  font-family: "Nanum Pen Script", "Gaegu", "Segoe Print", cursive; color: #2B2B33; font-size: 16px;
  animation: slap 600ms cubic-bezier(.3, 1.4, .5, 1) both;
}
@keyframes slap { 0% { opacity: 0; translate: 160px 0; } 60% { opacity: 1; translate: -8px 0; } 100% { opacity: .8; translate: 0 0; } }
.scratch { position: absolute; width: 14px; height: 9px; fill: none; stroke: #6B6B78; stroke-width: 1.2; stroke-linecap: round; animation: fade 1200ms ease-out forwards; }
@keyframes fade { 0% { opacity: .9; } 100% { opacity: 0; } }
.pencil { position: absolute; left: 6px; bottom: 6px; width: 60px; height: 26px; }
.scribble { position: absolute; left: 0; bottom: 0; width: 56px; height: 12px; fill: none; stroke: #6B6B78; stroke-width: 1.3; }
.scribble path { stroke-dasharray: 60; animation: scribble 1.2s linear infinite; }
@keyframes scribble { from { stroke-dashoffset: 60; } to { stroke-dashoffset: -60; } }
.pencil-img { position: absolute; left: 20px; bottom: 6px; width: 22px; height: 22px; fill: #F2C94C; stroke: #3B4A7A; stroke-width: 1.3; animation: wiggle 300ms ease-in-out infinite alternate; }
@keyframes wiggle { from { transform: translateX(-10px) rotate(-6deg); } to { transform: translateX(10px) rotate(6deg); } }
</style>
