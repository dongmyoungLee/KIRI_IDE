<script setup lang="ts">
import { computed } from 'vue'
import { FILE_CODE_LABELS, FILE_CODE_LETTERS, type GitFile } from '@shared/git'

const props = defineProps<{ file: GitFile; selected: boolean }>()
const emit = defineEmits<{ open: [] }>()

const split = computed(() => {
  const at = props.file.path.lastIndexOf('/', props.file.path.length - 2)
  return at < 0 ? { dir: '', name: props.file.path } : { dir: props.file.path.slice(0, at), name: props.file.path.slice(at + 1) }
})
const title = computed(() => {
  const f = props.file
  const count = f.binary ? ' · 바이너리' : f.added !== null && f.deleted !== null ? ` · +${f.added} −${f.deleted}` : ''
  return `${f.oldPath !== '' ? `${f.oldPath} → ` : ''}${f.path}\n${FILE_CODE_LABELS[f.code]}${count}`
})
/** 색을 정하는 이름(? 와 ! 는 클래스 이름으로 쓸 수 없다) */
const tone = computed(() => (props.file.code === '?' ? 'q' : props.file.code.toLowerCase()))
</script>

<template>
  <div class="frow" :class="[`c-${tone}`, { on: selected }]">
    <button class="fmain" type="button" :title="title" :aria-pressed="selected" @click="emit('open')">
      <span class="fname">{{ split.name }}</span>
      <span v-if="file.oldPath !== ''" class="fdir">← {{ file.oldPath }}</span>
      <span v-else-if="split.dir !== ''" class="fdir">{{ split.dir }}</span>
    </button>
    <span class="facts"><slot /></span>
    <span v-if="file.binary" class="fnum">바이너리</span>
    <span v-else-if="file.added !== null && file.deleted !== null && (file.added > 0 || file.deleted > 0)" class="fnum">
      <span v-if="file.added > 0" class="plus">+{{ file.added }}</span>
      <span v-if="file.deleted > 0" class="minus">−{{ file.deleted }}</span>
    </span>
    <span class="fcode" :aria-label="FILE_CODE_LABELS[file.code]">{{ FILE_CODE_LETTERS[file.code] }}</span>
  </div>
</template>

<style scoped>
.frow { --fc: var(--t2); display: flex; align-items: center; gap: 6px; min-width: 0; height: 24px; padding: 0 12px 0 0; }
.frow.c-m, .frow.c-t { --fc: var(--git-m); }
.frow.c-a, .frow.c-q, .frow.c-c { --fc: var(--git-a); }
.frow.c-d, .frow.c-u { --fc: var(--git-d); }
.frow.c-r { --fc: var(--git-r); }
.frow:hover { background: var(--hover); }
.frow.on { background: var(--sel); }
.fmain {
  flex: 1; min-width: 0; height: 100%; display: flex; align-items: baseline; gap: 8px; padding: 0 0 0 26px; text-align: left;
  line-height: 24px; white-space: nowrap; overflow: hidden;
}
.fmain:focus-visible { outline-offset: -2px; }
.fname { flex: 0 1 auto; min-width: 24px; overflow: hidden; text-overflow: ellipsis; color: var(--fc); font-weight: 500; }
.frow.c-d .fname { text-decoration: line-through; }
.fdir { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: var(--fss); color: var(--t3); }
/* 동작 아이콘은 마우스를 올리거나 키보드로 들어왔을 때만 보인다 */
.facts { flex: none; display: none; align-items: center; gap: 2px; }
.frow:hover .facts, .frow:focus-within .facts { display: flex; }
.frow:hover .fnum, .frow:focus-within .fnum { display: none; }
.fnum { flex: none; display: flex; gap: 5px; font: 400 11px/1 var(--mono); color: var(--t3); }
.plus { color: var(--run); }
.minus { color: var(--err); }
.fcode { flex: none; width: 14px; text-align: center; font: 600 12px/1 var(--mono); color: var(--fc); }
</style>
