<script setup lang="ts">
import { ref, watch } from 'vue'
import PixelArt from '../PixelArt.vue'
import { DIAMOND, MOON } from '../sprites'
import { useBursts, usePulse, type DecorProps } from '../fx'

/** 픽셀 밤하늘: 별과 네모난 달, 글 뒤의 반투명 대화 상자, 아래 여백의 경험치 막대와 업적 알림 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

/** 별 자리(매번 같은 하늘이 되도록 고정된 난수열로 만든다) */
function seeded(n: number): { x: number; y: number; big: boolean; tw: boolean }[] {
  let s = 20261228
  const rnd = (): number => {
    s = (s * 1103515245 + 12345) % 2147483648
    return s / 2147483648
  }
  return Array.from({ length: n }, () => ({ x: rnd() * 100, y: rnd() * 100, big: rnd() > .8, tw: rnd() > .6 }))
}
const STARS = seeded(44)

const flashes = useBursts(() => props.fx.type, on, 6, 600)
const toast = usePulse(() => props.fx.done, on, 3400)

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
      :class="{ big: s.big, tw: s.tw, flash: flashes.some((f) => Math.floor(f.x * STARS.length) === i) }"
      :style="{ left: `${s.x}%`, top: `${s.y}%`, animationDelay: `${(i % 7) * .6}s` }"
    ></i>
    <PixelArt class="moon" :sprite="MOON" />
    <i v-if="effects && fx.responding" class="shoot"></i>

    <div class="panel"><i class="nub tl"></i><i class="nub tr"></i><i class="nub bl"></i><i class="nub br"></i></div>

    <div class="hud">
      <span class="lvl" :class="{ up: levelUp.on.value }">{{ level }}</span>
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
  background: linear-gradient(180deg, #0B1530 0%, #14224A 55%, #1C2C47 100%);
}
.star { position: absolute; width: 2px; height: 2px; background: #E9EEF5; opacity: .75; }
.star.big { width: 3px; height: 3px; opacity: .9; }
.star.tw { animation: twinkle 4.2s steps(3) infinite; }
@keyframes twinkle { 50% { opacity: .25; } }
.star.flash { animation: flash 600ms ease-out; box-shadow: 0 0 6px 2px rgba(255, 240, 180, .8); background: #FFF3B0; }
@keyframes flash { 0% { transform: scale(2.4); } 100% { transform: scale(1); } }
.moon { position: absolute; top: 2px; right: 18%; width: 22px; height: 22px; filter: drop-shadow(0 0 8px rgba(220, 235, 255, .45)); }
.shoot {
  position: absolute; top: 6px; right: -60px; width: 46px; height: 2px;
  background: linear-gradient(90deg, #FFF3B0, rgba(255, 243, 176, 0));
  animation: shoot 1.6s linear infinite;
}
@keyframes shoot {
  0% { transform: translate(0, 0) rotate(-12deg); opacity: 0; }
  10% { opacity: 1; }
  70% { opacity: 1; }
  100% { transform: translate(-60vw, 14px) rotate(-12deg); opacity: 0; }
}
.panel {
  position: absolute; top: calc(var(--pt) - 8px); right: calc(var(--pr) - 8px); bottom: calc(var(--pb) - 8px); left: calc(var(--pl) - 8px);
  background: rgba(22, 30, 46, .88);
  border: 4px solid; border-color: #9AA1AB #4E545D #4E545D #9AA1AB;
  box-shadow: 0 0 0 2px #0C1018, inset 0 0 0 2px #0C1018;
}
.nub { position: absolute; width: 8px; height: 8px; background: #B5BBC4; box-shadow: inset -2px -2px 0 #6B717A, 0 0 0 2px #0C1018; }
.nub.tl { left: -6px; top: -6px; }
.nub.tr { right: -6px; top: -6px; }
.nub.bl { left: -6px; bottom: -6px; }
.nub.br { right: -6px; bottom: -6px; }
.hud { position: absolute; left: 50%; bottom: 7px; width: min(40%, 360px); transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 1px; }
.lvl {
  color: #8EF06A; font-size: 12px; font-weight: 800; line-height: 13px;
  text-shadow: 1px 0 0 #0B0F09, -1px 0 0 #0B0F09, 0 1px 0 #0B0F09, 0 -1px 0 #0B0F09;
  font-family: "GalmuriMono11", "Galmuri11", "DungGeunMo", var(--term-font, monospace);
}
.lvl.up { animation: lvl 900ms steps(4); }
@keyframes lvl { 30% { transform: scale(1.6); color: #FFE594; } }
.xp { width: 100%; height: 7px; background: #1A2418; box-shadow: 0 0 0 2px #0B0F09; }
.xp-fill {
  height: 100%; transition: width 500ms steps(5);
  background: linear-gradient(180deg, #AEF08E 0 35%, #5BC83A 35% 100%);
  -webkit-mask: repeating-linear-gradient(90deg, #000 0 10px, transparent 10px 12px);
  mask: repeating-linear-gradient(90deg, #000 0 10px, transparent 10px 12px);
}
.toast {
  position: absolute; right: 22px; bottom: 4px; display: flex; align-items: center; gap: 6px; padding: 2px 10px 2px 6px;
  background: #1B1A17; box-shadow: 0 0 0 2px #C9A43A, 0 0 0 4px #1B1A17;
  font-family: "GalmuriMono11", "Galmuri11", "DungGeunMo", var(--term-font, monospace);
  animation: toast 3400ms steps(12) forwards;
}
.gem { width: 16px; height: 14px; }
.toast-t { display: flex; flex-direction: column; line-height: 13px; }
.toast-t b { color: #FFD866; font-size: 12px; }
.toast-t span { color: #F1F3F7; font-size: 11px; }
@keyframes toast {
  0% { transform: translateX(120%); }
  10% { transform: translateX(0); }
  88% { transform: translateX(0); }
  100% { transform: translateX(120%); }
}
</style>
