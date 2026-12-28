<script setup lang="ts">
import { computed } from 'vue'
import PixelArt from '../PixelArt.vue'
import { CAT, HEART, MOON, SPROUT } from '../sprites'
import { usePulse, type DecorProps } from '../fx'

/*
 * 픽셀 고양이: 글 뒤에 아늑한 방(달이 보이는 창, 책 선반, 깔개)이 옅게 깔리고, 보라빛 레트로 게임 액자와 제목 판,
 * 아래 여백의 상태 띠, 오른쪽 아래 깔개 위에 큰 고양이가 앉아 있다. 말풍선·하트는 고양이 머리 위에 뜬다.
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

const knead = usePulse(() => props.fx.type, on, 420)
const love = usePulse(() => props.fx.enter, on, 1300)
const stretch = usePulse(() => props.fx.done, on, 1300)
const thinking = computed(() => props.effects && props.fx.responding)
const catClass = computed(() => ({
  knead: knead.on.value,
  perk: thinking.value,
  stretch: stretch.on.value
}))
const BOOKS = ['#C9566E', '#5A8FD6', '#E8B04A', '#7BC27A', '#A77BD6', '#E07A4A', '#5AC2C2']
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <div class="room">
      <div class="floor"></div>
      <div class="window">
        <div class="sky"><PixelArt class="win-moon" :sprite="MOON" /><i class="s s1"></i><i class="s s2"></i><i class="s s3"></i><i class="s s4"></i></div>
        <i class="bar v"></i><i class="bar h"></i>
        <i class="curtain l"></i><i class="curtain r"></i>
      </div>
      <div class="shelf">
        <i v-for="(c, i) in BOOKS" :key="i" class="book" :style="{ background: c, height: `${26 + (i * 7) % 14}px` }"></i>
        <div class="pot"><PixelArt class="pot-plant" :sprite="SPROUT" /></div>
      </div>
      <div class="frame-pic"><PixelArt class="pic-heart" :sprite="HEART" /></div>
      <div class="rug"></div>
    </div>

    <div class="frame">
      <i class="corner tl"></i><i class="corner tr"></i><i class="corner bl"></i><i class="corner br"></i>
      <span class="plate"><PixelArt class="plate-heart" :sprite="HEART" />Claude Code<PixelArt class="plate-heart" :sprite="HEART" /></span>
    </div>
    <div class="bar-strip">
      <PixelArt class="bar-heart" :sprite="HEART" />
      <span class="dots"></span>
    </div>

    <div :key="`jump-${love.n.value}`" class="cat-wrap" :class="{ jump: love.on.value }">
      <PixelArt :key="`cat-${stretch.n.value}`" class="cat" :class="catClass" :sprite="CAT" />
      <!-- 말풍선과 하트는 머리 위(고양이 그림의 왼쪽 1/3 이 머리)에 띄운다. 꼬리는 아래 머리를 가리킨다 -->
      <div v-if="thinking" class="think"><i></i><i></i><i></i><b class="tail t1"></b><b class="tail t2"></b></div>
      <template v-if="love.on.value">
        <PixelArt v-for="i in 3" :key="`love-${love.n.value}-${i}`" class="love" :class="`l${i}`" :sprite="HEART" />
      </template>
    </div>
  </div>
</template>

<style scoped>
.decor {
  position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  background-color: #1D192C;
  background-image: repeating-linear-gradient(90deg, rgba(255, 255, 255, .025) 0 18px, transparent 18px 36px);
}
.room { position: absolute; inset: 0; opacity: .62; }
.floor {
  position: absolute; left: 0; right: 0; bottom: 0; height: 24%;
  background-color: #17132A;
  background-image: repeating-linear-gradient(180deg, rgba(0, 0, 0, .35) 0 2px, transparent 2px 22px), repeating-linear-gradient(90deg, rgba(255, 255, 255, .03) 0 3px, transparent 3px 120px);
  box-shadow: inset 0 4px 0 #2E2747;
}
.window { position: absolute; right: 11%; top: 9%; width: 200px; height: 150px; background: #4A4266; box-shadow: 0 0 0 4px #2A2440, inset 0 0 0 4px #6E6490; padding: 10px; }
.sky { position: relative; width: 100%; height: 100%; background: linear-gradient(180deg, #16244E, #2B3D74); overflow: hidden; }
.win-moon { position: absolute; right: 22px; top: 14px; width: 40px; height: 40px; }
.s { position: absolute; width: 3px; height: 3px; background: #E9EEF5; }
.s1 { left: 16%; top: 20%; } .s2 { left: 34%; top: 58%; } .s3 { left: 48%; top: 28%; } .s4 { left: 18%; top: 74%; }
.bar { position: absolute; background: #4A4266; box-shadow: 0 0 0 2px #2A2440; }
.bar.v { left: calc(50% - 3px); top: 10px; bottom: 10px; width: 6px; }
.bar.h { top: calc(50% - 3px); left: 10px; right: 10px; height: 6px; }
.curtain { position: absolute; top: -10px; bottom: -18px; width: 34px; background: repeating-linear-gradient(90deg, #7A4A8A 0 8px, #5E3A6E 8px 12px); box-shadow: 0 0 0 3px #2A2440; }
.curtain.l { left: -26px; }
.curtain.r { right: -26px; }
.shelf { position: absolute; right: 9%; top: 52%; width: 230px; height: 40px; display: flex; align-items: flex-end; gap: 3px; padding: 0 12px; border-bottom: 8px solid #6B4A6E; box-shadow: 0 4px 0 #2A2440; }
.book { width: 14px; box-shadow: inset -3px 0 0 rgba(0, 0, 0, .3), inset 0 3px 0 rgba(255, 255, 255, .15); }
.pot { margin-left: auto; width: 28px; height: 22px; background: #B8644A; box-shadow: inset 0 4px 0 #D4806A; position: relative; }
.pot-plant { position: absolute; left: -2px; bottom: 18px; width: 32px; height: 32px; }
.frame-pic { position: absolute; right: 34%; top: 14%; width: 56px; height: 48px; background: #2A2440; box-shadow: 0 0 0 5px #8A7EB4, 0 0 0 8px #2A2440; display: grid; place-items: center; }
.pic-heart { width: 28px; height: 24px; }
.rug { position: absolute; right: 2%; bottom: 3%; width: 300px; height: 46px; background: #6B3A5A; box-shadow: inset 0 0 0 5px #9A5A7A, inset 0 0 0 9px #6B3A5A, inset 0 0 0 11px #C98AA6;
  clip-path: polygon(6% 0, 94% 0, 100% 25%, 100% 75%, 94% 100%, 6% 100%, 0 75%, 0 25%); }

.frame {
  position: absolute; inset: 6px; border: 5px solid #5A507A;
  box-shadow: 0 0 0 3px #120F1C, inset 0 0 0 3px #120F1C, inset 0 0 0 6px #3A3352;
}
.corner { position: absolute; width: 16px; height: 16px; background: #8A7EB4; box-shadow: inset 0 0 0 3px #2A2440, inset 0 0 0 6px #8A7EB4, inset 0 0 0 16px #4A4266; }
.corner.tl { left: -11px; top: -11px; }
.corner.tr { right: -11px; top: -11px; }
.corner.bl { left: -11px; bottom: -11px; }
.corner.br { right: -11px; bottom: -11px; }
.plate {
  position: absolute; left: 50%; top: -9px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 2px 16px; white-space: nowrap;
  background: #2F2847; color: #F5F2FF; font: 700 14px/20px "GalmuriMono11", "Galmuri11", "DungGeunMo", var(--term-font, monospace);
  box-shadow: 0 0 0 3px #120F1C, inset 0 0 0 2px #6E6490;
}
.plate-heart { width: 14px; height: 12px; }
.bar-strip {
  position: absolute; left: 18px; right: 190px; bottom: 14px; height: 22px; display: flex; align-items: center; gap: 10px; padding: 0 10px;
  background: #15121F; box-shadow: inset 0 0 0 2px #3A3352, inset 2px 2px 0 2px #0E0C16;
}
.bar-heart { width: 16px; height: 14px; animation: beat 1.6s steps(2) infinite; }
@keyframes beat { 50% { transform: scale(1.15); } }
.dots { flex: 1; height: 4px; background-image: linear-gradient(90deg, #6E6490 0 4px, transparent 4px 8px); background-size: 8px 4px; opacity: .55; }

.cat-wrap { position: absolute; right: 24px; bottom: 10px; width: 162px; height: 144px; }
.cat-wrap.jump { animation: jump 620ms cubic-bezier(.3, .8, .4, 1); }
@keyframes jump { 0% { transform: translateY(0) scale(1.1, .85); } 35% { transform: translateY(-34px) scale(.95, 1.08); } 70% { transform: translateY(0) scale(1.08, .9); } 100% { transform: translateY(0) scale(1); } }
.cat { width: 162px; height: 144px; transform-origin: 50% 100%; }
.cat :deep(.eye) { transform-box: fill-box; transform-origin: center; animation: blink 4.6s infinite; }
@keyframes blink { 0%, 94%, 100% { transform: scaleY(1); } 96% { transform: scaleY(.15); } }
.cat :deep(.ear) { transition: transform 160ms steps(2); }
.cat.perk :deep(.ear) { transform: translateY(-1px); }
.cat.perk { animation: tilt 900ms steps(2) infinite; }
@keyframes tilt { 50% { transform: rotate(-3deg); } }
.cat :deep(.paw) { transform-box: fill-box; }
.cat.knead { animation: bob 140ms steps(2) infinite alternate; }
@keyframes bob { to { transform: translateY(3px) scale(1.03, .97); } }
.cat.knead :deep(.paw) { animation: knead 140ms steps(2) infinite alternate; }
@keyframes knead { to { transform: translateY(-1px); } }
.cat.stretch { animation: stretch 1.25s steps(8) both; }
@keyframes stretch {
  0% { transform: scale(1, 1); }
  25% { transform: scale(1.4, .7); }
  55% { transform: scale(.85, 1.3); }
  80% { transform: scale(1.06, .95); }
  100% { transform: scale(1, 1); }
}
/* 머리 가운데: 그림 18칸 중 1~11칸이 머리라 왼쪽에서 약 6칸(한 칸 9px, 약 54px) */
.think {
  position: absolute; left: 54px; bottom: calc(100% + 24px); transform: translateX(-50%); display: flex; gap: 6px; padding: 8px 12px;
  background: #F5F2FF; box-shadow: 0 0 0 3px #2A2238, 4px 4px 0 0 #2A2238;
}
.think i { width: 7px; height: 7px; background: #2A2238; animation: think 900ms steps(2) infinite; }
.think i:nth-of-type(2) { animation-delay: 200ms; }
.think i:nth-of-type(3) { animation-delay: 400ms; }
@keyframes think { 0%, 100% { opacity: .25; transform: translateY(0); } 50% { opacity: 1; transform: translateY(-3px); } }
.tail { position: absolute; background: #F5F2FF; box-shadow: 0 0 0 3px #2A2238; }
.tail.t1 { left: calc(50% - 5px); top: calc(100% + 6px); width: 9px; height: 9px; }
.tail.t2 { left: calc(50% - 2px); top: calc(100% + 19px); width: 5px; height: 5px; }
.love { position: absolute; bottom: calc(100% + 6px); width: 26px; height: 22px; animation: love 1.3s steps(10) forwards; }
.love.l1 { left: 14px; }
.love.l2 { left: 40px; bottom: calc(100% + 18px); width: 34px; height: 29px; animation-delay: 90ms; }
.love.l3 { left: 78px; width: 22px; height: 19px; animation-delay: 180ms; }
@keyframes love {
  0% { transform: translateY(12px) scale(.3); opacity: 0; }
  20% { transform: translateY(0) scale(1.2); opacity: 1; }
  100% { transform: translateY(-44px) scale(1); opacity: 0; }
}
</style>
