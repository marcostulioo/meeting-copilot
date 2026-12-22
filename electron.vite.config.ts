import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Some launch contexts stall Vite's native (FSEvents) file watcher, which leaves the
// dev server hanging on its first request. VITE_USE_POLLING=1 falls back to polling.
const usePolling = process.env.VITE_USE_POLLING === '1'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
    server: usePolling ? { watch: { usePolling: true, interval: 300 } } : {}
  }
})
