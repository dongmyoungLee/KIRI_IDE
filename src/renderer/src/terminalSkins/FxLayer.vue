<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { TerminalSkinId } from '@shared/settings'
import PixelArt from './PixelArt.vue'
import { HEART, PICKAXE } from './sprites'
import { fxStyleOf, type ParticleShape } from './fxStyle'
import type { SkinFx } from './fx'

/*
 * 글 위에 잠깐 뜨는 반응 효과(장식 층과 달리 글보다 위에 그린다). 마우스를 받지 않는다.
 *   글자: 커서에서 작은 조각이 튄다(0.5초 남짓, 한 번에 많아야 14개)
 *   Enter: 커서에서 크게 터지고 테두리가 번쩍인다(공책은 커서 줄에 체크 표시)
 *   응답 중: 아래 여백에 "Claude … 중" 표시가 계속 움직인다
 *   응답 끝: "응답 완료" 알림(스킨 장식이 따로 알리는 스킨은 빼고)
 */
const props = defineProps<{ skin: TerminalSkinId; fx: SkinFx }>()
const style = computed(() => fxStyleOf(props.skin))

interface Particle { id: number; x: number; y: number; dx: number; dy: number; rot: number; shape: ParticleShape; color: string; size: number; life: number }
const particles = ref<Particle[]>([])
const MAX = 14
let seq = 0
const timers = new Set<ReturnType<typeof setTimeout>>()

function later(fn: () => void, ms: number): void {
  const t = setTimeout(() => {
    timers.delete(t)
    fn()
  }, ms)
  timers.add(t)
}

function pick<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)]
}

/** 커서에서 n 개를 튀긴다. dist: 날아가는 거리(px), size: 크기 배율 */
function spawn(n: number, shapes: ParticleShape[], dist: number, size: number, life: number): void {
  const s = style.value
  if (!s || shapes.length === 0) return
  const born: Particle[] = []
  for (let i = 0; i < n; i++) {
    const angle = Math.random() * Math.PI * 2
    const d = dist * (.55 + Math.random() * .45)
    born.push({
      id: ++seq, x: props.fx.cursorX, y: props.fx.cursorY,
      dx: Math.cos(angle) * d, dy: Math.sin(angle) * d - dist * .35,
      rot: (Math.random() - .5) * 220, shape: pick(shapes), color: pick(s.colors), size: size * (.8 + Math.random() * .4), life
    })
  }
  particles.value = [...particles.value, ...born].slice(-MAX - (n > 4 ? n : 0))
  const ids = new Set(born.map((p) => p.id))
  later(() => { particles.value = particles.value.filter((p) => !ids.has(p.id)) }, life + 30)
}

watch(() => props.fx.type, () => {
  const s = style.value
  if (s) spawn(4, s.typing, 34, 1.35, 560)
})

/** Enter: 테두리 빛, 커서의 고리(공책은 체크 표시) */
const flash = ref(0)
const ring = ref<{ n: number; x: number; y: number } | null>(null)
watch(() => props.fx.enter, () => {
  const s = style.value
  if (!s) return
  spawn(12, s.burst, 70, 1.6, 750)
  // 레트로 창은 테두리 빛·고리 대신 제목 표시줄이 번쩍인다(장식 쪽)
  if (props.skin === 'retroOs') return
  flash.value++
  const r = { n: flash.value, x: props.fx.cursorX, y: props.fx.cursorY }
  ring.value = r
  later(() => { if (ring.value === r) ring.value = null }, props.skin === 'doodle' ? 1600 : 700)
})

/** 응답 중 표시. 출력이 잠깐 멈출 때마다 깜빡이지 않게 조금 늦게 내린다 */
const working = ref(false)
let workTimer: ReturnType<typeof setTimeout> | undefined
watch(() => props.fx.responding, (v) => {
  if (workTimer !== undefined) clearTimeout(workTimer)
  workTimer = undefined
  if (v) working.value = true
  else workTimer = setTimeout(() => { working.value = false }, 700)
}, { immediate: true })

const toast = ref(0)
const toastOn = ref(false)
watch(() => props.fx.done, () => {
  if (!style.value?.done) return
  toast.value++
  toastOn.value = true
  const n = toast.value
  later(() => { if (toast.value === n) toastOn.value = false }, 2800)
})

/** 레트로 창: 응답이 끝나면 작업 표시줄 시계 위에 알림 풍선이 떴다가 사라진다 */
const balloon = ref(0)
const balloonOn = ref(false)
watch(() => props.fx.done, () => {
  if (props.skin !== 'retroOs') return
  balloon.value++
  balloonOn.value = true
  const n = balloon.value
  later(() => { if (balloon.value === n) balloonOn.value = false }, 4200)
})

/** 레트로 창의 모래시계 아이콘(작업 중 표시에 쓴다) */
const HOURGLASS = 'M3 1h10v2h-1v3l-3 2 3 2v3h1v2h-10v-2h1v-3l3-2-3-2v-3h-1z'

onBeforeUnmount(() => {
  for (const t of timers) clearTimeout(t)
  timers.clear()
  if (workTimer !== undefined) clearTimeout(workTimer)
})
</script>

<template>
  <div v-if="style" class="fx" :class="`fx-${skin}`" aria-hidden="true">
    <div v-if="flash > 0" :key="`g${flash}`" class="glow" :style="{ '--glow': style.glow }"></div>

    <template v-if="ring">
      <svg v-if="skin === 'doodle'" :key="`c${ring.n}`" class="check" :style="{ left: `${ring.x + 4}px`, top: `${ring.y - 16}px` }" viewBox="0 0 30 26">
        <path d="M3 14 L 11 22 L 27 3" />
      </svg>
      <i v-else :key="`r${ring.n}`" class="ring" :style="{ left: `${ring.x}px`, top: `${ring.y}px`, '--glow': style.glow }"></i>
    </template>

    <i
      v-for="p in particles"
      :key="p.id"
      class="p"
      :class="p.shape"
      :style="{ left: `${p.x}px`, top: `${p.y}px`, '--dx': `${p.dx}px`, '--dy': `${p.dy}px`, '--rot': `${p.rot}deg`, '--c': p.color, '--s': p.size, animationDuration: `${p.life}ms` }"
    ><PixelArt v-if="p.shape === 'heart'" class="heart-img" :sprite="HEART" /></i>

    <div v-if="working" class="badge">
      <PixelArt v-if="skin === 'voxelCave'" class="ic pick" :sprite="PICKAXE" />
      <PixelArt v-else-if="skin === 'pixelCat'" class="ic beat" :sprite="HEART" />
      <svg v-else-if="skin === 'retroOs'" class="ic hourglass" viewBox="0 0 16 16"><path :d="HOURGLASS" /></svg>
      <i v-else class="ic" :class="`ic-${skin}`"></i>
      <span>Claude {{ style.working }}</span><span class="dots"><i></i><i></i><i></i></span>
    </div>

    <div v-if="toastOn && style.done" :key="`t${toast}`" class="toast">
      <b class="toast-ic">{{ style.done.icon }}</b><span>{{ style.done.text }}</span>
    </div>

    <div v-if="balloonOn" :key="`b${balloon}`" class="balloon">
      <div class="balloon-title"><span>알림</span><i class="balloon-x">×</i></div>
      <div class="balloon-body"><b class="balloon-ic">i</b><span>작업이 완료되었습니다</span></div>
      <div class="balloon-ok">확인</div>
    </div>
  </div>
</template>

<style scoped>
.fx { position: absolute; inset: 0; z-index: 3; pointer-events: none; overflow: hidden; }

/* ── Enter: 테두리 빛 ── */
.glow { position: absolute; inset: 0; box-shadow: inset 0 0 0 3px var(--glow), inset 0 0 28px 4px var(--glow); opacity: 0; animation: glow 750ms ease-out; }
@keyframes glow { 0% { opacity: .95; } 100% { opacity: 0; } }
.ring { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; border: 3px solid var(--glow); border-radius: 50%; animation: ring 650ms ease-out forwards; }
@keyframes ring { 0% { transform: scale(.3); opacity: 1; } 100% { transform: scale(5); opacity: 0; } }
.fx-pixelCat .ring, .fx-voxelCave .ring, .fx-pixelNight .ring, .fx-garden .ring { border-radius: 0; }
.check { position: absolute; width: 30px; height: 26px; fill: none; stroke: #1E3A8F; stroke-width: 3.2; stroke-linecap: round; stroke-linejoin: round; animation: fade-late 1600ms ease-in forwards; }
.check path { stroke-dasharray: 40; stroke-dashoffset: 40; animation: draw 420ms ease-out forwards; }
@keyframes draw { to { stroke-dashoffset: 0; } }
@keyframes fade-late { 0%, 70% { opacity: 1; } 100% { opacity: 0; } }

/* ── 커서에서 튀는 조각 ── */
.p {
  position: absolute; width: calc(7px * var(--s)); height: calc(7px * var(--s)); margin: calc(-3.5px * var(--s)) 0 0 calc(-3.5px * var(--s));
  background: var(--c); animation-name: fly; animation-timing-function: cubic-bezier(.15, .7, .35, 1); animation-fill-mode: forwards;
}
@keyframes fly {
  0% { transform: translate(0, 0) rotate(0) scale(1); opacity: 1; }
  70% { opacity: 1; }
  100% { transform: translate(var(--dx), calc(var(--dy) + 14px)) rotate(var(--rot)) scale(.6); opacity: 0; }
}
.p.drop { border-radius: 50% 0 50% 50%; }
.p.speck, .p.block { width: calc(5px * var(--s)); height: calc(5px * var(--s)); }
.p.block { box-shadow: inset -1px -1px 0 rgba(0, 0, 0, .45), inset 1px 1px 0 rgba(255, 255, 255, .3); }
.p.leaf { height: calc(4.5px * var(--s)); border-radius: 0 100% 0 100%; }
.p.graphite { height: calc(2px * var(--s)); width: calc(9px * var(--s)); border-radius: 1px; }
.p.star, .p.spark { clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%); width: calc(10px * var(--s)); height: calc(10px * var(--s)); }
.p.spark { filter: drop-shadow(0 0 3px var(--c)); }
.p.paw {
  background:
    radial-gradient(circle at 50% 72%, var(--c) 0 28%, transparent 30%),
    radial-gradient(circle at 18% 38%, var(--c) 0 13%, transparent 15%),
    radial-gradient(circle at 40% 18%, var(--c) 0 13%, transparent 15%),
    radial-gradient(circle at 62% 18%, var(--c) 0 13%, transparent 15%),
    radial-gradient(circle at 84% 38%, var(--c) 0 13%, transparent 15%);
  width: calc(10px * var(--s)); height: calc(10px * var(--s));
}
.p.splash { background: none; border: calc(1.5px * var(--s)) solid var(--c); border-radius: 50%; width: calc(6px * var(--s)); height: calc(4px * var(--s)); }
.p.petal { width: calc(8px * var(--s)); height: calc(6px * var(--s)); border-radius: 70% 0 70% 0; opacity: .95; }
.p.bubble {
  background: radial-gradient(circle at 32% 30%, rgba(255, 255, 255, .95) 0 18%, transparent 22%); border: calc(1.2px * var(--s)) solid var(--c); border-radius: 50%;
  animation-name: rise;
}
@keyframes rise {
  0% { transform: translate(0, 0) scale(.5); opacity: 1; }
  80% { opacity: .9; }
  100% { transform: translate(calc(var(--dx) * .35), calc(-30px - 12px * var(--s))) scale(1.1); opacity: 0; }
}
.p.heart { background: none; width: calc(10px * var(--s)); height: calc(9px * var(--s)); }
.heart-img { width: 100%; height: 100%; }

/* ── 응답 중 표시 ── */
.badge {
  position: absolute; left: var(--pl); bottom: 3px; display: flex; align-items: center; gap: 6px; height: 20px; padding: 0 9px 0 6px;
  font-size: 12px; font-weight: 600; white-space: nowrap; animation: pop 220ms ease-out;
}
@keyframes pop { from { transform: translateY(6px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
.dots { display: inline-flex; gap: 2px; margin-left: -2px; }
.dots i { width: 3px; height: 3px; background: currentColor; animation: dot 900ms steps(2) infinite; }
.dots i:nth-child(2) { animation-delay: 150ms; }
.dots i:nth-child(3) { animation-delay: 300ms; }
@keyframes dot { 0%, 100% { opacity: .2; transform: translateY(0); } 50% { opacity: 1; transform: translateY(-3px); } }
.ic { display: block; width: 12px; height: 12px; flex: none; }
.ic.pick { width: 14px; height: 14px; transform-origin: 10% 95%; animation: swing 420ms ease-in-out infinite alternate; }
@keyframes swing { from { transform: rotate(-35deg); } to { transform: rotate(25deg); } }
.ic.beat { width: 13px; height: 11px; animation: beat 600ms steps(2) infinite; }
@keyframes beat { 50% { transform: scale(1.3); } }
.ic-hanji { border-radius: 50% 0 50% 50%; background: #2A2520; transform: rotate(-45deg); animation: inkdrop 900ms ease-in-out infinite; }
@keyframes inkdrop { 50% { transform: rotate(-45deg) scale(.6); opacity: .5; } }
.ic-garden { width: 8px; height: 11px; border-radius: 50% 50% 50% 50% / 60% 60% 40% 40%; background: #8FD0F0; animation: fall 800ms ease-in infinite; }
@keyframes fall { 0% { transform: translateY(-5px); opacity: 0; } 30% { opacity: 1; } 100% { transform: translateY(5px); opacity: 0; } }
.ic-doodle { width: 14px; height: 3px; background: #F2C94C; box-shadow: 0 0 0 1px #3B4A7A; transform: rotate(-35deg); animation: scrib 260ms ease-in-out infinite alternate; }
@keyframes scrib { from { transform: translateX(-3px) rotate(-35deg); } to { transform: translateX(3px) rotate(-25deg); } }
.ic-pixelNight { clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%); background: #FFD866; animation: spin 1.2s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

.fx-hanji .badge { left: auto; right: var(--pr); bottom: 2px; background: rgba(241, 233, 216, .92); color: #2A2520; border: 1px solid rgba(42, 37, 32, .45); border-radius: 3px; font-family: "Batang", "Noto Serif KR", serif; }
.fx-pixelCat .badge { left: 50px; bottom: 15px; background: #2F2847; color: #F2D16B; box-shadow: 0 0 0 2px #120F1C, inset 0 0 0 1px #6E6490; }
.fx-garden .badge { left: 44px; bottom: 28px; background: #2E2218; color: #EFE6CF; border: 2px solid #6E4C33; border-radius: 4px; }
.fx-doodle .badge { bottom: 1px; color: #1E3A8F; background: #FFF19A; box-shadow: 1px 2px 3px rgba(60, 50, 20, .22); transform: rotate(-1deg); font-family: "Nanum Pen Script", "Gaegu", "Segoe Print", cursive; font-size: 14px; }
.fx-voxelCave .badge { left: 84px; bottom: 26px; height: 16px; background: rgba(16, 18, 22, .92); color: #9BEF7A; box-shadow: 0 0 0 2px #7D838C; text-shadow: 1px 1px 0 #000; }
.fx-pixelNight .badge { left: var(--pl); bottom: 14px; background: #1B1A17; color: #FFD866; box-shadow: 0 0 0 2px #9AA1AB, 0 0 0 4px #0C1018; }
.fx-rainCafe .badge {
  left: 118px; bottom: 16px; height: 22px; padding: 0 10px 0 8px; background: #2B2622; color: #F4EEE2; border: 3px solid #7A5A3C; border-radius: 3px;
  box-shadow: 0 2px 0 rgba(0, 0, 0, .4); font-family: "Segoe Print", "Nanum Pen Script", var(--term-font, sans-serif); font-weight: 400;
}
.fx-hanokNight .badge { left: auto; right: calc(var(--pr) + 4px); bottom: 9px; background: rgba(242, 234, 218, .94); color: #2E2822; border: 1px solid #7A5634; border-radius: 2px; font-family: "Batang", "Noto Serif KR", serif; }
.fx-aquarium .badge { left: var(--pl); bottom: 18px; background: rgba(10, 36, 58, .9); color: #BFF0FF; box-shadow: 0 0 0 2px #6FB8D8, 0 0 0 4px #0A2238; }
.fx-retroOs .badge {
  left: 232px; bottom: 4px; height: 22px; padding: 0 10px 0 6px; background: #D4D0C8; color: #000; font-weight: 400;
  box-shadow: inset 1px 1px 0 #808080, inset -1px -1px 0 #FFFFFF, inset 2px 2px 0 #404040;
  background-image: repeating-conic-gradient(#D4D0C8 0 25%, #E8E6E0 0 50%); background-size: 2px 2px;
  font-family: Tahoma, "MS Sans Serif", "Malgun Gothic", sans-serif; animation: none;
}
.ic-rainCafe { width: 10px; height: 12px; border-radius: 0 0 4px 4px; background: #E8DCC8; box-shadow: 3px -2px 0 -1px #E8DCC8; animation: steam-ic 1.2s ease-in-out infinite; }
@keyframes steam-ic { 50% { transform: translateY(-2px); opacity: .7; } }
.ic-hanokNight { width: 6px; height: 13px; background: #2E2822; border-radius: 1px; transform: rotate(25deg); animation: grind 700ms ease-in-out infinite alternate; }
@keyframes grind { from { transform: translateX(-3px) rotate(25deg); } to { transform: translateX(3px) rotate(15deg); } }
.ic-aquarium { border: 2px solid #BFF0FF; border-radius: 50%; width: 10px; height: 10px; animation: bub 900ms ease-in infinite; }
@keyframes bub { 0% { transform: translateY(4px) scale(.6); opacity: 0; } 40% { opacity: 1; } 100% { transform: translateY(-5px) scale(1); opacity: 0; } }
/* 메인쿤: 아래 나무 받침대 위에 붙은 크림색 이름표 */
.fx-maineCoon .badge { left: var(--pl); bottom: 26px; height: 18px; padding: 0 9px 0 6px; background: #F4E8D0; color: #5A3A1E; font-size: 11.5px; box-shadow: 0 0 0 2px #5A3A1E, 2px 2px 0 2px rgba(40, 24, 12, .45); }
.ic-maineCoon {
  width: 12px; height: 12px;
  background:
    radial-gradient(circle at 50% 72%, #8A5A34 0 28%, transparent 30%),
    radial-gradient(circle at 18% 38%, #8A5A34 0 13%, transparent 15%),
    radial-gradient(circle at 40% 16%, #8A5A34 0 13%, transparent 15%),
    radial-gradient(circle at 62% 16%, #8A5A34 0 13%, transparent 15%),
    radial-gradient(circle at 84% 38%, #8A5A34 0 13%, transparent 15%);
  animation: pawstep 900ms steps(2) infinite;
}
@keyframes pawstep { 50% { transform: translateY(-2px) rotate(-12deg); } }
.ic.hourglass { width: 14px; height: 14px; fill: #000; animation: hg 1.4s steps(1) infinite; }
@keyframes hg { 50% { transform: rotate(180deg); } }
.fx-aquarium .badge, .fx-pixelCat .badge, .fx-voxelCave .badge, .fx-pixelNight .badge { font-family: "GalmuriMono11", "Galmuri11", "DungGeunMo", var(--term-font, monospace); }

/* ── 응답 완료 알림 ── */
.toast {
  position: absolute; right: calc(var(--pr) + 6px); bottom: 3px; display: flex; align-items: center; gap: 7px; height: 24px; padding: 0 10px 0 4px;
  font-size: 13px; font-weight: 700; white-space: nowrap; animation: toast 2800ms ease-out forwards;
}
@keyframes toast {
  0% { transform: translateY(14px) scale(.8); opacity: 0; }
  10% { transform: translateY(-3px) scale(1.06); opacity: 1; }
  16% { transform: translateY(0) scale(1); }
  85% { opacity: 1; }
  100% { opacity: 0; }
}
.toast-ic { display: grid; place-items: center; width: 20px; height: 20px; }
.fx-hanji .toast { right: calc(var(--pr) + 4px); bottom: 2px; background: rgba(241, 233, 216, .95); color: #2A2520; border: 1px solid rgba(155, 43, 34, .5); border-radius: 3px; font-family: "Batang", "Noto Serif KR", serif; }
.fx-hanji .toast-ic { background: #A8322A; color: #F1E9D8; border-radius: 3px; font-size: 14px; transform: rotate(-6deg); animation: stamp 500ms cubic-bezier(.3, 1.6, .5, 1); }
@keyframes stamp { 0% { transform: rotate(-6deg) scale(2.6); opacity: 0; } 60% { transform: rotate(-6deg) scale(.9); opacity: 1; } 100% { transform: rotate(-6deg) scale(1); } }
.fx-pixelCat .toast { right: 200px; bottom: 13px; background: #2F2847; color: #F5F2FF; box-shadow: 0 0 0 2px #120F1C, inset 0 0 0 1px #6E6490; font-family: "GalmuriMono11", "Galmuri11", "DungGeunMo", var(--term-font, monospace); }
.fx-pixelCat .toast-ic { color: #F2557A; font-size: 15px; }
.fx-garden .toast { right: 44px; bottom: 21px; background: #2E2218; color: #FAF4E2; border: 2px solid #6E4C33; border-radius: 4px; }
.fx-garden .toast-ic { color: #F28FB5; font-size: 17px; }
.fx-rainCafe .toast { left: 118px; right: auto; bottom: 16px; height: 26px; background: #2B2622; color: #F4EEE2; border: 3px solid #7A5A3C; border-radius: 3px; font-family: "Segoe Print", "Nanum Pen Script", var(--term-font, sans-serif); font-weight: 400; }
.fx-rainCafe .toast-ic { font-size: 15px; }
.fx-hanokNight .toast { right: calc(var(--pr) + 4px); bottom: 8px; background: rgba(242, 234, 218, .96); color: #2E2822; border: 1px solid rgba(158, 58, 46, .5); border-radius: 2px; font-family: "Batang", "Noto Serif KR", serif; }
.fx-hanokNight .toast-ic { background: #A8322A; color: #F2EADA; border-radius: 3px; font-size: 13px; transform: rotate(-6deg); animation: stamp 500ms cubic-bezier(.3, 1.6, .5, 1); }
.fx-aquarium .toast { right: calc(var(--pr) + 4px); bottom: 16px; background: rgba(10, 36, 58, .94); color: #FFE594; box-shadow: 0 0 0 2px #E8B04A, 0 0 0 4px #0A2238; font-family: "GalmuriMono11", "Galmuri11", "DungGeunMo", var(--term-font, monospace); }
.fx-aquarium .toast-ic { color: #FFE594; font-size: 15px; animation: spin 1.4s linear infinite; }

/* ── 레트로 창: 작업 표시줄 시계 위의 알림 풍선 ── */
.balloon {
  position: absolute; right: 10px; bottom: 36px; width: 226px; background: #FFFFE1; color: #000; border: 1px solid #000; border-radius: 6px;
  box-shadow: 2px 2px 0 rgba(0, 0, 0, .35); font: 12px/1.4 Tahoma, "MS Sans Serif", "Malgun Gothic", sans-serif;
  animation: balloon 4200ms ease-out forwards;
}
.balloon::after { content: ''; position: absolute; right: 30px; bottom: -11px; border: 6px solid transparent; border-top: 6px solid #000; border-right-width: 0; border-left-width: 10px; }
@keyframes balloon { 0% { transform: translateY(10px); opacity: 0; } 6% { transform: translateY(0); opacity: 1; } 90% { opacity: 1; } 100% { opacity: 0; } }
.balloon-title { display: flex; justify-content: space-between; align-items: center; padding: 4px 8px 0; font-weight: 700; }
.balloon-x { font-style: normal; width: 13px; height: 13px; display: grid; place-items: center; border: 1px solid #808080; border-radius: 2px; font-size: 11px; line-height: 1; }
.balloon-body { display: flex; align-items: center; gap: 8px; padding: 6px 10px 4px; }
.balloon-ic { display: grid; place-items: center; width: 20px; height: 20px; flex: none; border-radius: 50%; background: #2155C8; color: #FFF; font: italic 700 13px Georgia, serif; }
.balloon-ok {
  margin: 2px auto 8px; width: 70px; height: 20px; display: grid; place-items: center; background: #D4D0C8;
  box-shadow: inset -1px -1px 0 #404040, inset 1px 1px 0 #FFFFFF, inset -2px -2px 0 #808080, 0 0 0 1px #000;
}
</style>
