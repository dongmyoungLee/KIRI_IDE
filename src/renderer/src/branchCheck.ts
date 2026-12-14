import type { ClientProfile } from '@shared/client'

/**
 * 등록된 브랜치와 실제 브랜치가 다른 저장소를 찾아 문구로 돌려준다(업체를 등록만 하고 전환하지 않았거나, 다른 업체로 전환해 둔 경우).
 * 다르지 않거나 확인할 수 없으면 빈 문자열. 새 터미널을 열 때와 대기 중인 Claude 탭을 이어 열 때 같은 규칙으로 쓴다.
 */
export async function branchMismatchText(profile: ClientProfile | null): Promise<string> {
  if (!profile) return ''
  const parts: string[] = []
  for (const w of ['backend', 'frontend'] as const) {
    const side = profile[w]
    const path = side?.path.trim() ?? ''
    const want = side?.branch.trim() ?? ''
    if (path === '' || want === '') continue
    try {
      const now = await window.api.currentBranch(path)
      if (now !== null && now !== '' && now !== want) parts.push(`${w === 'backend' ? '백엔드' : '프론트엔드'} 저장소가 지금 ${now} 브랜치입니다(이 업체는 ${want})`)
    } catch (e: unknown) {
      console.error('현재 브랜치를 확인하지 못했습니다', e)
    }
  }
  return parts.join(', ')
}
