<script setup lang="ts">
import { computed } from 'vue'
import PixelArt from '../PixelArt.vue'
import { CAT, HEART } from '../sprites'
import { usePulse, type DecorProps } from '../fx'

/** 픽셀 고양이: 보라빛 레트로 게임 액자, 아래 여백의 상태 띠, 오른쪽 아래에 앉은 고양이 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

const knead = usePulse(() => props.fx.type, on, 360)
const love = usePulse(() => props.fx.enter, on, 1300)
const stretch = usePulse(() => props.fx.done, on, 1200)
const catClass = computed(() => ({
  knead: knead.on.value,
  perk: props.effects && props.fx.responding,
  stretch: stretch.on.value
}))
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <div class="frame">
      <i class="corner tl"></i><i class="corner tr"></i><i class="corner bl"></i><i class="corner br"></i>
    </div>
    <div class="bar">
      <PixelArt class="bar-heart" :sprite="HEART" />
      <span class="dots"></span>
    </div>
    <div class="cat-wrap">
      <PixelArt :key="`cat-${stretch.n.value}`" class="cat" :class="catClass" :sprite="CAT" />
      <PixelArt v-if="love.on.value" :key="`love-${love.n.value}`" class="love" :sprite="HEART" />
    </div>
  </div>
</template>

<style scoped>
.decor {
  position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  background-color: #1D192C;
  background-image: repeating-conic-gradient(rgba(255, 255, 255, .018) 0 25%, transparent 0 50%);
  background-size: 4px 4px;
}
.frame {
  position: absolute; inset: 5px; border: 3px solid #5A507A;
  box-shadow: 0 0 0 2px #120F1C, inset 0 0 0 2px #120F1C, inset 0 0 0 4px #3A3352;
}
.corner { position: absolute; width: 10px; height: 10px; background: #8A7EB4; box-shadow: inset 0 0 0 2px #2A2440, inset 0 0 0 4px #8A7EB4, inset 0 0 0 10px #4A4266; }
.corner.tl { left: -7px; top: -7px; }
.corner.tr { right: -7px; top: -7px; }
.corner.bl { left: -7px; bottom: -7px; }
.corner.br { right: -7px; bottom: -7px; }
.bar {
  position: absolute; left: 14px; right: 84px; bottom: 12px; height: 18px; display: flex; align-items: center; gap: 10px; padding: 0 8px;
  background: #15121F; box-shadow: inset 0 0 0 2px #3A3352, inset 2px 2px 0 2px #0E0C16;
}
.bar-heart { width: 14px; height: 12px; animation: beat 1.6s steps(2) infinite; }
@keyframes beat { 50% { transform: scale(1.15); } }
.dots {
  flex: 1; height: 4px;
  background-image: linear-gradient(90deg, #6E6490 0 4px, transparent 4px 8px); background-size: 8px 4px; opacity: .55;
}
.cat-wrap { position: absolute; right: 16px; bottom: 3px; width: 54px; height: 48px; }
.cat { width: 54px; height: 48px; transform-origin: 50% 100%; }
.cat :deep(.eye) { transform-box: fill-box; transform-origin: center; animation: blink 4.6s infinite; }
@keyframes blink { 0%, 94%, 100% { transform: scaleY(1); } 96% { transform: scaleY(.15); } }
.cat :deep(.ear) { transition: transform 160ms steps(2); }
.cat.perk :deep(.ear) { transform: translateY(-1px); }
.cat :deep(.paw) { transform-box: fill-box; }
.cat.knead :deep(.paw) { animation: knead 180ms steps(2) infinite alternate; }
@keyframes knead { to { transform: translateY(-1px); } }
.cat.stretch { animation: stretch 1.1s steps(6) both; }
@keyframes stretch {
  0% { transform: scale(1, 1); }
  30% { transform: scale(1.18, .8); }
  60% { transform: scale(.92, 1.12); }
  100% { transform: scale(1, 1); }
}
.love { position: absolute; left: 0; bottom: 46px; width: 14px; height: 12px; animation: love 1.3s steps(8) forwards; }
@keyframes love {
  0% { transform: translateY(6px) scale(.6); opacity: 0; }
  20% { transform: translateY(0) scale(1.1); opacity: 1; }
  100% { transform: translateY(-26px) scale(1); opacity: 0; }
}
</style>
