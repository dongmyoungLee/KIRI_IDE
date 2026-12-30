<script setup lang="ts">
import type { Component } from 'vue'
import type { TerminalSkinId } from '@shared/settings'
import type { SkinFx } from './fx'
import HanjiDecor from './decor/HanjiDecor.vue'
import PixelCatDecor from './decor/PixelCatDecor.vue'
import GardenDecor from './decor/GardenDecor.vue'
import DoodleDecor from './decor/DoodleDecor.vue'
import VoxelCaveDecor from './decor/VoxelCaveDecor.vue'
import PixelNightDecor from './decor/PixelNightDecor.vue'
import RainCafeDecor from './decor/RainCafeDecor.vue'
import HanokNightDecor from './decor/HanokNightDecor.vue'
import AquariumDecor from './decor/AquariumDecor.vue'
import RetroOsDecor from './decor/RetroOsDecor.vue'
import MaineCoonDecor from './decor/MaineCoonDecor.vue'
import './skins.css'

/** 스킨의 둘레·뒤 장식. 기본 스킨은 장식이 없다. 장식은 글 뒤에만 그리고 마우스를 받지 않는다 */
defineProps<{ skin: TerminalSkinId; fx: SkinFx; effects: boolean }>()

const DECOR: Partial<Record<TerminalSkinId, Component>> = {
  hanji: HanjiDecor,
  pixelCat: PixelCatDecor,
  garden: GardenDecor,
  doodle: DoodleDecor,
  voxelCave: VoxelCaveDecor,
  pixelNight: PixelNightDecor,
  rainCafe: RainCafeDecor,
  hanokNight: HanokNightDecor,
  aquarium: AquariumDecor,
  retroOs: RetroOsDecor,
  maineCoon: MaineCoonDecor
}
</script>

<template>
  <component :is="DECOR[skin]" v-if="DECOR[skin]" class="skin-decor" :fx="fx" :effects="effects" />
</template>
