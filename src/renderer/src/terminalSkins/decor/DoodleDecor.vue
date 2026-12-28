<script setup lang="ts">
import { ref, watch } from 'vue'
import { useBursts, usePulse, type DecorProps } from '../fx'

/** 공책 낙서: 줄 공책(줄은 글 줄에 맞춘다), 스프링과 빨간 여백 선, 연필 낙서와 노란 메모지 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

const scratches = useBursts(() => props.fx.type, on, 6, 1200)
const check = usePulse(() => props.fx.enter, on, 2600)
/** 체크 표시를 그릴 줄(Enter 를 누른 순간의 커서 줄) */
const checkTop = ref(0)
watch(() => props.fx.enter, () => { checkTop.value = props.fx.cursorTop })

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
    <div class="margin-line"></div>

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
    </div>

    <div class="sticky">
      <b>TODO</b>
      <span><i class="box on"></i>코드 읽기</span>
      <span><i class="box"></i>버그 잡기</span>
      <span><i class="box"></i>커피</span>
    </div>
    <div v-for="(n, i) in notes" :key="n.id" class="mini" :style="{ background: n.color, top: `${96 + i * 30}px`, transform: `rotate(${n.tilt}deg)` }">
      <span>완료 ✓</span>
    </div>

    <svg v-for="s in scratches" :key="s.id" class="scratch" :style="{ left: `${18 + s.r * 14}px`, top: `${8 + s.y * 84}%` }" viewBox="0 0 12 8">
      <path d="M1 6 L 4 2 L 6 6 L 9 2 L 11 5" />
    </svg>

    <svg v-if="check.on.value" :key="`chk-${check.n.value}`" class="check" :style="{ top: `calc(var(--pt) + ${checkTop}px)` }" viewBox="0 0 20 16">
      <path d="M2 9 L 7 14 L 18 2" />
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
  background-image: repeating-linear-gradient(180deg, transparent 0, transparent calc(var(--cell-h, 20px) - 1px), rgba(122, 154, 210, .45) calc(var(--cell-h, 20px) - 1px), rgba(122, 154, 210, .45) var(--cell-h, 20px));
  background-position: 0 var(--pt);
}
.rings {
  position: absolute; left: 0; top: 0; bottom: 0; width: 20px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='26'%3E%3Ccircle cx='13' cy='13' r='3.2' fill='%23DCD8CC' stroke='%23A9A59B' stroke-width='1'/%3E%3Cpath d='M0 9 C 8 7, 14 9, 13 13' fill='none' stroke='%235E5E68' stroke-width='2.2' stroke-linecap='round'/%3E%3C/svg%3E");
  background-repeat: repeat-y;
}
.margin-line { position: absolute; left: 42px; top: 0; bottom: 0; width: 0; border-left: 1.5px solid rgba(220, 110, 110, .7); }
.doodles svg { position: absolute; fill: none; stroke: #3B4A7A; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; opacity: .42; }
.rocket { right: 110px; top: 6px; width: 50px; height: 54px; transform: rotate(18deg); }
.cup { right: 22px; top: 46%; width: 50px; height: 54px; }
.bug { right: 20px; bottom: 10px; width: 60px; height: 48px; }
.sticky {
  position: absolute; top: 10px; right: 14px; width: 88px; padding: 7px 8px 8px; display: flex; flex-direction: column; gap: 2px;
  background: #FFF19A; box-shadow: 1px 2px 3px rgba(60, 50, 20, .22); transform: rotate(3deg); opacity: .92;
  font-family: "Nanum Pen Script", "Gaegu", "Segoe Print", cursive; color: #2B2B33; font-size: 13px; line-height: 1.15;
}
.sticky b { font-size: 15px; text-decoration: underline; }
.sticky span { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
.box { width: 8px; height: 8px; border: 1.2px solid #2B2B33; flex: none; }
.box.on { background: linear-gradient(135deg, transparent 40%, #1E3A8F 40% 60%, transparent 60%); }
.mini {
  position: absolute; right: 20px; width: 64px; height: 24px; display: grid; place-items: center;
  box-shadow: 1px 2px 3px rgba(60, 50, 20, .2); opacity: .9;
  font-family: "Nanum Pen Script", "Gaegu", "Segoe Print", cursive; color: #2B2B33; font-size: 13px;
  animation: slap 500ms cubic-bezier(.3, 1.6, .5, 1) both;
}
@keyframes slap { from { opacity: 0; translate: 0 -10px; scale: 1.2; } to { opacity: .9; translate: 0 0; scale: 1; } }
.scratch { position: absolute; width: 12px; height: 8px; fill: none; stroke: #6B6B78; stroke-width: 1.1; stroke-linecap: round; animation: fade 1200ms ease-out forwards; }
@keyframes fade { 0% { opacity: .9; } 100% { opacity: 0; } }
.check { position: absolute; left: 24px; width: 18px; height: 15px; fill: none; stroke: #1E3A8F; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; animation: fade 2600ms ease-in forwards; }
.check path { stroke-dasharray: 26; stroke-dashoffset: 26; animation: draw 450ms ease-out forwards; }
@keyframes draw { to { stroke-dashoffset: 0; } }
.pencil { position: absolute; left: 4px; bottom: 6px; width: 44px; height: 22px; }
.scribble { position: absolute; left: 0; bottom: 0; width: 40px; height: 10px; fill: none; stroke: #6B6B78; stroke-width: 1.2; }
.scribble path { stroke-dasharray: 60; animation: scribble 1.2s linear infinite; }
@keyframes scribble { from { stroke-dashoffset: 60; } to { stroke-dashoffset: -60; } }
.pencil-img { position: absolute; left: 14px; bottom: 4px; width: 18px; height: 18px; fill: #F2C94C; stroke: #3B4A7A; stroke-width: 1.3; animation: wiggle 300ms ease-in-out infinite alternate; }
@keyframes wiggle { from { transform: translateX(-8px) rotate(-6deg); } to { transform: translateX(8px) rotate(6deg); } }
</style>
