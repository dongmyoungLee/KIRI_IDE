<script setup lang="ts">
import type { FileDiff } from '@shared/gitDiff'

defineProps<{ diff: FileDiff | null; loading: boolean; error: string }>()

const SIGNS: Record<string, string> = { add: '+', del: '−', ctx: '', hunk: '', meta: '' }
</script>

<template>
  <div class="dv">
    <p v-if="error" class="dv-msg err" role="alert">{{ error }}</p>
    <p v-else-if="loading && !diff" class="dv-msg">변경 내용을 읽는 중…</p>
    <p v-else-if="!diff" class="dv-msg">파일을 고르면 변경 내용을 보여 줍니다.</p>
    <p v-else-if="diff.binary" class="dv-msg"><span class="tag">바이너리</span> 바이너리 파일이라 내용을 보여 줄 수 없습니다.</p>
    <p v-else-if="diff.lines.length === 0" class="dv-msg">내용이 바뀐 줄이 없습니다(이름·권한만 바뀌었거나 빈 파일).</p>
    <template v-else>
      <div class="dv-scroll" tabindex="0" aria-label="변경 내용">
        <table class="dv-table">
          <tbody>
            <tr v-for="(l, i) in diff.lines" :key="i" :class="l.kind">
              <template v-if="l.kind === 'hunk' || l.kind === 'meta'">
                <td class="no" colspan="3"></td>
                <td class="tx">{{ l.text }}</td>
              </template>
              <template v-else>
                <td class="no">{{ l.oldNo ?? '' }}</td>
                <td class="no">{{ l.newNo ?? '' }}</td>
                <td class="sg" :aria-label="l.kind === 'add' ? '추가' : l.kind === 'del' ? '삭제' : undefined">{{ SIGNS[l.kind] }}</td>
                <td class="tx">{{ l.text }}</td>
              </template>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="diff.truncated" class="dv-cut" role="status">너무 커서 앞부분 {{ diff.lines.length.toLocaleString() }}줄만 보여 줍니다. 나머지는 잘렸습니다.</p>
    </template>
  </div>
</template>

<style scoped>
.dv { display: flex; flex-direction: column; min-height: 0; min-width: 0; height: 100%; background: var(--log); }
.dv-msg { padding: 20px 16px; color: var(--t3); display: flex; align-items: center; gap: 8px; }
.dv-msg.err { color: var(--err); white-space: pre-wrap; user-select: text; }
.dv-scroll { flex: 1; min-height: 0; overflow: auto; }
.dv-scroll:focus-visible { outline-offset: -2px; }
.dv-table { border-collapse: collapse; min-width: 100%; font: 400 12px/20px var(--mono); user-select: text; }
.dv-table td { padding: 0; white-space: pre; vertical-align: top; }
.no {
  width: 1%; min-width: 44px; padding: 0 8px !important; text-align: right; color: var(--t3); user-select: none;
  font-variant-numeric: tabular-nums;
}
.sg { width: 18px; text-align: center; user-select: none; font-weight: 600; color: var(--t3); }
.tx { padding-right: 16px !important; color: var(--t1); tab-size: 4; }
tr.add { background: var(--ti-run); }
tr.add .sg { color: var(--run); }
tr.del { background: var(--ti-err); }
tr.del .sg { color: var(--err); }
tr.hunk { background: var(--ti-info); }
tr.hunk .tx { color: var(--info); }
tr.meta .tx { color: var(--t3); font-style: italic; font-family: var(--ui); }
.dv-cut {
  flex: none; padding: 6px 16px; border-top: 1px solid var(--bd); background: var(--ti-warn); color: var(--warn); font-size: var(--fss);
}
</style>
