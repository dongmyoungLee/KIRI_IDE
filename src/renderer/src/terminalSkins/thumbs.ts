import type { TerminalSkinId } from '@shared/settings'
import hanji from '../assets/skins/hanji.jpg'
import pixelCat from '../assets/skins/pixelCat.jpg'
import garden from '../assets/skins/garden.jpg'
import doodle from '../assets/skins/doodle.jpg'
import voxelCave from '../assets/skins/voxelCave.jpg'
import pixelNight from '../assets/skins/pixelNight.jpg'
import rainCafe from '../assets/skins/rainCafe.jpg'
import hanokNight from '../assets/skins/hanokNight.jpg'
import aquarium from '../assets/skins/aquarium.jpg'
import retroOs from '../assets/skins/retroOs.jpg'
import maineCoon from '../assets/skins/maineCoon.jpg'

/** 설정 화면의 스킨 미리보기 그림(시안을 줄인 것). 기본 스킨은 그림 없이 앱 색으로 그린다 */
export const SKIN_THUMBS: Partial<Record<TerminalSkinId, string>> = { hanji, pixelCat, garden, doodle, voxelCave, pixelNight, rainCafe, hanokNight, aquarium, retroOs, maineCoon }
