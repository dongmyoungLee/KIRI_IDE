<script setup lang="ts">
import { computed } from 'vue'
import {
  AutocompleteAnchor, AutocompleteContent, AutocompleteEmpty, AutocompleteInput, AutocompleteItem,
  AutocompletePortal, AutocompleteRoot, AutocompleteTrigger, AutocompleteViewport
} from 'reka-ui'
import { ChevronDown, RefreshCw } from 'lucide-vue-next'
import { isUnknownBranch, shownBranches, type BranchOption } from '@shared/branchList'

/**
 * 브랜치 고르기: 저장소에서 불러온 브랜치를 드롭다운으로 보여 주고, 입력란에 적으면 목록이 걸러진다.
 * 목록에 없는 이름도 그대로 쓸 수 있다. 목록이 없으면(폴더 없음·저장소 아님) 일반 입력란처럼 동작한다.
 */
const props = defineProps<{
  modelValue: string
  branches: BranchOption[]
  /** 브랜치를 불러오지 못한 이유. 비어 있지 않으면 아래에 보여 준다. */
  error?: string
  /** 목록이 없는 까닭 등 안내 한 줄(오류가 아님) */
  hint?: string
  /** 불러오는 중 */
  loading?: boolean
  /** 새로 고침 버튼을 쓸 수 있는지(폴더가 입력돼 있을 때) */
  canRefresh?: boolean
  id: string
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string]; refresh: [] }>()

const shown = computed<BranchOption[]>(() => shownBranches(props.branches, props.modelValue))
const hasList = computed(() => props.branches.length > 0)
const unknown = computed(() => isUnknownBranch(props.branches, props.modelValue))
</script>

<template>
  <div class="bp">
    <div class="bp-line">
      <AutocompleteRoot
        class="bp-root"
        :model-value="modelValue"
        :ignore-filter="true"
        :disabled="disabled"
        @update:model-value="emit('update:modelValue', $event)"
      >
        <AutocompleteAnchor class="bp-anchor">
          <AutocompleteInput :id="id" class="bp-in" :class="{ plain: !hasList }" type="text" placeholder="브랜치 이름" spellcheck="false" />
          <AutocompleteTrigger v-if="hasList" class="bp-btn" aria-label="브랜치 목록 열기" title="브랜치 목록">
            <ChevronDown :size="14" aria-hidden="true" />
          </AutocompleteTrigger>
        </AutocompleteAnchor>
        <AutocompletePortal v-if="hasList">
          <AutocompleteContent class="suggest bp-pop" position="popper" :side-offset="4" align="start">
            <AutocompleteViewport>
              <AutocompleteEmpty class="suggest-empty">일치하는 브랜치가 없습니다. 입력한 이름을 그대로 쓸 수 있습니다.</AutocompleteEmpty>
              <AutocompleteItem v-for="b in shown" :key="b.name" :value="b.name" class="suggest-item bp-item" :class="{ far: !b.local }">
                <span class="bp-nm">{{ b.name }}</span>
                <span v-if="b.current" class="bp-tag cur">현재</span>
                <span v-else-if="!b.local" class="bp-tag">원격</span>
              </AutocompleteItem>
            </AutocompleteViewport>
          </AutocompleteContent>
        </AutocompletePortal>
      </AutocompleteRoot>
      <button
        class="bp-re"
        type="button"
        :disabled="disabled || !canRefresh || loading"
        aria-label="브랜치 목록 새로 고침"
        title="브랜치 목록 새로 고침"
        @click="emit('refresh')"
      >
        <RefreshCw :size="13" :class="{ spin: loading }" aria-hidden="true" />
      </button>
    </div>
    <p v-if="error" class="bp-note warn">{{ error }}</p>
    <p v-else-if="unknown" class="bp-note">목록에 없는 브랜치</p>
    <p v-else-if="hint" class="bp-note">{{ hint }}</p>
  </div>
</template>

<style scoped>
.bp { min-width: 0; }
.bp-line { display: flex; gap: 4px; min-width: 0; }
.bp-root { flex: 1; min-width: 0; }
.bp-anchor { position: relative; display: block; }
.bp-in {
  width: 100%; height: 30px; padding: 0 30px 0 10px; border: 1px solid var(--bd2); border-radius: var(--r);
  background: transparent; font-family: var(--mono); font-size: 12px;
}
.bp-in.plain { padding-right: 10px; }
.bp-in:disabled { color: var(--t3); cursor: not-allowed; }
.bp-btn {
  position: absolute; right: 2px; top: 2px; width: 26px; height: 26px; display: grid; place-items: center;
  border-radius: var(--rt); color: var(--t2); transition: background-color 120ms ease-out;
}
.bp-btn:hover { background: var(--hover); }
.bp-btn:active { background: var(--press); }
.bp-re {
  width: 30px; height: 30px; flex: none; display: grid; place-items: center; border: 1px solid var(--bd2);
  border-radius: var(--r); color: var(--t2); transition: background-color 120ms ease-out;
}
.bp-re:hover:not(:disabled) { background: var(--hover); color: var(--t1); }
.bp-re:active:not(:disabled) { background: var(--press); }
.bp-re:disabled { color: var(--t3); cursor: not-allowed; }
.spin { animation: bp-spin 900ms linear infinite; }
@keyframes bp-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
.bp-note { margin-top: 4px; font-size: 12px; color: var(--t3); line-height: 1.5; user-select: text; }
.bp-note.warn { color: var(--warn); }
</style>

<!-- 목록은 포털로 body 아래에 그려지므로 scoped 가 닿지 않는다 -->
<style>
.bp-item { display: flex; align-items: center; gap: 8px; }
.bp-item .bp-nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bp-item.far .bp-nm { color: var(--t3); }
.bp-item .bp-tag { margin-left: auto; flex: none; font-family: var(--ui); font-size: 11px; color: var(--t3); }
.bp-item .bp-tag.cur { color: var(--run); font-weight: 600; }
</style>
