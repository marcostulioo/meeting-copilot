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
        // The MCP server is a process an assistant starts (never the app): its own entry too.
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'diarization-worker': resolve(__dirname, 'src/engine/diarization-worker.ts'),
          // Search by meaning's embedding process: also its own utilityProcess.
          'embedding-worker': resolve(__dirname, 'src/engine/embedding-worker.ts'),
          'mcp-server': resolve(__dirname, 'src/mcp/main.ts')
        }
      }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        // The capture window has its own preload: it only forwards capture ports and reports.
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          capture: resolve(__dirname, 'src/preload/capture.ts')
        }
      }
    }
  },
  renderer: {
    plugins: [react()],
    server: usePolling ? { watch: { usePolling: true, interval: 300 } } : {},
    build: {
      rollupOptions: {
        // capture.html is the hidden capture window, created only while a Meeting records.
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          capture: resolve(__dirname, 'src/renderer/capture.html')
        }
      }
    }
  }
})
