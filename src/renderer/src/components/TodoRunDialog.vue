<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { TriangleAlert } from 'lucide-vue-next'
import { errorText } from '@shared/errorText'
import type { TodoRunPreview } from '@shared/todo'
import BaseDialog from './BaseDialog.vue'
import { useTodos } from '@/stores/todos'
import { useFiles } from '@/stores/files'

/** 할 일 실행 시작 확인 창: 무엇을 몇 개, 어떤 순서로, 어떤 명령으로 실행하는지와 전환·DB 교체 여부를 보여 준다 */
const props = defineProps<{ ids: string[] | null }>()
const emit = defineEmits<{ close: [] }>()

const todos = useTodos()
const files = useFiles()

const preview = ref<TodoRunPreview | null>(null)
const loadError = ref('')
const startError = ref('')
const starting = ref(false)
const okBtn = ref<HTMLButtonElement | null>(null)

const allowed = computed(() => preview.value?.allowed === true)

/** 경고 줄: 권한 확인 없이 실행, 종료될 터미널, 저장 안 한 파일 */
const warnings = computed(() => {
  const pv = preview.value
  const out: string[] = []
  if (!pv) return out
  if (pv.skipsPermissions) out.push('권한 확인 없이 실행합니다. Claude Code 가 파일 수정과 명령 실행을 묻지 않고 합니다')
  if (pv.switches > 0) {
    out.push(pv.terminals > 0
      ? `업체를 전환할 때 떠나는 업체의 열린 터미널을 멈춥니다(지금 실행 중 ${pv.terminals}개). Claude 대화는 남습니다`
      : '업체를 전환할 때 떠나는 업체의 열린 터미널을 멈춥니다. Claude 대화는 남습니다')
    out.push('전환할 때 커밋 안 된 수정사항은 업체 이름으로 보관되고, 그 업체로 돌아올 때 다시 꺼냅니다')
  }
  if (files.dirtyTotal > 0) out.push(`파일 탭에 저장 안 한 파일 ${files.dirtyTotal}개가 있습니다. 실행 중에는 저장할 수 없습니다`)
  out.push(...pv.warnings)
  return out
})

async function load(): Promise<void> {
  try {
    preview.value = await window.api.todoPreview(props.ids === null ? null : [...props.ids])
    await nextTick()
    okBtn.value?.focus()
  } catch (e: unknown) {
    console.error(e)
    loadError.value = errorText(e)
  }
}

async function submit(): Promise<void> {
  if (!allowed.value || starting.value) return
  starting.value = true
  startError.value = ''
  try {
    await todos.start(props.ids)
  } catch (e: unknown) {
    console.error(e)
    startError.value = errorText(e)
  } finally {
    starting.value = false
  }
}

onMounted(load)
</script>

<template>
  <BaseDialog :open="true" title="할 일 실행" :width="560" top="12%" @update:open="emit('close')">
    <form class="rd" @submit.prevent="submit">
      <p v-if="loadError" class="deny" role="alert">{{ loadError }}</p>
      <p v-else-if="!preview" class="dim">확인하는 중…</p>

      <template v-else>
        <p v-if="!preview.allowed" class="deny" role="alert"><TriangleAlert :size="14" aria-hidden="true" /><span>{{ preview.reason }}</span></p>

        <template v-else>
          <dl class="sum">
            <dt>항목</dt>
            <dd><div class="ln"><b>{{ preview.count }}개</b><span class="dim">목록 순서대로 실행합니다</span></div></dd>
            <dt>업체 순서</dt>
            <dd>
              <div class="ln route">
                <template v-for="(c, i) in preview.route" :key="`${i}:${c}`"><span v-if="i > 0" class="arrow" aria-hidden="true">→</span><b>{{ c }}</b></template>
              </div>
              <div class="ln dim">현재 업체: {{ preview.active === '' ? '없음' : preview.active }}</div>
            </dd>
            <dt>전환</dt>
            <dd>
              <div class="ln"><b>전환 {{ preview.switches }}회</b><span class="dim">{{ preview.switches === 0 ? '업체를 바꾸지 않습니다' : '브랜치 전환, 수정사항 보관·복원, 필요하면 npm install' }}</span></div>
              <div class="ln" :class="{ danger: preview.switchDb }"><span class="k">DB 교체</span><b>{{ preview.switchDb ? '함' : '안 함' }}</b><span v-if="preview.switchDb" class="dim">전환할 때마다 테이블을 모두 지우고 덤프를 다시 넣습니다(작업본 저장 포함)</span></div>
              <div class="ln"><span class="k">서버 시작</span><b>{{ preview.startServers ? '함' : '안 함' }}</b></div>
            </dd>
            <dt>명령</dt>
            <dd>
              <div class="ln cmd mono">{{ preview.command }}</div>
              <div class="ln dim">프롬프트는 명령줄이 아니라 표준 입력으로 넘깁니다</div>
            </dd>
            <dt>실패 시</dt>
            <dd>
              <div class="ln"><b>{{ preview.onFailure === 'skip' ? '건너뛰고 다음 항목으로' : '멈춤' }}</b><span class="dim">항목별 제한 시간 {{ preview.timeoutMin > 0 ? `${preview.timeoutMin}분` : '없음' }}</span></div>
            </dd>
          </dl>

          <ul v-if="warnings.length > 0" class="warns">
            <li v-for="w in warnings" :key="w"><TriangleAlert :size="14" aria-hidden="true" /><span>{{ w }}</span></li>
          </ul>
        </template>
      </template>

      <p v-if="startError" class="deny" role="alert">{{ startError }}</p>

      <div class="btns">
        <button class="btn" type="button" @click="emit('close')">취소</button>
        <button ref="okBtn" class="btn pri" type="submit" :disabled="!allowed || starting" :title="allowed ? 'Enter' : preview?.reason ?? ''">실행</button>
      </div>
    </form>
  </BaseDialog>
</template>

<style scoped>
.rd { padding: 12px 24px 20px; display: flex; flex-direction: column; gap: 12px; overflow: auto; min-height: 0; }
.dim { color: var(--t3); }
.sum { display: grid; grid-template-columns: 64px 1fr; gap: 10px 12px; padding: 12px; border: 1px solid var(--bd); border-radius: var(--r); }
.sum dt { color: var(--t3); font-size: var(--fss); line-height: 20px; }
.sum dd { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.ln { display: flex; gap: 8px; align-items: baseline; min-width: 0; line-height: 20px; flex-wrap: wrap; }
.ln b { font-weight: 600; }
.ln .k { color: var(--t2); flex: none; min-width: 64px; }
.ln.dim, .ln .dim { font-size: var(--fss); }
.ln.danger b { color: var(--err); }
.route { gap: 6px; }
.arrow { color: var(--t3); }
.cmd { font-size: 12px; overflow-wrap: anywhere; user-select: text; }
.warns { list-style: none; padding: 8px 12px; display: flex; flex-direction: column; gap: 4px; background: var(--ti-warn); color: var(--warn); border-radius: var(--r); font-size: var(--fss); }
.warns li { display: flex; gap: 8px; align-items: flex-start; line-height: 1.55; }
.warns svg { flex: none; margin-top: 2px; }
.deny { display: flex; gap: 8px; align-items: flex-start; padding: 8px 12px; border-radius: var(--r); background: var(--ti-err); color: var(--err); font-size: var(--fss); line-height: 1.55; user-select: text; overflow-wrap: anywhere; white-space: pre-wrap; }
.deny svg { flex: none; margin-top: 2px; }
.btns { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
</style>
