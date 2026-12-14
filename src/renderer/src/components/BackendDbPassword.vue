<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { Eye, EyeOff } from 'lucide-vue-next'
import { DEFAULT_DB_ENV_NAME } from '@shared/settings'
import { useSettings } from '@/stores/settings'

/**
 * 현황 탭 백엔드 카드의 "DB 비밀번호" 줄. 값은 입력 중에만 이 컴포넌트에 있고, 저장하면 바로 메인으로 보내고 비운다.
 * 저장된 값은 화면으로 돌아오지 않는다(저장 여부만 안다).
 */
const props = defineProps<{
  /** 백엔드가 떠 있는지(저장 뒤 "백엔드 다시 시작" 버튼을 보일지) */
  alive: boolean
  /** 서버 시작·종료 중이거나 전환 중이면 true */
  busy: boolean
}>()
const emit = defineEmits<{ restart: [] }>()

const settings = useSettings()
const hasPassword = computed(() => settings.data?.backendDb.hasPassword ?? false)
const envName = computed(() => settings.data?.backendDb.envName || DEFAULT_DB_ENV_NAME)

const editing = ref(false)
const value = ref('')
const reveal = ref(false)
const saving = ref(false)
const error = ref('')
/** 방금 저장·지움을 마쳤으면 true("다음에 백엔드를 시작할 때부터 적용" 안내) */
const changed = ref(false)
const input = ref<HTMLInputElement | null>(null)

function reset(): void {
  value.value = ''
  reveal.value = false
}

async function open(): Promise<void> {
  reset()
  error.value = ''
  changed.value = false
  editing.value = true
  await nextTick()
  input.value?.focus()
}

function cancel(): void {
  reset()
  error.value = ''
  editing.value = false
}

async function save(plain: string): Promise<void> {
  if (saving.value) return
  saving.value = true
  try {
    const err = await settings.setBackendDbPassword(plain)
    error.value = err
    if (err === '') {
      reset()
      editing.value = false
      changed.value = true
    }
  } catch (e: unknown) {
    console.error('DB 비밀번호를 저장하지 못했습니다', e instanceof Error ? e.name : typeof e)
    error.value = 'DB 비밀번호를 저장하지 못했습니다. 다시 시도해 주세요.'
  } finally {
    saving.value = false
  }
}

function onEnter(e: KeyboardEvent): void {
  if (e.isComposing || value.value === '') return
  void save(value.value)
}

function restart(): void {
  changed.value = false
  emit('restart')
}

// 화면을 떠나면 입력 중이던 값을 남기지 않는다
onBeforeUnmount(reset)
</script>

<template>
  <div class="dbpw" :aria-label="`DB 비밀번호(${envName})`" role="group">
    <div v-if="editing" class="row">
      <div class="field">
        <input
          ref="input"
          v-model="value"
          class="in"
          :type="reveal ? 'text' : 'password'"
          autocomplete="new-password"
          spellcheck="false"
          aria-label="새 DB 비밀번호"
          :placeholder="hasPassword ? '새 비밀번호' : '비밀번호'"
          @keydown.enter="onEnter"
          @keydown.esc.stop="cancel"
        />
        <button
          class="eye"
          type="button"
          :disabled="value === ''"
          :aria-label="reveal ? '입력한 값 숨기기' : '입력한 값 보기'"
          :aria-pressed="reveal"
          :title="reveal ? '숨기기' : '보기'"
          @click="reveal = !reveal"
        >
          <EyeOff v-if="reveal" :size="14" aria-hidden="true" />
          <Eye v-else :size="14" aria-hidden="true" />
        </button>
      </div>
      <button class="btn" type="button" :disabled="value === '' || saving" @click="save(value)">저장</button>
      <button v-if="hasPassword" class="btn danger" type="button" :disabled="saving" @click="save('')">지우기</button>
      <button class="btn ghost" type="button" :disabled="saving" @click="cancel">취소</button>
    </div>
    <div v-else class="row">
      <button class="btn" type="button" @click="open">변경</button>
    </div>
    <p v-if="error" class="msg err" role="alert">{{ error }}</p>
    <div v-else-if="changed" class="msg note" role="status">
      <span>다음에 백엔드를 시작할 때부터 적용됩니다.</span>
      <button v-if="props.alive" class="btn" type="button" :disabled="props.busy" @click="restart">백엔드 다시 시작</button>
    </div>
  </div>
</template>

<style scoped>
/* 카드의 .kv 값 칸(90px + 간격 12px + 여백 16px)에 맞춰 들여 쓴다 */
.dbpw { padding: 0 16px 12px 118px; }
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.field { position: relative; display: flex; align-items: center; flex: 1; min-width: 180px; max-width: 320px; }
.in {
  width: 100%; height: var(--btnh); padding: 0 34px 0 10px; border: 1px solid var(--bd2); border-radius: var(--r);
  background: transparent; color: var(--t1); font-size: var(--fs); transition: background-color 120ms ease-out;
}
.in:hover { background: var(--hover); }
.in::placeholder { color: var(--t3); }
.eye {
  position: absolute; right: 4px; display: grid; place-items: center; width: 26px; height: 26px;
  border-radius: var(--r); color: var(--t2);
}
.eye:hover:not(:disabled) { background: var(--hover); }
.eye:disabled { color: var(--t3); cursor: not-allowed; }
.msg { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: var(--fss); flex-wrap: wrap; }
.msg.err { color: var(--err); }
.msg.note { color: var(--t2); }
</style>
