import { ref } from 'vue'
import type { ServiceId } from '@shared/server'

/** 하단 패널의 로그 탭 */
export type LogTab = 'fe' | 'be'

/** 하단 패널에서 보고 있는 로그 탭(현황 카드의 "로그 확인"이 바꾼다) */
export const logTab = ref<LogTab>('fe')

/** 로그를 보여 달라는 요청 횟수. App 이 지켜보다가 접힌 하단 패널을 펼친다 */
export const logRevealCount = ref(0)

/** 그 서비스의 로그 탭으로 바꾸고 하단 패널을 펼치게 한다 */
export function showLog(service: ServiceId): void {
  logTab.value = service === 'frontend' ? 'fe' : 'be'
  logRevealCount.value++
}
