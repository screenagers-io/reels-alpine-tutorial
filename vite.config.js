import { defineConfig } from 'vite'
export default defineConfig({
  build: { target: 'esnext' },
  optimizeDeps: { esbuildOptions: { target: 'esnext' }, include: ['three/webgpu', 'three/tsl'] },
  server: { host: '127.0.0.1' },
})
