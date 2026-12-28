/*
 * 스킨 장식에 쓰는 작은 픽셀 그림. 한 글자가 한 칸이고 '.' 은 비운다.
 * 색은 colors, 움직임을 줄 칸은 classes(CSS 클래스)로 정한다. 스킨 색의 원천이라 색 값을 직접 둔다.
 */
export interface Sprite {
  rows: string[]
  colors: Record<string, string>
  classes?: Record<string, string>
}

/** 앉아 있는 삼색 고양이(귀 K/O, 눈 e, 앞발 q 는 따로 움직인다) */
export const CAT: Sprite = {
  rows: [
    '..K.......K.......',
    '.KOK.....KOK......',
    '.kpokkkkkopk......',
    '.kooowwwoook......',
    '.koewwwwweok......',
    '.kwwwwpwwwwk......',
    '..kwwkwkwwk.......',
    '...kkwwwwkk.......',
    '...kowwwwok.......',
    '..koowwwwook......',
    '..koowwwwook...kk.',
    '.kooowwwwoook.kok.',
    '.kooowwwwoookkok..',
    '.koowwwwwwookok...',
    '.koqqkqqkqqokk....',
    '..kkkkkkkkkk......'
  ],
  colors: { k: '#2A2238', K: '#2A2238', o: '#E8954A', O: '#E8954A', w: '#F6EFE6', q: '#F6EFE6', p: '#F29BB0', e: '#1A1424' },
  classes: { K: 'ear', O: 'ear', e: 'eye', q: 'paw' }
}

export const HEART: Sprite = {
  rows: [
    '.kk.kk.',
    'krrkrrk',
    'krwrrrk',
    '.krrrk.',
    '..krk..',
    '...k...'
  ],
  colors: { k: '#5A1E33', r: '#F2557A', w: '#FFC2D1' }
}

const ORE_ROWS = [
  'sldsslds',
  'dsgGsdls',
  'slggdsgs',
  'sdsslgGd',
  'lsGgsdss',
  'sdsgsldg',
  'gssdsGgs',
  'sldsdssl'
]
const STONE = { s: '#5B6067', d: '#474B51', l: '#6E747C' }
export const ORE_DIAMOND: Sprite = { rows: ORE_ROWS, colors: { ...STONE, g: '#4FD8E8', G: '#B8F4FA' } }
export const ORE_EMERALD: Sprite = { rows: ORE_ROWS, colors: { ...STONE, g: '#3BCB5A', G: '#A8F0B8' } }
export const ORE_GOLD: Sprite = { rows: ORE_ROWS, colors: { ...STONE, g: '#F2C43A', G: '#FFF0A0' } }

export const TORCH: Sprite = {
  rows: [
    '.F..',
    'FFYF',
    'FYWF',
    '.FF.',
    '.cc.',
    '.bb.',
    '.bB.',
    '.bb.',
    '.bB.',
    '.bb.',
    '.bb.'
  ],
  colors: { F: '#FF8A1F', Y: '#FFD23F', W: '#FFF7C2', c: '#3A2A1A', b: '#8A5A2B', B: '#6B4420' },
  classes: { F: 'flame', Y: 'flame', W: 'flame' }
}

export const PICKAXE: Sprite = {
  rows: [
    '.tttTt....',
    't...btt...',
    '....b.t...',
    '...b..T...',
    '...b......',
    '..b.......',
    '..b.......',
    '.b........',
    '.b........',
    'b.........'
  ],
  colors: { t: '#7FE3EC', T: '#3FB6C4', b: '#8A5A2B' }
}

export const SPROUT: Sprite = {
  rows: [
    'll...ll',
    'lLl.lLl',
    '.lLlLl.',
    '..lsl..',
    '...s...',
    '...s...',
    '...s...'
  ],
  colors: { l: '#5FB04A', L: '#8FD86A', s: '#3E7F35' }
}

export const CLOVER: Sprite = {
  rows: [
    '.ll.ll.',
    'lLllLll',
    '.llsll.',
    '.lLlLl.',
    '...s...',
    '...s...'
  ],
  colors: { l: '#4E9E45', L: '#7CC96A', s: '#3E7F35' }
}

/** 꽃잎 색만 바꿔 여러 송이를 만든다 */
export function flower(petal: string, light: string): Sprite {
  return {
    rows: [
      '.p.p.',
      'pPyPp',
      '.p.p.',
      '..s..',
      'l.s.l',
      '.lsl.',
      '..s..'
    ],
    colors: { p: petal, P: light, y: '#FFD84A', s: '#3E7F35', l: '#5FB04A' }
  }
}
export const FLOWER_COLORS: [string, string][] = [['#F28FB5', '#FFD0E2'], ['#B89AF2', '#E2D4FF'], ['#F2C14E', '#FFE7A8'], ['#F27A6B', '#FFC2B8']]

export const LADYBUG: Sprite = {
  rows: [
    '..kk..',
    '.krrk.',
    'krkrrk',
    'krrkrk',
    '.krrk.'
  ],
  colors: { k: '#1A1A1A', r: '#E8433A' }
}

export const WATERING_CAN: Sprite = {
  rows: [
    '..ggg......',
    '.g...g.....',
    'gggggggg..g',
    'gGGGGGGg.gg',
    'gGGGGGGggg.',
    'gGGGGGGg...',
    '.gggggg....'
  ],
  colors: { g: '#7C8A94', G: '#A7B4BD' }
}

export const MOON: Sprite = {
  rows: [
    'wwwwwwww',
    'wwwgwwww',
    'wwggwwgw',
    'wwwwwwgw',
    'wgwwwwww',
    'wggwwgww',
    'wwwwwwww',
    'wwwwwwww'
  ],
  colors: { w: '#E9EEF5', g: '#B9C2CE' }
}

export const DIAMOND: Sprite = {
  rows: [
    '..ccc..',
    '.cCCcc.',
    'cCWccdc',
    '.ccccd.',
    '..ccd..',
    '...d...'
  ],
  colors: { c: '#4FD8E8', C: '#9FF0F7', W: '#FFFFFF', d: '#2A9BB0' }
}
