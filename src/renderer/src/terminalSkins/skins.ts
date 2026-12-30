import type { ITheme } from '@xterm/xterm'
import { hexToSgr, type RecolorRule } from '../terminalRecolor'
import { TERMINAL_SKIN_IDS, isTerminalSkin, type TerminalSkinId } from '@shared/settings'

/*
 * 터미널 스킨의 색·글꼴·여백. 이 파일이 스킨 색의 원천(토큰)이라 색 값을 여기에 직접 둔다.
 * 터미널 안의 글은 Claude Code 가 그리므로 스킨이 바꿀 수 있는 것은 xterm 의 색·글꼴·커서뿐이다.
 * 나머지(종이 결, 액자, 식물, 고양이 …)는 글 영역 둘레(여백)나 뒤(투명한 바탕 아래)에 그리는 장식이다.
 */

/** xterm 의 16색 이름 순서 */
export const ANSI_KEYS = [
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'
] as const
export type AnsiKey = typeof ANSI_KEYS[number]

/** 글 영역의 여백(px). 장식은 이 여백과 글 뒤에 그린다 */
export interface SkinPadding { top: number; right: number; bottom: number; left: number }

export interface SkinPalette {
  /** 글 뒤 바탕색(#RRGGBB). 대비 계산에 쓰이며, 장식이 비치도록 xterm 에는 투명하게 넘긴다 */
  background: string
  foreground: string
  cursor: string
  /** 선택 영역(#RRGGBBAA 처럼 반투명으로) */
  selection: string
  ansi: Record<AnsiKey, string>
  /** Claude Code 의 "내가 입력한 말" 블록을 바꿔 그릴 배경색(평소, 마우스 올림) */
  userBlock: string
  userBlockHover: string
}

export interface SkinDef {
  id: TerminalSkinId
  /** 설정 화면에 보일 이름 */
  name: string
  /** 한 줄 설명 */
  hint: string
  /** 밝은 바탕인지(설정 미리보기 등에서 쓴다) */
  light: boolean
  /** null 이면 앱 테마(tokens.css)의 색을 읽는다(기본 스킨) */
  palette: SkinPalette | null
  /**
   * 터미널 글꼴 앞에 붙일 글꼴(설치돼 있으면 쓴다). 없으면 기본 터미널 글꼴로 내려간다.
   * 글꼴 파일을 앱에 넣게 되면 terminalSkins/skinFonts.css 에 @font-face 를 두고 그 이름을 여기에 쓰면 된다.
   */
  fonts: string[]
  cursorStyle: 'block' | 'underline' | 'bar'
  padding: SkinPadding
}

/** 지금의 기본 여백(스킨 이전과 같다) */
const DEFAULT_PADDING: SkinPadding = { top: 8, right: 4, bottom: 8, left: 12 }

/** 픽셀 글꼴(설치돼 있을 때만). 고정폭 글꼴만 넣는다: 비례폭 글꼴은 칸이 어긋난다 */
const PIXEL_FONTS = ['GalmuriMono11', 'Galmuri11', 'DungGeunMo', 'NeoDunggeunmo Code', 'NeoDunggeunmo']

export const SKINS: Record<TerminalSkinId, SkinDef> = {
  default: {
    id: 'default', name: '기본', hint: '앱 테마 색을 그대로 씁니다', light: false,
    palette: null, fonts: [], cursorStyle: 'block', padding: DEFAULT_PADDING
  },
  hanji: {
    id: 'hanji', name: '한지 먹', hint: '한지 위에 먹으로 쓴 글', light: true,
    palette: {
      background: '#F1E9D8', foreground: '#2A2520', cursor: '#9B2B22', selection: '#9B2B2233',
      userBlock: '#E6D9BE', userBlockHover: '#DDCDAE',
      ansi: {
        black: '#2A2520', red: '#9B2B22', green: '#4C6A35', yellow: '#86631A', blue: '#2E4C6C', magenta: '#7A3A5A', cyan: '#2D6765', white: '#6A6158',
        brightBlack: '#5C534A', brightRed: '#B5372C', brightGreen: '#5C7E42', brightYellow: '#A27A22', brightBlue: '#3B6188', brightMagenta: '#91456C', brightCyan: '#377E7B', brightWhite: '#877E74'
      }
    },
    fonts: [], cursorStyle: 'block', padding: { top: 30, right: 58, bottom: 32, left: 34 }
  },
  pixelCat: {
    id: 'pixelCat', name: '픽셀 고양이', hint: '레트로 게임 화면과 고양이 한 마리', light: false,
    palette: {
      background: '#1D192C', foreground: '#E8E3F5', cursor: '#F2D16B', selection: '#7B6BB066',
      userBlock: '#2F2847', userBlockHover: '#3A3256',
      ansi: {
        black: '#3A3352', red: '#F27C8A', green: '#8BD49C', yellow: '#F2D16B', blue: '#7FA8F0', magenta: '#C59AF2', cyan: '#7FD8E0', white: '#CFC8E3',
        brightBlack: '#6A6188', brightRed: '#FF9DA8', brightGreen: '#A8EBB7', brightYellow: '#FFE08F', brightBlue: '#A3C2FF', brightMagenta: '#DAB8FF', brightCyan: '#A3EEF3', brightWhite: '#F5F2FF'
      }
    },
    fonts: PIXEL_FONTS, cursorStyle: 'block', padding: { top: 36, right: 30, bottom: 46, left: 30 }
  },
  garden: {
    id: 'garden', name: '터미널 정원', hint: '흙과 새싹이 자라는 화면', light: false,
    palette: {
      background: '#1D2B20', foreground: '#EFE6CF', cursor: '#B5D98A', selection: '#7FA65A55',
      userBlock: '#2A3D2C', userBlockHover: '#334A35',
      ansi: {
        black: '#3B4A3B', red: '#E58A73', green: '#9CCB6E', yellow: '#E8C86A', blue: '#86B3D1', magenta: '#D69BC0', cyan: '#80C7B5', white: '#D6CFB8',
        brightBlack: '#6B7B66', brightRed: '#F2A48F', brightGreen: '#B5E08A', brightYellow: '#F5DA85', brightBlue: '#A3C9E3', brightMagenta: '#E8B5D4', brightCyan: '#9EDCCB', brightWhite: '#FAF4E2'
      }
    },
    fonts: [], cursorStyle: 'underline', padding: { top: 30, right: 44, bottom: 54, left: 34 }
  },
  doodle: {
    id: 'doodle', name: '공책 낙서', hint: '줄 공책에 볼펜으로 쓴 글', light: true,
    palette: {
      background: '#FAF8F1', foreground: '#1E3A8F', cursor: '#1E3A8F', selection: '#F5E04A66',
      userBlock: '#FFF3A8', userBlockHover: '#FBEA85',
      ansi: {
        black: '#2B2B33', red: '#C0392B', green: '#2E7D4F', yellow: '#9A7A0A', blue: '#1E3A8F', magenta: '#7B3FA0', cyan: '#1F7A8C', white: '#5E6470',
        brightBlack: '#565C68', brightRed: '#D94A3B', brightGreen: '#3A9663', brightYellow: '#B38F12', brightBlue: '#2F55B8', brightMagenta: '#9450BD', brightCyan: '#2793A8', brightWhite: '#7A808C'
      }
    },
    fonts: [], cursorStyle: 'bar', padding: { top: 30, right: 26, bottom: 30, left: 72 }
  },
  voxelCave: {
    id: 'voxelCave', name: '블록 동굴', hint: '돌 블록과 빛나는 광석', light: false,
    palette: {
      background: '#161A1F', foreground: '#F4F4F4', cursor: '#F4F4F4', selection: '#5FA8FF55',
      userBlock: '#262C33', userBlockHover: '#2F363E',
      ansi: {
        black: '#3C424A', red: '#FF6B5E', green: '#7CDB5A', yellow: '#FFD24A', blue: '#5FA8FF', magenta: '#D58BFF', cyan: '#5FE3E8', white: '#C9CDD2',
        brightBlack: '#6E757E', brightRed: '#FF8F85', brightGreen: '#9BEF7A', brightYellow: '#FFE17A', brightBlue: '#8CC2FF', brightMagenta: '#E4AEFF', brightCyan: '#8CF0F3', brightWhite: '#FFFFFF'
      }
    },
    fonts: PIXEL_FONTS, cursorStyle: 'block', padding: { top: 40, right: 42, bottom: 46, left: 42 }
  },
  pixelNight: {
    id: 'pixelNight', name: '픽셀 밤하늘', hint: '별이 뜬 밤하늘과 대화 상자', light: false,
    palette: {
      background: '#1A2233', foreground: '#F1F3F7', cursor: '#FFD866', selection: '#FFB86A44',
      userBlock: '#2A3550', userBlockHover: '#33405F',
      ansi: {
        black: '#3A4458', red: '#FF7A59', green: '#8EE06B', yellow: '#FFD866', blue: '#7FB2FF', magenta: '#D59CFF', cyan: '#6FE3E0', white: '#C8CED9',
        brightBlack: '#6C7690', brightRed: '#FF9E80', brightGreen: '#AEF08E', brightYellow: '#FFE594', brightBlue: '#A6CAFF', brightMagenta: '#E4BEFF', brightCyan: '#97EFEC', brightWhite: '#FFFFFF'
      }
    },
    fonts: PIXEL_FONTS, cursorStyle: 'block', padding: { top: 42, right: 36, bottom: 50, left: 36 }
  },
  rainCafe: {
    id: 'rainCafe', name: '비 오는 카페', hint: '빗방울 흐르는 카페 창가', light: false,
    palette: {
      background: '#1A1C22', foreground: '#EDE4D6', cursor: '#F2B66B', selection: '#F2B66B44',
      userBlock: '#2C2A2C', userBlockHover: '#363335',
      ansi: {
        black: '#3E3A3A', red: '#E8836B', green: '#9FCB7E', yellow: '#E8BE6A', blue: '#7FB0D6', magenta: '#D69CB8', cyan: '#6FC7BE', white: '#CFC6B8',
        brightBlack: '#776F68', brightRed: '#F2A08A', brightGreen: '#B8DD98', brightYellow: '#F5D48A', brightBlue: '#A0C8E8', brightMagenta: '#E8B8CE', brightCyan: '#90DCD3', brightWhite: '#FAF4EA'
      }
    },
    fonts: [], cursorStyle: 'underline', padding: { top: 34, right: 40, bottom: 66, left: 40 }
  },
  hanokNight: {
    id: 'hanokNight', name: '한옥 창호지', hint: '등불 비치는 창호지 문', light: true,
    palette: {
      background: '#F2EADA', foreground: '#2E2822', cursor: '#7A4A2A', selection: '#B0703A33',
      userBlock: '#E6D8BC', userBlockHover: '#DDCCAA',
      ansi: {
        black: '#2E2822', red: '#9E3A2E', green: '#4E6B3A', yellow: '#8A6418', blue: '#2F4E70', magenta: '#80405E', cyan: '#2E6A66', white: '#6C6258',
        brightBlack: '#5E544A', brightRed: '#B84A3A', brightGreen: '#5E8046', brightYellow: '#A67A20', brightBlue: '#3D6490', brightMagenta: '#984E72', brightCyan: '#388280', brightWhite: '#8A7F72'
      }
    },
    fonts: [], cursorStyle: 'block', padding: { top: 40, right: 40, bottom: 40, left: 40 }
  },
  aquarium: {
    id: 'aquarium', name: '픽셀 수족관', hint: '물고기가 헤엄치는 픽셀 어항', light: false,
    palette: {
      background: '#0F3350', foreground: '#E8F4FA', cursor: '#FFD866', selection: '#7FD8F055',
      userBlock: '#17425F', userBlockHover: '#1E4E6E',
      ansi: {
        black: '#2A4A62', red: '#FF8A7A', green: '#8EE6A0', yellow: '#FFD866', blue: '#7FC4FF', magenta: '#E4A0F0', cyan: '#6FE6E8', white: '#C8DCE8',
        brightBlack: '#6A8CA4', brightRed: '#FFA898', brightGreen: '#AEF2BC', brightYellow: '#FFE594', brightBlue: '#A6D6FF', brightMagenta: '#F0BEF8', brightCyan: '#97F2F3', brightWhite: '#FFFFFF'
      }
    },
    fonts: PIXEL_FONTS, cursorStyle: 'underline', padding: { top: 40, right: 36, bottom: 56, left: 36 }
  },
  retroOs: {
    id: 'retroOs', name: '레트로 데스크톱', hint: '옛날 컴퓨터 창 속 터미널', light: false,
    palette: {
      background: '#000000', foreground: '#C8C8C8', cursor: '#C8C8C8', selection: '#00008099',
      userBlock: '#1C1C2A', userBlockHover: '#262636',
      ansi: {
        black: '#3A3A3A', red: '#E06C6C', green: '#7FD07F', yellow: '#E8C46A', blue: '#7FA8F0', magenta: '#D08AD8', cyan: '#6FCFD8', white: '#C0C0C0',
        brightBlack: '#808080', brightRed: '#FF8F8F', brightGreen: '#A0EBA0', brightYellow: '#FFE08A', brightBlue: '#A0C4FF', brightMagenta: '#ECA8F2', brightCyan: '#90EBF2', brightWhite: '#FFFFFF'
      }
    },
    fonts: [], cursorStyle: 'underline', padding: { top: 62, right: 24, bottom: 70, left: 100 }
  },
  maineCoon: {
    id: 'maineCoon', name: '메인쿤', hint: '통나무 오두막 나무 액자 위에 턱을 괸 메인쿤', light: false,
    palette: {
      background: '#1E140E', foreground: '#EFE3CC', cursor: '#F2B84B', selection: '#F2B84B44',
      userBlock: '#3A2A1E', userBlockHover: '#46342A',
      ansi: {
        black: '#958474', red: '#F08A6A', green: '#B4D07E', yellow: '#F2C25A', blue: '#8FB4E8', magenta: '#DDA0C8', cyan: '#80CFC2', white: '#D8CCB6',
        brightBlack: '#A89888', brightRed: '#F8A68A', brightGreen: '#C8E09A', brightYellow: '#F8D47E', brightBlue: '#AEC8F0', brightMagenta: '#ECBCDC', brightCyan: '#A0E0D6', brightWhite: '#FBF4E6'
      }
    },
    // 오른쪽은 고양이 자리라 넉넉히 비운다(귀 쪽만 조금 겹친다). 아래는 나무 받침대 자리
    fonts: [], cursorStyle: 'block', padding: { top: 40, right: 230, bottom: 60, left: 44 }
  }
}

/**
 * Claude Code 입력 블록을 바꿔 그릴 256색 팔레트 번호. 거의 쓰이지 않는 남색 두 칸(17, 18)을 빌려
 * 스킨 테마에서 반투명 색으로 덮어쓴다(16 은 원래 색 그대로 둔다)
 */
export const USER_BLOCK_INDEX = 17
export const USER_BLOCK_HOVER_INDEX = 18
/** 입력 블록 배경의 불투명도(16진 두 자리). 뒤 그림이 비치되 블록은 알아볼 수 있게 */
const USER_BLOCK_ALPHA = '9E'

/** 설정 화면의 카드 순서 */
export const SKIN_LIST: SkinDef[] = TERMINAL_SKIN_IDS.map((id) => SKINS[id])

/** 설정값을 스킨으로. 모르는 값이면 기본 스킨 */
export function skinOf(id: unknown): SkinDef {
  return isTerminalSkin(id) ? SKINS[id] : SKINS.default
}

/**
 * 스킨 색으로 xterm 테마를 만든다. 기본 스킨(palette 없음)이면 null(앱 테마 색을 읽어 쓴다).
 * 바탕은 같은 색을 완전히 투명하게(#RRGGBB00) 넘긴다: xterm 은 글자 대비를 RGB 로만 계산하므로
 * minimumContrastRatio 는 스킨 바탕색 기준으로 그대로 맞고, 화면에는 뒤의 장식이 비친다.
 */
export function skinTheme(skin: SkinDef): ITheme | null {
  const p = skin.palette
  if (!p) return null
  const theme: ITheme = {
    background: `${p.background}00`,
    foreground: p.foreground,
    cursor: p.cursor,
    cursorAccent: p.background,
    selectionBackground: p.selection,
    selectionInactiveBackground: p.selection
  }
  for (const key of ANSI_KEYS) theme[key] = p.ansi[key]
  theme.extendedAnsi = ['#000000', `${p.userBlock}${USER_BLOCK_ALPHA}`, `${p.userBlockHover}${USER_BLOCK_ALPHA}`]
  return theme
}

/** 스킨 글꼴을 기본 터미널 글꼴 앞에 붙인다 */
export function skinFont(skin: SkinDef, fallback: string): string {
  if (skin.fonts.length === 0) return fallback
  return [...skin.fonts.map((f) => `"${f}"`), fallback].join(', ')
}

/** Claude Code 입력 블록 배경(평소·마우스 올림)의 원래 색 → 스킨 색 규칙. 기본 스킨이면 null(앱 테마 규칙을 쓴다) */
export function skinRecolorRules(skin: SkinDef): RecolorRule[] | null {
  const p = skin.palette
  if (!p) return null
  const base = hexToSgr(p.userBlock)
  const hover = hexToSgr(p.userBlockHover)
  // Claude Code 가 어두운 테마·밝은 테마에서 쓰는 입력 블록 배경(terminalRecolor.ts 의 USER_BLOCK_VARS 와 같은 값)
  // 24비트 색에는 투명도가 없으므로 테마에서 반투명 색을 준 팔레트 번호로 바꿔 뒤 그림이 비치게 한다
  return [
    { from: '55;55;55', to: base, index: USER_BLOCK_INDEX }, { from: '240;240;240', to: base, index: USER_BLOCK_INDEX },
    { from: '220;220;220', to: base, index: USER_BLOCK_INDEX },
    { from: '70;70;70', to: hover, index: USER_BLOCK_HOVER_INDEX }, { from: '252;252;252', to: hover, index: USER_BLOCK_HOVER_INDEX },
    { from: '232;232;232', to: hover, index: USER_BLOCK_HOVER_INDEX }
  ]
}
