<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import PixelArt from '../PixelArt.vue'
import { HEART } from '../sprites'
import { usePulse, type DecorProps } from '../fx'
import cabin from '../../assets/skins/maineCoon/cabin.jpg'
import idleImg from '../../assets/skins/maineCoon/idle.png'
import alertImg from '../../assets/skins/maineCoon/alert.png'
import happyImg from '../../assets/skins/maineCoon/happy.png'
import sleepImg from '../../assets/skins/maineCoon/sleep.png'

/*
 * 메인쿤: 화면 전체가 벽난로 있는 통나무 오두막(어둡게 눌러 깐다)이고, 글 영역은 밝은 나무 픽셀 액자 속 짙은 갈색 화면이다.
 * 오른쪽 아래에서 메인쿤이 액자 아래 받침대에 턱과 앞발을 걸치고 있다. 고양이는 그림 네 장을 바꿔 끼운다.
 *   평소: 졸린 눈(idle)   글자: 살짝 들썩   Enter: 눈을 번쩍(alert) + 폴짝
 *   응답 중: 눈을 번쩍 뜨고 머리 위 말풍선 "생각 중…"   응답 끝: 눈 감고 웃음(happy) + "다 됐다냥" + 반짝이
 *   1분 동안 아무 일 없으면: 잠듦(sleep) + z z z
 * 그림 네 장은 받침대 윗면이 같은 높이(그림 높이의 85%)에 오도록 잘라 두었다. 네 장을 모두 겹쳐 두고 투명도만 바꾼다(미리 불러 두어 깜빡이지 않는다).
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

const bob = usePulse(() => props.fx.type, on, 240)
const hop = usePulse(() => props.fx.enter, on, 1200)
const happy = usePulse(() => props.fx.done, on, 3000)
const thinking = computed(() => props.effects && props.fx.responding)

/** 1분 동안 아무 일이 없으면 잠든다. 무슨 일이든 생기면 깬다 */
const SLEEP_MS = 60_000
const asleep = ref(false)
let sleepTimer: ReturnType<typeof setTimeout> | undefined
function resetSleep(): void {
  asleep.value = false
  if (sleepTimer !== undefined) clearTimeout(sleepTimer)
  sleepTimer = undefined
  if (!props.effects || props.fx.responding) return
  sleepTimer = setTimeout(() => {
    sleepTimer = undefined
    asleep.value = true
  }, SLEEP_MS)
}
watch(() => [props.fx.type, props.fx.enter, props.fx.responding, props.fx.done, props.effects], resetSleep, { immediate: true })
onBeforeUnmount(() => { if (sleepTimer !== undefined) clearTimeout(sleepTimer) })

type Face = 'idle' | 'alert' | 'happy' | 'sleep'
const FACES: { id: Face; src: string }[] = [
  { id: 'idle', src: idleImg }, { id: 'alert', src: alertImg }, { id: 'happy', src: happyImg }, { id: 'sleep', src: sleepImg }
]
const face = computed<Face>(() => {
  if (!props.effects) return 'idle'
  if (thinking.value) return 'alert'
  if (happy.on.value) return 'happy'
  if (hop.on.value) return 'alert'
  if (asleep.value) return 'sleep'
  return 'idle'
})
const bubble = computed<'think' | 'done' | null>(() => (thinking.value ? 'think' : happy.on.value ? 'done' : null))
const sleeping = computed(() => props.effects && face.value === 'sleep')
const cabinBg = `url("${cabin}")`

/** 응답 끝에 고양이 둘레에 반짝이는 별(위치 %, 크기 px, 지연 ms) */
const SPARKLES = [
  { x: 4, y: 20, s: 16, d: 0 }, { x: 92, y: 8, s: 20, d: 160 }, { x: 14, y: -6, s: 12, d: 320 },
  { x: 80, y: 46, s: 14, d: 480 }, { x: -4, y: 56, s: 18, d: 640 }, { x: 60, y: -10, s: 13, d: 800 }
]
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <div class="bg" :style="{ backgroundImage: cabinBg }"></div>
    <div class="dim"></div>

    <div class="screen"></div>
    <i class="bar v left"></i><i class="bar v right"></i><i class="bar top"></i>
    <i class="bracket tl"></i><i class="bracket tr"></i>
    <i class="bar ledge"></i>

    <div class="cat">
      <div :key="`hop-${hop.n.value}`" class="hopper" :class="{ hop: hop.on.value }">
        <div :key="`bob-${bob.n.value}`" class="bobber" :class="{ bob: bob.on.value }">
          <img v-for="f in FACES" :key="f.id" class="face" :class="{ on: face === f.id }" :src="f.src" alt="" draggable="false" />
        </div>
      </div>
      <!-- 말풍선은 머리 위에. 고양이가 들썩여도 흔들리지 않게 그림 바깥에 둔다 -->
      <div v-if="bubble" :key="bubble" class="bubble">
        <template v-if="bubble === 'think'"><span>생각 중</span><span class="dots"><i></i><i></i><i></i></span></template>
        <template v-else><span>다 됐다냥</span><PixelArt class="b-heart" :sprite="HEART" /></template>
        <b class="tail-dot t1"></b><b class="tail-dot t2"></b>
      </div>
      <template v-if="happy.on.value">
        <i
          v-for="(s, i) in SPARKLES"
          :key="`sp-${happy.n.value}-${i}`"
          class="sparkle"
          :style="{ left: `${s.x}%`, top: `${s.y}%`, width: `${s.s}px`, height: `${s.s}px`, animationDelay: `${s.d}ms` }"
        ></i>
      </template>
      <div v-if="sleeping" class="zzz"><i>z</i><i>z</i><i>Z</i></div>
    </div>
  </div>
</template>

<style scoped>
.decor { position: absolute; inset: 0; pointer-events: none; overflow: hidden; background: #2A1A10; }
/* 오두막 배경: 살짝 흐리고 어둡게 눌러 글이 잘 보이게 */
.bg { position: absolute; inset: -6px; background-position: center; background-size: cover; filter: blur(1.4px) saturate(.9); }
.dim { position: absolute; inset: 0; background: radial-gradient(ellipse at 70% 40%, rgba(20, 11, 6, .22), rgba(20, 11, 6, .5)); }

/* 액자 속 화면(글 뒤). 위·왼쪽·아래는 글 여백을 따르고 오른쪽은 고양이까지 감싼다 */
.screen {
  position: absolute; top: calc(var(--pt) - 12px); left: calc(var(--pl) - 14px); right: 26px; bottom: calc(var(--pb) - 14px);
  background: rgba(30, 20, 14, .86); box-shadow: inset 0 0 0 2px #2A1A0E, inset 0 8px 16px rgba(0, 0, 0, .45);
}
/* 밝은 나무 픽셀 액자(나뭇결 + 위 밝은 선 + 아래 그림자 선 + 짙은 테두리) */
.bar {
  position: absolute; background-color: #D6A464;
  background-image: repeating-linear-gradient(90deg, rgba(120, 70, 30, .2) 0 2px, transparent 2px 23px, rgba(255, 235, 190, .22) 23px 25px, transparent 25px 41px);
  box-shadow: inset 0 3px 0 #EEC98C, inset 0 -3px 0 #A8733E, 0 0 0 2px #4A2E16;
}
.bar.v {
  top: calc(var(--pt) - 26px); bottom: calc(var(--pb) - 14px); width: 14px;
  background-image: repeating-linear-gradient(180deg, rgba(120, 70, 30, .2) 0 2px, transparent 2px 29px, rgba(255, 235, 190, .22) 29px 31px, transparent 31px 47px);
  box-shadow: inset 3px 0 0 #EEC98C, inset -3px 0 0 #A8733E, 0 0 0 2px #4A2E16;
}
.bar.left { left: calc(var(--pl) - 28px); }
.bar.right { right: 12px; }
.bar.top { top: calc(var(--pt) - 26px); left: calc(var(--pl) - 28px); right: 12px; height: 14px; }
/* 아래 받침대: 액자보다 조금 넓고 두껍다. 윗면이 화면 아래 끝과 같다(고양이 턱이 여기에 걸린다) */
.bar.ledge { left: calc(var(--pl) - 38px); right: 2px; bottom: calc(var(--pb) - 36px); height: 22px; box-shadow: inset 0 4px 0 #F2D29A, inset 0 -4px 0 #9A6634, 0 0 0 2px #4A2E16, 0 8px 10px rgba(0, 0, 0, .45); }
/* 위 두 모서리의 쇠 꺾쇠 */
.bracket {
  position: absolute; top: calc(var(--pt) - 28px); width: 22px; height: 22px;
  background: radial-gradient(circle at 25% 25%, #6A6258 0 2px, transparent 2.5px), radial-gradient(circle at 25% 75%, #6A6258 0 2px, transparent 2.5px), radial-gradient(circle at 75% 25%, #6A6258 0 2px, transparent 2.5px), linear-gradient(135deg, #E2DDD2, #A69E92);
  clip-path: polygon(0 0, 100% 0, 100% 45%, 45% 45%, 45% 100%, 0 100%); filter: drop-shadow(0 0 1px #3A2A1A);
}
.bracket.tl { left: calc(var(--pl) - 30px); }
.bracket.tr { right: 10px; transform: scaleX(-1); }

/* ── 고양이: 그림 위 85% 가 상자, 받침대 윗면(상자 아래 끝)에 맞춘다. 앞발은 상자 아래로 늘어진다 ── */
.cat { position: absolute; z-index: 2; right: 40px; bottom: calc(var(--pb) - 14px); width: min(30%, 360px); aspect-ratio: 640 / 531; }
.hopper, .bobber { position: absolute; inset: 0; transform-origin: 50% 100%; }
.face { position: absolute; left: 0; top: 0; width: 100%; height: auto; opacity: 0; transition: opacity 200ms ease; user-select: none; }
.face.on { opacity: 1; }
.bobber.bob { animation: bob 240ms ease-out; }
@keyframes bob { 40% { transform: translateY(2px) scale(1.01, .985); } }
.hopper.hop { animation: hop 600ms cubic-bezier(.3, .8, .4, 1); }
@keyframes hop { 35% { transform: translateY(-12px); } 70% { transform: translateY(0) scale(1.01, .98); } }

/* 말풍선: 머리 위(귀 사이 위쪽), 꼬리는 아래 머리를 가리킨다 */
.bubble {
  position: absolute; left: 46%; bottom: calc(100% + 4px); transform: translateX(-50%); display: flex; align-items: center; gap: 6px; padding: 7px 14px; white-space: nowrap;
  background: #F6EBD4; color: #3A2414; font: 700 15px/18px var(--term-font, monospace);
  box-shadow: 0 0 0 3px #5A3A1E, 4px 4px 0 2px rgba(30, 16, 8, .5); animation: pop 220ms ease-out;
}
@keyframes pop { from { transform: translateX(-50%) translateY(6px) scale(.8); opacity: 0; } to { transform: translateX(-50%) translateY(0) scale(1); opacity: 1; } }
.b-heart { width: 18px; height: 15px; animation: beat 600ms steps(2) infinite; }
@keyframes beat { 50% { transform: scale(1.2); } }
.dots { display: inline-flex; gap: 3px; margin-left: 1px; }
.dots i { width: 4px; height: 4px; background: #5A3A1E; animation: dot 900ms steps(2) infinite; }
.dots i:nth-child(2) { animation-delay: 150ms; }
.dots i:nth-child(3) { animation-delay: 300ms; }
@keyframes dot { 0%, 100% { opacity: .25; transform: translateY(0); } 50% { opacity: 1; transform: translateY(-3px); } }
.tail-dot { position: absolute; background: #F6EBD4; box-shadow: 0 0 0 3px #5A3A1E; }
.tail-dot.t1 { left: calc(50% - 4px); top: calc(100% + 6px); width: 8px; height: 8px; }
.tail-dot.t2 { left: calc(50% - 2px); top: calc(100% + 18px); width: 4px; height: 4px; }

.sparkle {
  position: absolute; background: #FFE08A; clip-path: polygon(50% 0, 61% 39%, 100% 50%, 61% 61%, 50% 100%, 39% 61%, 0 50%, 39% 39%);
  filter: drop-shadow(0 0 4px #F2B84B); opacity: 0; animation: sparkle 1.4s ease-out 2 both;
}
@keyframes sparkle { 0% { transform: scale(.2) rotate(0); opacity: 0; } 30% { transform: scale(1.15) rotate(20deg); opacity: 1; } 100% { transform: scale(.6) rotate(45deg); opacity: 0; } }

.zzz { position: absolute; left: 72%; bottom: 88%; width: 70px; height: 60px; font: 700 18px/1 var(--term-font, monospace); color: #F6EBD4; text-shadow: 2px 2px 0 #5A3A1E; }
.zzz i { position: absolute; font-style: normal; opacity: 0; animation: zzz 3s ease-out infinite; }
.zzz i:nth-child(1) { left: 0; bottom: 0; }
.zzz i:nth-child(2) { left: 16px; bottom: 16px; font-size: 22px; animation-delay: 1s; }
.zzz i:nth-child(3) { left: 34px; bottom: 34px; font-size: 27px; animation-delay: 2s; }
@keyframes zzz { 0% { transform: translateY(6px); opacity: 0; } 25% { opacity: 1; } 100% { transform: translateY(-12px); opacity: 0; } }
</style>
