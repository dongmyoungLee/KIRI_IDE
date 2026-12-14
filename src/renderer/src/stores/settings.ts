import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { PublicSettings, SettingsPatch } from '@shared/ipc'

export const useSettings = defineStore('settings', () => {
  const data = ref<PublicSettings | null>(null)
  const systemDark = ref(true)
  const error = ref('')

  const resolvedTheme = computed<'dark' | 'light'>(() => {
    const mode = data.value?.theme ?? 'system'
    return mode === 'system' ? (systemDark.value ? 'dark' : 'light') : mode
  })

  async function init(): Promise<void> {
    try {
      data.value = await window.api.getSettings()
      systemDark.value = await window.api.isSystemDark()
      window.api.onSystemDarkChanged((dark) => { systemDark.value = dark })
    } catch (e: unknown) {
      console.error(e)
      error.value = '설정을 불러오지 못했습니다. 앱을 다시 시작해 주세요.'
    }
  }

  async function update(patch: SettingsPatch): Promise<void> {
    try {
      data.value = await window.api.updateSettings(patch)
      error.value = ''
    } catch (e: unknown) {
      console.error(e)
      error.value = '설정을 저장하지 못했습니다. 다시 시도해 주세요.'
    }
  }

  /** 비밀번호 원문은 저장소에 남기지 않고 메인 프로세스로만 보낸다. 성공 여부를 돌려준다. */
  async function setMysqlPassword(plain: string): Promise<boolean> {
    try {
      data.value = await window.api.setMysqlPassword(plain)
      error.value = ''
      return true
    } catch (e: unknown) {
      console.error(e)
      error.value = '비밀번호를 저장하지 못했습니다. 다시 시도해 주세요.'
      return false
    }
  }

  /**
   * 백엔드 DB 비밀번호. 원문은 저장소에 남기지 않고 메인 프로세스로만 보낸다('' 이면 지운다).
   * 실패 문구를 돌려준다(성공하면 ''). 문구에는 값을 담지 않는다.
   */
  async function setBackendDbPassword(plain: string): Promise<string> {
    try {
      data.value = await window.api.setBackendDbPassword(plain)
      return ''
    } catch (e: unknown) {
      console.error('DB 비밀번호를 저장하지 못했습니다', e instanceof Error ? e.name : typeof e)
      return 'DB 비밀번호를 저장하지 못했습니다. 다시 시도해 주세요.'
    }
  }

  return { data, error, resolvedTheme, init, update, setMysqlPassword, setBackendDbPassword }
})
