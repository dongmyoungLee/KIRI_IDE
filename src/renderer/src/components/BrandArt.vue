<script setup lang="ts">
import { computed } from 'vue'
import clients from '../assets/brand/empty-clients.svg?raw'
import notes from '../assets/brand/empty-notes.svg?raw'
import servers from '../assets/brand/empty-servers.svg?raw'
import git from '../assets/brand/empty-git.svg?raw'
import mark from '../assets/brand/mark.svg?raw'

export type BrandArtName = 'clients' | 'notes' | 'servers' | 'git' | 'mark'

const props = withDefaults(defineProps<{ name: BrandArtName; size?: number }>(), { size: 112 })

const SOURCES: Record<BrandArtName, string> = { clients, notes, servers, git, mark }
// 앱에 함께 묶인 고정 SVG 만 넣는다(사용자 입력이 아님)
const svg = computed(() => SOURCES[props.name])
</script>

<template>
  <span class="brand-art" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true" v-html="svg" />
</template>

<style scoped>
.brand-art { display: inline-block; flex: none; color: var(--t3); }
.brand-art :deep(svg) { display: block; width: 100%; height: 100%; }
</style>
