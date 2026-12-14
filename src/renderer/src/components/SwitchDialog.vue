<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { importBandText } from '@shared/dumpImport'
import { useDumps } from '@/stores/dumps'
import { TriangleAlert } from 'lucide-vue-next'
import { serviceLabel } from '@shared/server'
import { errorText } from '@shared/errorText'
import { withRo, type DbSource, type RepoPreview, type SwitchMode, type SwitchPreview } from '@shared/switch'
import BaseDialog from './BaseDialog.vue'
import { useSwitch } from '@/stores/switch'
import { useFiles } from '@/stores/files'
import { useSettings } from '@/stores/settings'

/** 전환 확인 창(design.md 7.1). DB 만 다시 넣기와 작업본 저장의 확인도 이 창이 맡는다. */
const props = defineProps<{ mode: SwitchMode; target: string }>()
const emit = defineEmits<{ close: [] }>()

const sw = useSwitch()
const files = useFiles()
const settings = useSettings()
const dumps = useDumps()

const preview = ref<SwitchPreview | null>(null)
const loadError = ref('')
const startError = ref('')
const starting = ref(false)
const saveWork = ref(false)
/** IP 모두 허용. 마지막으로 고른 값을 기억해 둔다(설정 switchPrefs) */
const allowAllIps = ref(settings.data?.switchPrefs.allowAllIps ?? true)
/** DB 를 넣는 동작에서만 고를 수 있다(DB 를 교체하지 않는 전환에서는 숨긴다) */
const canAllowIps = computed(() => props.mode === 'dbOnly' || (props.mode === 'switch' && !skipDb.value))
const source = ref<DbSource>('original')
const okBtn = ref<HTMLButtonElement | null>(null)

const from = computed(() => preview.value?.from ?? '')
const hasWork = computed(() => (preview.value?.work.sqlCount ?? 0) > 0)
const hasDump = computed(() => (preview.value?.dump.sqlCount ?? 0) > 0)
/** 덤프가 없거나 도구가 설정되지 않아 DB 를 바꿀 수 없으면 DB 는 그대로 두고 전환한다(사용자가 고르는 건너뛰기는 없다) */
const dbBlocked = computed(() => preview.value?.dbBlocked ?? '')
const skipDb = computed(() => props.mode === 'switch' && dbBlocked.value !== '')

const title = computed(() => {
  if (props.mode === 'dbOnly') return `${props.target} DB 다시 넣기`
  if (props.mode === 'dbSave') return '현재 DB 를 작업본으로 저장'
  return `${withRo(props.target)} 전환`
})
const confirmLabel = computed(() => (props.mode === 'switch' ? '전환' : props.mode === 'dbOnly' ? 'DB 교체' : '저장'))
const allowed = computed(() => preview.value?.allowed === true)

function fmtTime(ms: number): string {
  if (ms <= 0) return ''
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
const workLabel = computed(() => {
  const w = preview.value?.work
  return w && w.sqlCount > 0 ? `작업본 (${fmtTime(w.savedAt)} 저장, .sql ${w.sqlCount}개)` : '작업본 (없음)'
})
const dumpLabel = computed(() => `원본 덤프 (.sql ${preview.value?.dump.sqlCount ?? 0}개)`)
const sourcePath = computed(() => (source.value === 'work' ? preview.value?.work.path : preview.value?.dump.path) ?? '')

function repoName(r: RepoPreview): string {
  return r.services.map(serviceLabel).join('·')
}
function branchText(r: RepoPreview): string {
  if (r.current === r.branch) return `${r.branch} (그대로)`
  return `${r.current === '' ? '(분리된 HEAD)' : r.current ?? '?'} → ${r.branch}`
}

/** 경고 줄: 종료될 터미널, 보관될 수정 파일 */
const warnings = computed(() => {
  const pv = preview.value
  const out: string[] = []
  if (!pv || props.mode !== 'switch') return out
  if (pv.terminals > 0) out.push(`실행 중인 터미널 ${pv.terminals}개를 멈춥니다. Claude 대화는 남아 탭을 다시 열면 이어집니다`)
  // 브랜치가 바뀌면 파일 탭에서 고치던 파일이 디스크와 달라질 수 있다(수정한 내용은 탭에 남는다)
  if (files.dirtyTotal > 0) out.push(`파일 탭에 저장 안 한 파일 ${files.dirtyTotal}개가 있습니다. 전환 중에는 저장할 수 없습니다`)
  const byOwner = new Map<string, number>()
  for (const r of pv.repos) if (r.dirty > 0) byOwner.set(r.stashAs, (byOwner.get(r.stashAs) ?? 0) + r.dirty)
  for (const [owner, n] of byOwner) out.push(`수정된 파일 ${n}개를 ${owner === '' ? '(없음)' : owner} 이름으로 보관합니다`)
  return out
})
const restoreNote = computed(() => {
  const repos = preview.value?.repos.filter((r) => r.hasStash) ?? []
  return repos.length > 0 ? `${props.target} 이름으로 보관해 둔 수정사항을 다시 꺼냅니다(${repos.map(repoName).join(', ')}).` : ''
})

// ── 원본 덤프 가져오기 상태 ──
const importBand = computed(() => dumps.bandFor(props.target))
const importing = computed(() => importBand.value?.phase === 'running')
/** 덤프 줄 아래에 붙이는 원본 상태 한 줄. 없으면 '' */
const sourceNote = computed(() => {
  const d = preview.value?.dump
  if (!d || !d.custom || d.path === '') return ''
  if (d.sourceState === 'unreachable') return d.importedAt > 0 ? `원본에 연결할 수 없음(마지막 가져오기: ${fmtTime(d.importedAt)}) · 로컬 사본을 씁니다` : '원본에 연결할 수 없음'
  if (d.needsImport && d.sqlCount > 0) return '원본에서 가져온 기록이 없습니다'
  if (d.sourceState === 'changed') return '원본 덤프가 바뀌었습니다'
  return ''
})
const canReimport = computed(() => {
  const d = preview.value?.dump
  return !!d && d.custom && d.path !== '' && (d.sourceState === 'changed' || (d.needsImport && d.sourceState === 'ok')) && !importing.value
})
async function reimport(): Promise<void> {
  await dumps.start(props.target)
  if (dumps.error !== '') startError.value = dumps.error
  else void load()
}
// 가져오기가 끝나면 확인 내용을 다시 읽는다(막혀 있던 전환을 이어서 할 수 있다)
watch(() => importBand.value?.phase, (now, before) => { if (before === 'running' && now !== 'running') void load() })

async function load(): Promise<void> {
  try {
    const pv = await window.api.switchPreview(props.mode, props.target)
    preview.value = pv
    // 작업본이 있으면 작업본이 기본, 원본이 비어 있으면 작업본만 고를 수 있다
    source.value = pv.work.sqlCount > 0 ? 'work' : 'original'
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
    const allow = canAllowIps.value && allowAllIps.value
    // 고른 값을 기억한다(DB 를 넣지 않는 창에서는 체크박스가 없으므로 기억도 바꾸지 않는다)
    if (canAllowIps.value && settings.data && settings.data.switchPrefs.allowAllIps !== allowAllIps.value) {
      void settings.update({ switchPrefs: { allowAllIps: allowAllIps.value } })
    }
    await sw.start(props.mode, props.target, {
      saveWork: from.value !== '' && saveWork.value, skipDb: skipDb.value, dbSource: source.value, allowAllIps: allow
    })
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
  <BaseDialog :open="true" :title="title" :width="520" top="14%" @update:open="emit('close')">
    <form class="sd" @submit.prevent="submit">
      <p v-if="loadError" class="deny" role="alert">{{ loadError }}</p>
      <p v-else-if="!preview" class="dim">확인하는 중…</p>

      <template v-else>
        <p v-if="mode === 'switch'" class="route"><span :class="{ dim: from === '' }">{{ from === '' ? '현재 없음' : from }}</span><span class="arrow" aria-hidden="true">→</span><b>{{ preview.to }}</b></p>

        <p v-if="!preview.allowed && importing && importBand" class="info">{{ importBandText(importBand) }} · 끝나면 이어서 진행할 수 있습니다.</p>
        <p v-else-if="!preview.allowed" class="deny" role="alert"><TriangleAlert :size="14" aria-hidden="true" /><span>{{ preview.reason }}</span></p>

        <template v-else-if="mode === 'dbSave'">
          <p class="lead">현재 DB({{ preview.database }})를 {{ preview.to }}의 작업본으로 저장합니다. 이전 작업본은 새 것으로 바뀝니다.</p>
          <p class="path mono">{{ preview.work.path }}</p>
        </template>

        <template v-else>
          <dl class="sum">
            <template v-if="mode === 'switch'">
              <dt>브랜치</dt>
              <dd>
                <div v-for="r in preview.repos" :key="r.path" class="ln"><span class="k">{{ repoName(r) }}</span><span class="mono">{{ branchText(r) }}</span></div>
              </dd>
            </template>
            <dt>DB</dt>
            <dd>
              <template v-if="skipDb">
                <div class="ln dim">교체하지 않음<template v-if="preview.database !== ''"> ({{ preview.database }} 그대로)</template></div>
              </template>
              <template v-else>
                <div class="ln"><span class="k">{{ preview.database }}</span><span>테이블을 모두 지우고 아래 덤프를 넣습니다</span></div>
                <div class="pick" role="radiogroup" aria-label="넣을 덤프">
                  <label class="rad"><input v-model="source" type="radio" name="sd-src" value="original" :disabled="!hasDump" /><span>{{ dumpLabel }}</span></label>
                  <label class="rad"><input v-model="source" type="radio" name="sd-src" value="work" :disabled="!hasWork" /><span>{{ workLabel }}</span></label>
                </div>
                <div class="ln path mono">{{ sourcePath }}</div>
                <div v-if="sourceNote !== ''" class="ln src-note">
                  <span>{{ sourceNote }}</span>
                  <button v-if="canReimport" class="btn ghost src-btn" type="button" @click="reimport">다시 가져오기</button>
                </div>
              </template>
            </dd>
            <template v-if="mode === 'switch'">
              <dt>시작</dt>
              <dd>
                <div v-for="c in preview.commands" :key="c.service" class="ln"><span class="k">{{ serviceLabel(c.service) }}</span><span class="mono">{{ c.command }}</span></div>
              </dd>
            </template>
          </dl>

          <p v-if="restoreNote" class="info">{{ restoreNote }}</p>

          <div v-if="mode === 'switch' || canAllowIps" class="opts">
            <label v-if="mode === 'switch' && from !== ''" class="opt">
              <input v-model="saveWork" class="cbx" type="checkbox" />
              <span>현재 DB 를 {{ from }}의 작업본으로 저장하고 넘어가기</span>
            </label>
            <label v-if="canAllowIps" class="opt">
              <input v-model="allowAllIps" class="cbx" type="checkbox" />
              <span>IP 모두 허용</span>
            </label>
            <small v-if="mode === 'switch' && dbBlocked !== ''" class="why">DB 는 교체하지 않습니다. {{ dbBlocked }}</small>
          </div>

          <ul v-if="warnings.length > 0" class="warns">
            <li v-for="w in warnings" :key="w"><TriangleAlert :size="14" aria-hidden="true" /><span>{{ w }}</span></li>
          </ul>
        </template>
      </template>

      <p v-if="startError" class="deny" role="alert">{{ startError }}</p>

      <div class="btns">
        <button class="btn" type="button" @click="emit('close')">취소</button>
        <button ref="okBtn" class="btn pri" type="submit" :disabled="!allowed || starting" :title="allowed ? 'Enter' : preview?.reason ?? ''">{{ confirmLabel }}</button>
      </div>
    </form>
  </BaseDialog>
</template>

<style scoped>
.sd { padding: 12px 24px 20px; display: flex; flex-direction: column; gap: 12px; overflow: auto; min-height: 0; }
.route { display: flex; align-items: center; gap: 10px; font-size: 15px; }
.route b { font-weight: 600; }
.arrow { color: var(--t3); }
.dim { color: var(--t3); }
.lead { color: var(--t2); line-height: 1.65; }
.sum { display: grid; grid-template-columns: 56px 1fr; gap: 10px 12px; padding: 12px; border: 1px solid var(--bd); border-radius: var(--r); }
.sum dt { color: var(--t3); font-size: var(--fss); line-height: 20px; }
.sum dd { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.ln { display: flex; gap: 8px; align-items: baseline; min-width: 0; line-height: 20px; }
.ln .k { color: var(--t2); flex: none; min-width: 64px; }
.ln .mono, .path { font-size: 12px; overflow-wrap: anywhere; user-select: text; }
.path { color: var(--t3); }
.pick { display: flex; flex-direction: column; gap: 2px; margin: 2px 0; }
.rad { display: flex; align-items: center; gap: 8px; min-height: 24px; cursor: pointer; }
.rad input { accent-color: var(--ac); margin: 0; width: 14px; height: 14px; }
.rad:has(input:disabled) { color: var(--t3); cursor: not-allowed; }
.info { font-size: var(--fss); color: var(--info); background: var(--ti-info); padding: 8px 12px; border-radius: var(--r); line-height: 1.55; }
.opts { display: flex; flex-direction: column; gap: 6px; }
.opt { display: flex; align-items: center; gap: 10px; min-height: 24px; cursor: pointer; }
.opt.forced { cursor: default; color: var(--t2); }
.why { color: var(--warn); font-size: var(--fss); margin-left: 26px; line-height: 1.5; overflow-wrap: anywhere; user-select: text; }
.why.note { color: var(--t3); margin-top: -4px; }
.warns { list-style: none; padding: 8px 12px; display: flex; flex-direction: column; gap: 4px; background: var(--ti-warn); color: var(--warn); border-radius: var(--r); font-size: var(--fss); }
.warns li { display: flex; gap: 8px; align-items: center; line-height: 1.55; }
.deny { display: flex; gap: 8px; align-items: flex-start; padding: 8px 12px; border-radius: var(--r); background: var(--ti-err); color: var(--err); font-size: var(--fss); line-height: 1.55; user-select: text; overflow-wrap: anywhere; white-space: pre-wrap; }
.deny svg { flex: none; margin-top: 2px; }
.btns { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
.src-note { color: var(--warn); font-size: var(--fss); align-items: center; }
.src-btn { height: 22px; padding: 0 8px; font-size: var(--fss); }
</style>
