/*
 * 스킨 배경 그림을 만드는 작은 도구. 매번 같은 그림이 나오도록 고정된 난수열을 쓴다.
 * 스킨 색의 원천이라 색 값을 직접 둔다.
 */

/** 같은 seed 면 늘 같은 0~1 수열을 돌려주는 난수 */
export function seeded(seed: number): () => number {
  let s = seed % 2147483647
  if (s <= 0) s += 2147483646
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

/** SVG 문자열을 CSS background-image 값으로 */
export function svgUrl(svg: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

/**
 * 돌 블록 벽 무늬(64×64, 16px 블록 4×4). 블록마다 4px 픽셀 얼룩과 이음매를 그린다.
 * shades: 돌 색(밝은 것부터), seam: 이음매 색
 */
export function stoneTile(shades: string[], seam: string, seed = 7): string {
  const rnd = seeded(seed)
  const rects: string[] = []
  for (let by = 0; by < 4; by++) {
    for (let bx = 0; bx < 4; bx++) {
      const base = shades[Math.floor(rnd() * shades.length)]
      rects.push(`<rect x='${bx * 16}' y='${by * 16}' width='16' height='16' fill='${base}'/>`)
      for (let i = 0; i < 5; i++) {
        const c = shades[Math.floor(rnd() * shades.length)]
        rects.push(`<rect x='${bx * 16 + Math.floor(rnd() * 4) * 4}' y='${by * 16 + Math.floor(rnd() * 4) * 4}' width='4' height='4' fill='${c}'/>`)
      }
      // 블록 이음매: 오른쪽·아래 1px 어둡게, 왼쪽·위 1px 밝게
      rects.push(`<rect x='${bx * 16}' y='${by * 16 + 15}' width='16' height='1' fill='${seam}'/>`)
      rects.push(`<rect x='${bx * 16 + 15}' y='${by * 16}' width='1' height='16' fill='${seam}'/>`)
      rects.push(`<rect x='${bx * 16}' y='${by * 16}' width='15' height='1' fill='${shades[0]}' opacity='.55'/>`)
    }
  }
  return svgUrl(`<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64' shape-rendering='crispEdges'>${rects.join('')}</svg>`)
}

export interface Star { x: number; y: number; size: number; twinkle: boolean; color: string; delay: number }

/** 밤하늘 별 n 개(위치는 %). 아래쪽일수록 드물게 */
export function starField(n: number, colors: string[], seed = 20261228): Star[] {
  const rnd = seeded(seed)
  return Array.from({ length: n }, () => {
    const big = rnd()
    return {
      x: rnd() * 100,
      y: Math.pow(rnd(), 1.4) * 88,
      size: big > .93 ? 4 : big > .75 ? 3 : big > .4 ? 2 : 1,
      twinkle: rnd() > .55,
      color: colors[Math.floor(rnd() * colors.length)],
      delay: rnd() * 5
    }
  })
}
