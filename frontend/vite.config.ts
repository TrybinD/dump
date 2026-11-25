import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: '/__ASSETS_PREFIX__/',
  plugins: [react()],
  build: {
    assetsDir: 'assets',
    sourcemap: false,
  },
})
