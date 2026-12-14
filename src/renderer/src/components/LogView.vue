<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { LogLine, ServiceId } from '@shared/server'
import { formatClock, visibleRange } from '@shared/serverLog'
import { useServers } from '@/stores/servers'
import { splitMatch } from '@/clientList'
import BrandArt from './BrandArt.vue'

const props = defineProps<{ service: ServiceId; label: string }>()

/** 줄 높이(px). 가상 스크롤 계산에 쓰므로 CSS 의 .ln 높이와 같아야 한다. */
const ROW_H = 20
const OVERSCAN = 12
const BOTTOM_SLACK = 4

const servers = useServers()

const query = ref('')
const follow = ref(true)
const el = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
const viewport = ref(0)

const all = computed<LogLine[]>(() => servers.logsOf(props.service))
/** 검색어가 있으면 일치하는 줄만 보여 준다(대소문자 무시) */
const lines = computed<LogLine[]>(() => {
  const q = query.value.trim().toLowerCase()
  if (q === '') return all.value
  return all.value.filter((l) => l.text.toLowerCase().includes(q))
})
// DOM 에는 화면에 보이는 줄과 여유분만 둔다
const range = computed(() => visibleRange({
  scrollTop: scrollTop.value, viewport: viewport.value, rowHeight: ROW_H, total: lines.value.length, overscan: OVERSCAN
}))
const shown = computed(() => lines.value.slice(range.value.start, range.value.end))

const LEVEL_LABEL = { info: '', warn: 'WARN', error: 'ERR' } as const

function toBottom(): void {
  const box = el.value
  if (!box) return
  box.scrollTop = box.scrollHeight
  scrollTop.value = box.scrollTop
}

function onScroll(): void {
  const box = el.value
  if (!box) return
  scrollTop.value = box.scrollTop
  // 맨 아래까지 내리면 자동 스크롤을 다시 켜고, 위로 올리면 끈다
  follow.value = box.scrollHeight - box.scrollTop - box.clientHeight <= BOTTOM_SLACK
}

/** 줄이 계속 쌓이는 중에도 위로 굴리는 즉시 따라가기를 멈춘다 */
function onWheel(e: WheelEvent): void {
  if (e.deltaY < 0) follow.value = false
}

function toggleFollow(): void {
  follow.value = !follow.value
  if (follow.value) toBottom()
}

watch(lines, (next, prev) => {
  if (follow.value) {
    void nextTick(toBottom)
    return
  }
  // 보고 있던 줄이 밀리지 않게, 앞에서 버려진 줄만큼 스크롤 위치를 당긴다
  const box = el.value
  if (!box || query.value.trim() !== '' || next.length === 0 || prev.length === 0) return
  const dropped = next[0].seq - prev[0].seq
  if (dropped > 0) {
    box.scrollTop = Math.max(0, box.scrollTop - dropped * ROW_H)
    scrollTop.value = box.scrollTop
  }
}, { flush: 'post' })

watch(query, () => { void nextTick(() => { if (follow.value) toBottom(); else onScroll() }) })

let observer: ResizeObserver | null = null
onMounted(() => {
  const box = el.value
  if (!box) return
  viewport.value = box.clientHeight
  observer = new ResizeObserver(() => {
    viewport.value = box.clientHeight
    if (follow.value) toBottom()
  })
  observer.observe(box)
  void nextTick(toBottom)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="lv-wrap">
    <div ref="el" class="log" role="log" :aria-label="label" tabindex="0" @scroll="onScroll" @wheel.passive="onWheel">
      <div v-if="all.length === 0" class="blank">
        <BrandArt name="servers" :size="96" />
        <p>아직 로그가 없습니다. 현황 탭에서 서버를 시작하면 여기에 표시됩니다.</p>
      </div>
      <p v-else-if="lines.length === 0" class="none">일치하는 줄이 없습니다.</p>
      <div v-else class="sizer" :style="{ height: `${lines.length * ROW_H}px` }">
        <div class="win" :style="{ transform: `translateY(${range.start * ROW_H}px)` }">
          <div
            v-for="l in shown"
            :key="l.seq"
            class="ln"
            :class="{ w: l.level === 'warn', e: l.level === 'error', mark: l.mark }"
          >
            <span v-if="!l.mark" class="t">{{ formatClock(l.time) }}</span>
            <span v-if="l.level !== 'info'" class="lv">{{ LEVEL_LABEL[l.level] }}</span>
            <span v-if="query.trim() === ''" class="tx">{{ l.text }}</span>
            <span v-else class="tx"><template v-for="(part, i) in splitMatch(l.text, query)" :key="i"><mark v-if="part.hit">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></span>
          </div>
        </div>
      </div>
    </div>
    <div class="tools">
      <input
        v-model="query"
        class="find"
        type="text"
        placeholder="로그 검색"
        :aria-label="`${label} 검색`"
        autocomplete="off"
        spellcheck="false"
        @keydown.esc="query = ''"
      />
      <span class="cnt">{{ query.trim() === '' ? `${all.length.toLocaleString()}줄` : `${lines.length.toLocaleString()} / ${all.length.toLocaleString()}줄` }}</span>
      <span class="spacer"></span>
      <button class="tbtn" type="button" :disabled="all.length === 0" @click="servers.clearLogs(service)">지우기</button>
      <button class="tbtn" :class="{ on: follow }" type="button" :aria-pressed="follow" title="맨 아래로 자동 스크롤" @click="toggleFollow">
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3.5 13.5h9" />
        </svg>
        자동 스크롤
      </button>
    </div>
  </div>
</template>

<style scoped>
.lv-wrap { display: grid; grid-template-rows: 1fr 32px; min-height: 0; min-width: 0; }
.log {
  font-family: var(--mono); font-size: var(--logfs); padding: 8px var(--pad);
  overflow: auto; user-select: text; min-height: 0; min-width: 0;
}
.log:focus-visible { outline-offset: -2px; }
.none { color: var(--t3); font-family: var(--ui); font-size: var(--fs); padding: 4px; }
.blank {
  min-height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px;
  color: var(--t3); font-family: var(--ui); font-size: var(--fs); text-align: center; user-select: none;
}
.sizer { min-width: 100%; width: max-content; overflow: hidden; }
.win { min-width: 100%; width: max-content; }
/* 높이는 스크립트의 ROW_H 와 같아야 한다 */
.ln { display: flex; gap: 10px; padding: 0 4px; white-space: pre; height: 20px; line-height: 20px; }
.t { color: var(--t3); }
.lv { font-size: 10.5px; font-weight: 600; padding: 0 4px; border-radius: 2px; align-self: center; line-height: 15px; }
.w .lv { background: var(--ti-warn); color: var(--warn); }
.e { background: var(--ti-err); }
.e .lv { color: var(--err); border: 1px solid var(--err); line-height: 13px; }
.mark { color: var(--t3); }
.mark.e { color: var(--err); }
.tx mark { background: var(--ti-warn); color: inherit; border-radius: 2px; }
.tools {
  display: flex; align-items: center; gap: 8px; padding: 0 var(--pad); border-top: 1px solid var(--bd);
  font-size: var(--fss); color: var(--t2);
}
.find {
  width: 220px; height: 22px; padding: 0 8px; border: 1px solid var(--bd2); border-radius: var(--r);
  background: transparent; font-size: var(--fss);
}
.find::placeholder { color: var(--t3); }
.cnt { color: var(--t3); font-variant-numeric: tabular-nums; }
.tbtn {
  display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border-radius: var(--r);
  color: var(--t2); font-size: var(--fss); transition: background-color 120ms ease-out;
}
.tbtn:hover:not(:disabled) { background: var(--hover); color: var(--t1); }
.tbtn:active:not(:disabled) { background: var(--press); }
.tbtn:disabled { color: var(--t3); cursor: not-allowed; }
.tbtn.on { background: var(--ti-neu); color: var(--t1); }
</style>
