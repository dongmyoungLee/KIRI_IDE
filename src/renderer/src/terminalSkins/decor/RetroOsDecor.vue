<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { usePulse, type DecorProps } from '../fx'

/*
 * 레트로 데스크톱: 청록 바탕화면 왼쪽에 아이콘 몇 개, 터미널은 회색 입체 창 안의 검은 콘솔이다.
 * 파란 제목 표시줄("Claude Code")과 최소화·최대화·닫기 단추(장식일 뿐 눌리지 않는다), 메뉴 줄, 상태 줄,
 * 맨 아래는 시작 단추와 시계가 있는 작업 표시줄. 특정 운영체제의 로고는 쓰지 않는다.
 */
const props = defineProps<DecorProps>()
const on = (): boolean => props.effects

const ICONS = [
  { kind: 'pc', label: '내 컴퓨터' },
  { kind: 'folder', label: '코드 프로젝트' },
  { kind: 'docs', label: '문서' },
  { kind: 'bin', label: '휴지통' }
]
const MENUS = ['파일', '편집', '보기', '터미널', '도구', '도움말']

// Enter: 제목 표시줄이 번쩍인다
const flash = usePulse(() => props.fx.enter, on, 600)
const working = computed(() => props.effects && props.fx.responding)

/** 작업 표시줄 시계(지금 시각) */
const now = ref(new Date())
const tick = setInterval(() => { now.value = new Date() }, 20_000)
onBeforeUnmount(() => clearInterval(tick))
const clock = computed(() => {
  const h = now.value.getHours()
  const m = String(now.value.getMinutes()).padStart(2, '0')
  return `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${m}`
})
</script>

<template>
  <div class="decor" :class="{ still: !effects }" aria-hidden="true">
    <div class="dicons">
      <div v-for="ic in ICONS" :key="ic.kind" class="dicon">
        <i class="glyph" :class="ic.kind"></i>
        <span>{{ ic.label }}</span>
      </div>
    </div>

    <div class="win">
      <div class="titlebar" :class="{ flash: flash.on.value }">
        <i class="app-ic">&gt;_</i>
        <span class="title-t">Claude Code</span>
        <svg v-if="working" class="hourglass" viewBox="0 0 16 16"><path d="M3 1h10v2h-1v3l-3 2 3 2v3h1v2h-10v-2h1v-3l3-2-3-2v-3h-1z" /><path class="sand" d="M5 3h6v2l-3 2-3-2z" /></svg>
        <span class="btns"><i class="b min"></i><i class="b max"></i><i class="b close"></i></span>
      </div>
      <div class="menubar"><span v-for="m in MENUS" :key="m">{{ m }}</span></div>
      <div class="console"></div>
      <div class="statusbar">
        <span class="sfield">{{ working ? '응답을 받는 중…' : '준비' }}</span>
        <span class="sfield grow">Claude Code 연결됨</span>
        <i class="sgrip"></i>
      </div>
    </div>

    <div class="taskbar">
      <span class="start"><i class="start-ic"></i>시작</span>
      <span class="taskbtn"><i class="app-ic small">&gt;_</i>Claude Code</span>
      <span class="tray"><i class="spk"></i>{{ clock }}</span>
    </div>
  </div>
</template>

<style scoped>
.decor { position: absolute; inset: 0; pointer-events: none; overflow: hidden; background: #008080; font-family: Tahoma, "MS Sans Serif", "Malgun Gothic", sans-serif; }
.dicons { position: absolute; left: 4px; top: 10px; width: 80px; display: flex; flex-direction: column; gap: 14px; align-items: center; }
.dicon { display: flex; flex-direction: column; align-items: center; gap: 4px; width: 78px; }
.dicon span { color: #FFFFFF; font-size: 11px; line-height: 1.2; text-align: center; text-shadow: 1px 1px 0 #003838; }
.glyph { position: relative; width: 34px; height: 30px; }
.glyph.pc { background: linear-gradient(#1A3A8A, #3A6EA5) 5px 4px / 24px 16px no-repeat, #D4D0C8; box-shadow: inset -2px -2px 0 #808080, inset 2px 2px 0 #FFFFFF; height: 24px; }
.glyph.pc::after { content: ''; position: absolute; left: 4px; right: 4px; bottom: -8px; height: 6px; background: #C0BCB4; box-shadow: inset -1px -1px 0 #808080, inset 1px 1px 0 #FFFFFF; }
.glyph.folder { background: #E8D070; border-radius: 0 2px 2px 2px; box-shadow: inset -2px -2px 0 #B09838, inset 2px 2px 0 #F8E8A0; height: 24px; margin-top: 6px; }
.glyph.folder::before { content: ''; position: absolute; left: 0; top: -6px; width: 14px; height: 7px; background: #E8D070; border-radius: 2px 2px 0 0; }
.glyph.docs { width: 26px; background: repeating-linear-gradient(180deg, transparent 0 5px, #8090B0 5px 6px) 4px 6px / 18px 20px no-repeat, #FFFFFF; box-shadow: inset -1px -1px 0 #808080, 3px 3px 0 #C0C0C0; }
.glyph.bin { width: 26px; height: 30px; background: repeating-linear-gradient(90deg, #C8D0D0 0 4px, #8A9898 4px 6px); border-radius: 0 0 4px 4px; clip-path: polygon(0 12%, 100% 12%, 88% 100%, 12% 100%); }
.win {
  position: absolute; left: 88px; top: 4px; right: 6px; bottom: 34px; background: #D4D0C8;
  box-shadow: inset -1px -1px 0 #404040, inset 1px 1px 0 #D4D0C8, inset -2px -2px 0 #808080, inset 2px 2px 0 #FFFFFF, 2px 2px 0 rgba(0, 0, 0, .25);
}
.titlebar {
  position: absolute; left: 3px; right: 3px; top: 3px; height: 22px; display: flex; align-items: center; gap: 6px; padding: 0 3px 0 4px;
  background: linear-gradient(90deg, #0A246A, #3A6EA5); color: #FFFFFF; font-weight: 700; font-size: 13px;
}
.titlebar.flash { animation: title-flash 600ms steps(1); }
@keyframes title-flash { 0%, 34%, 68% { background: linear-gradient(90deg, #7A96DF, #A6CAF0); color: #0A246A; } 17%, 51%, 85% { background: linear-gradient(90deg, #0A246A, #3A6EA5); color: #FFFFFF; } }
.app-ic { display: grid; place-items: center; width: 16px; height: 14px; background: #000; color: #C8C8C8; font: 700 8px/1 Consolas, monospace; font-style: normal; box-shadow: 0 0 0 1px #FFFFFF; flex: none; }
.app-ic.small { box-shadow: 0 0 0 1px #808080; }
.title-t { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hourglass { width: 15px; height: 15px; flex: none; fill: #FFFFFF; animation: hg 1.4s steps(1) infinite; }
.hourglass .sand { fill: #E8C46A; }
@keyframes hg { 50% { transform: rotate(180deg); } }
.btns { display: flex; gap: 2px; flex: none; }
.btns .b {
  position: relative; width: 16px; height: 14px; background: #D4D0C8;
  box-shadow: inset -1px -1px 0 #404040, inset 1px 1px 0 #FFFFFF, inset -2px -2px 0 #808080;
}
.btns .close { margin-left: 2px; }
.b.min::after { content: ''; position: absolute; left: 4px; bottom: 3px; width: 6px; height: 2px; background: #000; }
.b.max::after { content: ''; position: absolute; left: 3px; top: 2px; width: 7px; height: 6px; border: 1px solid #000; border-top-width: 2px; }
.b.close::before, .b.close::after { content: ''; position: absolute; left: 3px; top: 6px; width: 9px; height: 2px; background: #000; transform: rotate(45deg); }
.b.close::after { transform: rotate(-45deg); }
.menubar { position: absolute; left: 3px; right: 3px; top: 26px; height: 20px; display: flex; align-items: center; gap: 14px; padding: 0 8px; font-size: 12px; color: #000; white-space: nowrap; overflow: hidden; }
.console {
  position: absolute; left: 4px; right: 4px; top: 47px; bottom: 26px; background: #000000;
  box-shadow: inset 1px 1px 0 #808080, inset -1px -1px 0 #FFFFFF, inset 2px 2px 0 #404040, inset -2px -2px 0 #D4D0C8;
}
.statusbar { position: absolute; left: 4px; right: 4px; bottom: 3px; height: 20px; display: flex; gap: 3px; align-items: stretch; font-size: 11px; color: #000; }
.sfield { display: flex; align-items: center; padding: 0 8px; box-shadow: inset 1px 1px 0 #808080, inset -1px -1px 0 #FFFFFF; white-space: nowrap; overflow: hidden; min-width: 120px; }
.sfield.grow { flex: 1; }
.sgrip { width: 14px; background: repeating-linear-gradient(135deg, transparent 0 3px, #808080 3px 4px, #FFFFFF 4px 5px); clip-path: polygon(100% 0, 100% 100%, 0 100%); }
.taskbar {
  position: absolute; left: 0; right: 0; bottom: 0; height: 30px; display: flex; align-items: center; gap: 4px; padding: 0 2px;
  background: #D4D0C8; box-shadow: inset 0 1px 0 #D4D0C8, inset 0 2px 0 #FFFFFF; font-size: 12px; color: #000;
}
.start, .taskbtn {
  height: 22px; display: flex; align-items: center; gap: 5px; padding: 0 8px 0 5px; white-space: nowrap;
  box-shadow: inset -1px -1px 0 #404040, inset 1px 1px 0 #FFFFFF, inset -2px -2px 0 #808080;
}
.start { font-weight: 700; }
.start-ic { width: 14px; height: 14px; background: #D97A3A; clip-path: polygon(50% 0, 62% 36%, 100% 38%, 70% 60%, 80% 100%, 50% 76%, 20% 100%, 30% 60%, 0 38%, 38% 36%); }
.taskbtn { width: 152px; background: #E8E6E0; box-shadow: inset 1px 1px 0 #404040, inset -1px -1px 0 #FFFFFF, inset 2px 2px 0 #808080; font-weight: 700; }
.tray { margin-left: auto; height: 22px; display: flex; align-items: center; gap: 8px; padding: 0 10px; box-shadow: inset 1px 1px 0 #808080, inset -1px -1px 0 #FFFFFF; white-space: nowrap; }
.spk { width: 10px; height: 10px; background: #404040; clip-path: polygon(0 30%, 40% 30%, 100% 0, 100% 100%, 40% 70%, 0 70%); }
</style>
