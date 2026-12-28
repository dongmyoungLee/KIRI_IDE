<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * Claude 탭 인트로: 검은 화면 가운데에 KIRI 표식이 맞물리며 나타나고, 빛줄기가 한 번 지나간 뒤 서서히 걷힌다.
 * 그동안 Claude Code 는 뒤에서 그대로 켜진다. 클릭하거나 아무 키나 누르면 바로 걷힌다(입력은 막지 않는다).
 */
const emit = defineEmits<{ done: [] }>()

/** 전체 길이(ms). 마지막 FADE_MS 동안 걷힌다 */
const TOTAL_MS = 2400
const FADE_MS = 500

const leaving = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let doneTimer: ReturnType<typeof setTimeout> | undefined

function leave(): void {
  if (leaving.value) return
  leaving.value = true
  if (timer !== undefined) clearTimeout(timer)
  doneTimer = setTimeout(() => emit('done'), FADE_MS)
}

onMounted(() => {
  timer = setTimeout(leave, TOTAL_MS - FADE_MS)
  window.addEventListener('keydown', leave, true)
})
onBeforeUnmount(() => {
  if (timer !== undefined) clearTimeout(timer)
  if (doneTimer !== undefined) clearTimeout(doneTimer)
  window.removeEventListener('keydown', leave, true)
})
</script>

<template>
  <div class="intro" :class="{ leaving }" role="presentation" @click="leave">
    <div class="beam" aria-hidden="true"></div>
    <div class="center">
      <svg class="mark" viewBox="20 20 88 88" aria-hidden="true">
        <polygon class="p1" points="26,34 78,34 50,102 26,102" />
        <polygon class="p2" points="90,26 102,26 102,94 62,94" />
      </svg>
      <div class="word">KIRI</div>
      <div class="sub">Claude Code</div>
    </div>
  </div>
</template>

<style scoped>
/* 인트로는 테마와 상관없이 늘 검은 화면이다(영화 시작 화면처럼) */
.intro {
  --intro-bg: #000;
  --intro-fg: #f2f4f8;
  --intro-dim: #8a93a6;
  position: absolute; inset: 0; z-index: 20; display: grid; place-items: center; overflow: hidden;
  background: var(--intro-bg); cursor: pointer; transition: opacity 500ms ease-in;
}
.intro.leaving { opacity: 0; pointer-events: none; }
.center { display: flex; flex-direction: column; align-items: center; gap: 14px; }
.mark { width: 84px; height: 84px; overflow: visible; }
.p1 { fill: var(--intro-fg); animation: in-left 700ms cubic-bezier(.2, .8, .2, 1) 150ms both; }
.p2 { fill: var(--ac); animation: in-right 700ms cubic-bezier(.2, .8, .2, 1) 300ms both; filter: drop-shadow(0 0 6px var(--ac)); }
.word {
  color: var(--intro-fg); font-size: 30px; font-weight: 700; letter-spacing: .5em; margin-right: -.5em;
  animation: word 900ms cubic-bezier(.2, .8, .2, 1) 650ms both;
}
.sub { color: var(--intro-dim); font-size: 12.5px; letter-spacing: .3em; margin-right: -.3em; animation: fade 600ms ease-out 1000ms both; }
/* 대각선 빛줄기: 표식이 맞물린 뒤 화면을 한 번 가로지른다 */
.beam {
  position: absolute; left: -50%; top: 50%; width: 200%; height: 2px; background: var(--ac);
  box-shadow: 0 0 12px 2px var(--ac); transform: rotate(-35deg) translateX(-100%); opacity: 0;
  animation: beam 900ms ease-in-out 800ms both;
}
@keyframes in-left { from { transform: translateX(-40px); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes in-right { from { transform: translateX(40px); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes word { from { letter-spacing: 1.2em; opacity: 0; } to { letter-spacing: .5em; opacity: 1; } }
@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes beam {
  0% { transform: rotate(-35deg) translateX(-60%); opacity: 0; }
  30% { opacity: .9; }
  100% { transform: rotate(-35deg) translateX(60%); opacity: 0; }
}
</style>
