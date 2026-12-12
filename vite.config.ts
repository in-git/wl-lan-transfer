import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

const srcDir = fileURLToPath(new URL('./src', import.meta.url)).replace(/\\/g, '/')

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
    watch: {
      // 仅监控 src 目录：本机工程产物（src-tauri、android-google、release 等）
      // 与 node_modules 均不参与热更新，避免 Gradle 等写入触发页面刷新
      ignored: (watchPath: string) => {
        const p = watchPath.replace(/\\/g, '/')
        return p !== srcDir && !p.startsWith(`${srcDir}/`)
      },
    },
  },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    target: 'chrome105',
    minify: 'esbuild',
    sourcemap: false,
  },
})
