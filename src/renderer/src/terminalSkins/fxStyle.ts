import type { TerminalSkinId } from '@shared/settings'

/*
 * 스킨마다 반응 효과의 모양. 커서에서 튀는 조각의 모양·색, 테두리 빛, "작업 중" 문구, "응답 완료" 알림.
 * 스킨 색의 원천이라 색 값을 직접 둔다.
 */
export type ParticleShape = 'drop' | 'heart' | 'paw' | 'leaf' | 'speck' | 'graphite' | 'star' | 'block' | 'spark' | 'splash' | 'petal' | 'bubble'

export interface FxStyle {
  /** 글자를 칠 때 커서에서 튀는 조각 */
  typing: ParticleShape[]
  /** Enter 때 커서에서 크게 터지는 조각 */
  burst: ParticleShape[]
  colors: string[]
  /** Enter 때 테두리가 번쩍이는 색 */
  glow: string
  /** 응답 중에 보이는 문구(뒤에 점 세 개가 움직인다) */
  working: string
  /** 응답이 끝났을 때 알림. null 이면 스킨 장식이 따로 알린다(밤하늘의 업적, 동굴의 광석, 공책의 메모지) */
  done: { icon: string; text: string } | null
}

export const FX_STYLES: Record<Exclude<TerminalSkinId, 'default'>, FxStyle> = {
  hanji: {
    typing: ['drop'], burst: ['drop', 'drop', 'speck'], colors: ['#2A2520', '#4A423A', '#9B2B22'],
    glow: '#9B2B22', working: '붓을 놀리는 중', done: { icon: '完', text: '응답 완료' }
  },
  pixelCat: {
    typing: ['heart', 'paw'], burst: ['heart', 'heart', 'star'], colors: ['#F2557A', '#F2D16B', '#C59AF2', '#F6EFE6'],
    glow: '#C59AF2', working: '냥냥 생각 중', done: { icon: '♥', text: '응답 완료' }
  },
  garden: {
    typing: ['leaf', 'speck'], burst: ['leaf', 'leaf', 'speck'], colors: ['#8FD86A', '#5FB04A', '#8A6240', '#F28FB5'],
    glow: '#9CCB6E', working: '물 주는 중', done: { icon: '✿', text: '꽃이 피었어요' }
  },
  doodle: {
    typing: ['graphite', 'star'], burst: ['star', 'graphite'], colors: ['#3B4A7A', '#1E3A8F', '#6B6B78'],
    glow: '#1E3A8F', working: '끄적이는 중', done: null
  },
  voxelCave: {
    typing: ['block'], burst: ['block', 'block', 'spark'], colors: ['#7D838C', '#5B6067', '#4FD8E8', '#F2C43A', '#3BCB5A'],
    glow: '#FFB23F', working: '채굴 중', done: null
  },
  pixelNight: {
    typing: ['spark', 'star'], burst: ['star', 'spark'], colors: ['#FFF3B0', '#FFD866', '#A6CAFF', '#FFFFFF'],
    glow: '#FFD866', working: '작업 중', done: null
  },
  rainCafe: {
    typing: ['drop', 'splash'], burst: ['drop', 'splash', 'drop'], colors: ['#BFE0F2', '#E6F2FA', '#9CC8E2'],
    glow: '#F2B66B', working: '생각 중', done: { icon: '☕', text: '한 잔 더 · 완료' }
  },
  hanokNight: {
    typing: ['petal'], burst: ['petal', 'petal', 'drop'], colors: ['#F2B8C6', '#E890A8', '#FBE2E8', '#C9707F'],
    glow: '#F2A65A', working: '먹 가는 중', done: { icon: '梅', text: '응답 완료' }
  },
  aquarium: {
    typing: ['bubble'], burst: ['bubble', 'bubble', 'spark'], colors: ['#BFF0FF', '#E8FBFF', '#7FD8F0'],
    glow: '#6FE6E8', working: '헤엄치는 중', done: { icon: '✦', text: '보물 발견 · 응답 완료' }
  },
  retroOs: {
    // 레트로 창은 글자마다 조각을 튀기지 않는다(제목 표시줄과 작업 표시줄이 반응한다)
    typing: [], burst: [], colors: ['#C0C0C0'],
    glow: '#3A6EA5', working: '작업 중', done: null
  },
  maineCoon: {
    // 응답 완료는 장식이 알린다(고양이 웃음 + "다 됐다냥" 말풍선 + 반짝이)
    typing: ['paw'], burst: ['paw', 'heart', 'star'], colors: ['#EFE3CC', '#F2B84B', '#F2A0A8', '#D9A866'],
    glow: '#F2B84B', working: '골골 생각 중', done: null
  }
}

export function fxStyleOf(id: TerminalSkinId): FxStyle | null {
  return id === 'default' ? null : FX_STYLES[id]
}
