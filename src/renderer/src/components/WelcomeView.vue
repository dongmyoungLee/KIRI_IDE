<script setup lang="ts">
import BrandArt from './BrandArt.vue'
import splashDark from '../assets/brand/splash-dark.jpg'
import splashLight from '../assets/brand/splash-light.jpg'

defineProps<{ hasClients: boolean }>()
defineEmits<{ palette: []; register: [] }>()
</script>

<template>
  <section class="welcome" :style="{ '--splash-dark': `url(${splashDark})`, '--splash-light': `url(${splashLight})` }">
    <div class="inner">
      <div class="brand">
        <BrandArt name="mark" :size="44" class="mark" />
        <div class="word">KIRI<small>IDE</small></div>
      </div>
      <div class="actions">
        <button v-if="hasClients" type="button" class="btn primary" @click="$emit('palette')">
          업체 찾기 <kbd>Ctrl</kbd><kbd>K</kbd>
        </button>
        <button type="button" class="btn" @click="$emit('register')">새 업체 등록</button>
      </div>
      <ul class="keys">
        <li><kbd>Ctrl</kbd><kbd>B</kbd> 업체 목록 접기</li>
        <li><kbd>Ctrl</kbd><kbd>`</kbd> 로그 패널 접기</li>
        <li><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>R</kbd> 서버 재시작</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.welcome {
  position: relative; height: 100%; min-height: 0; overflow: hidden;
  display: flex; align-items: center;
  background: var(--app) var(--splash-dark) right bottom / cover no-repeat;
}
.inner { padding: 0 56px; max-width: 520px; }
.brand { display: flex; align-items: center; gap: 14px; }
.mark { color: var(--t1); }
.word { font-size: 30px; font-weight: 700; letter-spacing: .14em; color: var(--t1); }
.word small { margin-left: 10px; font-size: 13px; font-weight: 500; letter-spacing: .22em; color: var(--t3); }
.actions { display: flex; gap: 8px; margin-top: 22px; }
.btn {
  display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px;
  border: 1px solid var(--bd2); border-radius: 6px; background: var(--panel); color: var(--t1);
  font: inherit; font-size: var(--fs); cursor: pointer;
}
.btn:hover { background: var(--hover); }
.btn.primary { border-color: var(--ac); }
.btn:focus-visible { outline: 2px solid var(--ac); outline-offset: 2px; }
.keys { margin: 28px 0 0; padding: 0; list-style: none; display: grid; gap: 8px; font-size: var(--fss); color: var(--t3); }
kbd {
  display: inline-block; min-width: 18px; margin-right: 3px; padding: 1px 5px; text-align: center;
  border: 1px solid var(--bd2); border-radius: 4px; background: var(--float); color: var(--t2);
  font-family: inherit; font-size: 11px;
}
</style>

<!-- scoped 안의 :global(...) 뒤 선택자는 컴파일 때 떨어져 나가므로 테마별 배경은 전역 규칙으로 둔다 -->
<style>
html[data-theme='light'] .welcome { background-image: var(--splash-light); }
</style>
