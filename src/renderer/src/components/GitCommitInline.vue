<script setup lang="ts">
import { computed } from 'vue'
import { shortHash } from '@shared/git'
import { useGit } from '@/stores/git'
import GitFileRow from './GitFileRow.vue'

/** 그래프에서 펼친 커밋의 내용: 메시지 전체, 작성자, 바뀐 파일 목록. 파일을 누르면 diff 패널이 뜬다. */
const git = useGit()

const subject = computed(() => git.detail?.message.split('\n')[0] ?? '')
const body = computed(() => git.detail?.message.split('\n').slice(1).join('\n').trim() ?? '')
const when = computed(() => {
  const d = git.detail
  if (!d) return ''
  const t = new Date(d.time)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`
})
const totals = computed(() => {
  let added = 0
  let deleted = 0
  for (const f of git.detail?.files ?? []) {
    added += f.added ?? 0
    deleted += f.deleted ?? 0
  }
  return { added, deleted }
})
function isOpen(path: string): boolean {
  const t = git.diffFile?.target
  return t?.kind === 'commit' && t.hash === git.detail?.hash && t.path === path
}
</script>

<template>
  <div class="gi">
    <p v-if="git.detailError" class="gi-msg err" role="alert">{{ git.detailError }}</p>
    <p v-else-if="!git.detail" class="gi-msg">커밋을 읽는 중…</p>
    <template v-else>
      <h3 class="subj">{{ subject }}</h3>
      <pre v-if="body" class="body">{{ body }}</pre>
      <dl class="kv">
        <dt>작성자</dt><dd>{{ git.detail.author }} <span class="dim">&lt;{{ git.detail.email }}&gt;</span></dd>
        <dt>시각</dt><dd>{{ when }}</dd>
        <dt>커밋</dt><dd class="mono">{{ git.detail.hash }}</dd>
        <template v-if="git.detail.parents.length > 0">
          <dt>부모</dt>
          <dd class="mono">
            <button v-for="p in git.detail.parents" :key="p" class="plink" type="button" :title="`${p} 커밋 보기`" @click="git.revealCommit(p)">{{ shortHash(p) }}</button>
            <span v-if="git.detail.parents.length > 1" class="dim ui">머지 커밋 · 첫 부모와 비교</span>
          </dd>
        </template>
      </dl>
      <div class="files-h">
        바뀐 파일 <b>{{ git.detail.files.length }}</b>
        <span v-if="totals.added > 0" class="plus">+{{ totals.added }}</span>
        <span v-if="totals.deleted > 0" class="minus">−{{ totals.deleted }}</span>
        <span v-if="git.detail.filesTruncated" class="dim">· 너무 많아 일부만 보여 줍니다</span>
        <span v-if="git.detail.files.length > 0" class="dim tip">파일을 누르면 변경 내용을 봅니다</span>
      </div>
      <div class="files-b">
        <p v-if="git.detail.files.length === 0" class="dim none">바뀐 파일이 없습니다.</p>
        <GitFileRow v-for="f in git.detail.files" :key="f.path" :file="f" :selected="isOpen(f.path)" @open="git.openCommitFile(f)" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.gi { min-width: 0; padding: 8px 14px 10px; border-radius: var(--r); background: var(--panel); border: 1px solid var(--bd); }
.gi-msg { color: var(--t3); font-size: var(--fss); }
.gi-msg.err { color: var(--err); white-space: pre-wrap; user-select: text; }
.subj { font-size: 14px; font-weight: 600; line-height: 1.45; user-select: text; word-break: break-word; }
.body { margin-top: 6px; font: inherit; color: var(--t2); white-space: pre-wrap; user-select: text; word-break: break-word; max-height: 180px; overflow: auto; }
.kv { display: grid; grid-template-columns: 52px 1fr; gap: 3px 10px; margin-top: 8px; font-size: var(--fss); }
.kv dt { color: var(--t3); }
.kv dd { min-width: 0; user-select: text; word-break: break-all; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.kv dd.mono { font-size: 12px; }
.dim { color: var(--t3); }
.ui { font-family: var(--ui); }
.plink { font: inherit; color: var(--ac); text-decoration: underline; text-underline-offset: 2px; }
.files-h { display: flex; align-items: center; gap: 8px; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--bd); font-size: var(--fss); color: var(--t2); }
.files-h b { color: var(--t1); font-weight: 600; margin-left: -4px; }
.files-h .plus, .files-h .minus { font: 500 11px/1 var(--mono); }
.files-h .tip { margin-left: auto; font-size: 11px; }
.plus { color: var(--run); }
.minus { color: var(--err); }
.files-b { margin: 4px -8px 0; max-height: 240px; overflow: auto; }
.files-b :deep(.fmain) { padding-left: 8px; }
.files-b :deep(.frow) { border-radius: var(--rt); padding-right: 8px; }
.none { padding: 4px 8px; font-size: var(--fss); }
</style>
