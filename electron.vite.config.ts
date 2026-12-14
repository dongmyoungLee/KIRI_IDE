import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'

const shared = resolve(__dirname, 'src/shared')

export default defineConfig({
  // node-pty 는 네이티브 모듈이라 번들하지 않고 실행 시 node_modules 에서 불러온다
  main: { resolve: { alias: { '@shared': shared } }, build: { rollupOptions: { external: ['node-pty'] } } },
  preload: { resolve: { alias: { '@shared': shared } } },
  renderer: {
    root: 'src/renderer',
    build: { rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') } },
    resolve: { alias: { '@shared': shared, '@': resolve(__dirname, 'src/renderer/src') } },
    plugins: [vue()]
  }
})
