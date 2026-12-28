/**
 * Claude Code 가 "내가 입력한 말" 블록에 까는 배경색을 눈에 띄는 색으로 바꿔 그린다.
 * Claude Code 는 그 배경을 정해진 24비트 색으로 보내는데(어두운 테마: 55,55,55), 터미널 바탕과 거의 같아 응답과 구분이 안 된다.
 * 출력 문자열에서 그 색 지정(SGR 48;2;r;g;b)만 찾아 바꾸고, 그 밖의 출력은 건드리지 않는다.
 */
/** to: 바꿀 24비트 색("r;g;b"). index 가 있으면 대신 256색 팔레트 번호로 바꾼다(테마에서 반투명 색을 줄 수 있다) */
export interface RecolorRule { from: string; to: string; index?: number }

/** Claude Code 의 입력 블록 배경(평소·마우스 올림)과 바꿔 그릴 색의 CSS 변수 */
export const USER_BLOCK_VARS: { from: string; name: string }[] = [
  { from: '55;55;55', name: '--cc-user-dark' },
  { from: '70;70;70', name: '--cc-user-dark-hover' },
  { from: '240;240;240', name: '--cc-user-light' },
  { from: '220;220;220', name: '--cc-user-light' },
  { from: '252;252;252', name: '--cc-user-light-hover' },
  { from: '232;232;232', name: '--cc-user-light-hover' }
]

/** "#1E3A5F" → "30;58;95". 모양이 다르면 '' */
export function hexToSgr(hex: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim())
  return m ? `${parseInt(m[1], 16)};${parseInt(m[2], 16)};${parseInt(m[3], 16)}` : ''
}

/** 화면의 CSS 변수에서 바꿀 색을 읽어 규칙을 만든다. 값이 없는 것은 뺀다. */
export function readRecolorRules(root: HTMLElement = document.documentElement): RecolorRule[] {
  const css = getComputedStyle(root)
  const rules: RecolorRule[] = []
  for (const v of USER_BLOCK_VARS) {
    const to = hexToSgr(css.getPropertyValue(v.name))
    if (to !== '') rules.push({ from: v.from, to })
  }
  return rules
}

const BG_RE = /(\x1b\[(?:[0-9;]*;)?48;2;)(\d{1,3};\d{1,3};\d{1,3})(?=[;m])/g

/** 출력에서 배경색 지정이 규칙의 from 과 같으면 to 로 바꾼다 */
export function recolor(data: string, rules: RecolorRule[]): string {
  if (rules.length === 0 || !data.includes('48;2;')) return data
  return data.replace(BG_RE, (all: string, head: string, rgb: string) => {
    const rule = rules.find((r) => r.from === rgb)
    if (!rule) return all
    // head 는 "…48;2;" 로 끝난다. 팔레트 번호면 "…48;5;번호" 로 바꾼다
    return rule.index !== undefined ? `${head.slice(0, -2)}5;${rule.index}` : head + rule.to
  })
}
