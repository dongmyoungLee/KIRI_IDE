<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { X } from 'lucide-vue-next'
import { FILE_CODE_LABELS, shortHash } from '@shared/git'
import { useGit } from '@/stores/git'
import GitDiffView from './GitDiffView.vue'

/** 파일 한 개의 변경 내용을 Git 탭 위에 띄우는 패널. 닫으면 아래의 목록과 그래프가 그대로 남아 있다. */
const git = useGit()

const closeBtn = ref<HTMLButtonElement | null>(null)
const source = computed(() => {
  const t = git.diffFile?.target
  if (!t) return { text: '', tone: '' }
  if (t.kind === 'commit') return { text: `커밋 ${shortHash(t.hash)}`, tone: 'info' }
  return t.kind === 'staged' ? { text: '스테이지됨', tone: 'run' } : { text: '변경 사항', tone: 'warn' }
})
const title = computed(() => {
  const f = git.diffFile?.file
  if (!f) return ''
  return f.oldPath !== '' ? `${f.oldPath} → ${f.path}` : f.path
})
/** 줄 수는 목록의 값(파일 전체)을 쓴다. diff 가 잘렸을 때 화면에 나온 줄만 세면 틀린다. */
const counts = computed(() => {
  const f = git.diffFile?.file
  return f && !f.binary && f.added !== null && f.deleted !== null ? { added: f.added, deleted: f.deleted } : null
})

onMounted(() => void nextTick(() => closeBtn.value?.focus()))
</script>

<template>
  <div class="gp-back" @click.self="git.closeDiff()">
    <section v-if="git.diffFile" class="gp" role="dialog" aria-modal="false" :aria-label="`${title} 변경 내용`">
      <header class="gp-h">
        <span class="tag" :class="source.tone">{{ source.text }}</span>
        <span class="tag">{{ FILE_CODE_LABELS[git.diffFile.file.code] }}</span>
        <span class="gp-path mono" :title="title">{{ title }}</span>
        <template v-if="counts">
          <span v-if="counts.added > 0" class="plus">+{{ counts.added }}</span>
          <span v-if="counts.deleted > 0" class="minus">−{{ counts.deleted }}</span>
        </template>
        <span class="spacer"></span>
        <button ref="closeBtn" class="xbtn" type="button" aria-label="변경 내용 닫기" title="닫기 (Esc)" @click="git.closeDiff()"><X :size="16" aria-hidden="true" /></button>
      </header>
      <div class="gp-b">
        <GitDiffView :diff="git.diff" :loading="git.diffLoading" :error="git.diffError" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.gp-back { position: absolute; inset: 0; z-index: 5; display: flex; padding: 16px 20px; background: var(--scrim); }
.gp {
  flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  background: var(--panel); border: 1px solid var(--bd2); border-radius: var(--rc); box-shadow: var(--pop);
}
.gp-h { flex: none; height: 40px; display: flex; align-items: center; gap: 8px; padding: 0 8px 0 14px; border-bottom: 1px solid var(--bd); min-width: 0; }
.gp-path { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: var(--t1); user-select: text; }
.plus, .minus { flex: none; font: 500 11px/1 var(--mono); }
.plus { color: var(--run); }
.minus { color: var(--err); }
.xbtn { flex: none; width: 28px; height: 28px; display: grid; place-items: center; border-radius: var(--r); color: var(--t2); }
.xbtn:hover { background: var(--hover); color: var(--t1); }
.gp-b { flex: 1; min-height: 0; min-width: 0; }
</style>
