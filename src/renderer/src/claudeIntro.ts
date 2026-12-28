/** 인트로는 앱을 켠 뒤 처음 여는 Claude 탭 하나에만 보여 준다 */
let played = false

/** 아직 안 보여 줬으면 true 를 돌려주고 보여 준 것으로 표시한다 */
export function claimClaudeIntro(): boolean {
  if (played) return false
  played = true
  return true
}

/** 테스트용: 다시 보여 줄 수 있게 되돌린다 */
export function resetClaudeIntro(): void {
  played = false
}
