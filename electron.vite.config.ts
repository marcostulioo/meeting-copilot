import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

// Some launch contexts stall Vite's native (FSEvents) file watcher, which leaves the
// dev server hanging on its first request. VITE_USE_POLLING=1 falls back to polling.
const usePolling = process.env.VITE_USE_POLLING === '1'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // The Speaker separation worker runs in its own utilityProcess, so it is its own entry.
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'diarization-worker': resolve(__dirname, 'src/engine/diarization-worker.ts')
        }
      }
    }
  },
  preload: {},
  renderer: {
    plugins: [react()],
    server: usePolling ? { watch: { usePolling: true, interval: 300 } } : {}
  }
})
