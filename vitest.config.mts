import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => {
  // Every variable from .env (not only VITE_*), without overriding the shell's.
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  Object.assign(process.env, env)

  return {
    test: {
      // Runs once per test run (not per project).
      globalSetup: ['tests/support/global-setup.ts'],
      projects: [
        {
          test: {
            name: 'engine',
            include: ['tests/engine/**/*.test.ts'],
            environment: 'node',
            // Tests drive a real whisper-server, so loading a model and transcribing take seconds.
            // CI runs them on a 3-core virtual M1 with whisper.cpp on the CPU, where one test can
            // take a few minutes; locally the tighter limit still catches a real slowdown.
            testTimeout: env.CI ? 480_000 : 120_000,
            hookTimeout: 60_000
          }
        },
        {
          test: {
            // The menu bar recorder: drives a real engine (fake whisper-server) with fake capture.
            name: 'recorder',
            include: ['tests/recorder/**/*.test.ts'],
            environment: 'node',
            testTimeout: 30_000,
            hookTimeout: 30_000
          }
        },
        {
          test: {
            // The MCP server: its tools through a real MCP client, and its stdio entry as an
            // assistant starts it (built on the fly).
            name: 'mcp',
            include: ['tests/mcp/**/*.test.ts'],
            environment: 'node',
            testTimeout: 60_000,
            hookTimeout: 60_000
          }
        },
        {
          test: {
            // The first-run setup: which models are installed, and downloading them (local HTTP server).
            name: 'setup',
            include: ['tests/setup/**/*.test.ts'],
            environment: 'node'
          }
        },
        {
          test: {
            // Unit tests of the eval harness's scoring logic (WER, normalization, ground truth).
            // The evals themselves run on demand with vitest.evals.config.mts.
            name: 'evals',
            include: ['tests/evals/**/*.test.ts'],
            environment: 'node'
          }
        },
        {
          test: {
            // Unit tests of the memory benchmark's logic (process roles, phases, budget, report).
            // The benchmark itself runs on demand with `npm run benchmark:memory`.
            name: 'benchmarks',
            include: ['tests/benchmarks/**/*.test.ts'],
            environment: 'node'
          }
        },
        {
          test: {
            // The windows' chrome and frames and the native menu templates the main process
            // builds from (src/desktop: pure, no Electron at run time).
            name: 'desktop',
            include: ['tests/desktop/**/*.test.ts'],
            environment: 'node'
          }
        },
        {
          test: {
            // The design tokens every window shares (accent and Speaker contrast).
            name: 'main',
            include: ['tests/main/**/*.test.ts'],
            environment: 'node'
          }
        },
        {
          plugins: [react()],
          test: {
            name: 'renderer',
            include: ['tests/renderer/**/*.test.{ts,tsx}'],
            environment: 'jsdom',
            setupFiles: ['tests/renderer/setup.ts']
          }
        }
      ],
      coverage: {
        provider: 'v8',
        // The eval harness's scoring logic and the benchmark's logic are covered too; the eval commands that drive Whisper are not.
        include: ['src/**/*.{ts,tsx}', 'evals/lib/**/*.ts', 'benchmarks/lib/**/*.ts'],
        exclude: [
          // Thin Electron wiring with no domain logic (see AGENTS.md).
          'src/main/**',
          'src/preload/**',
          // The IPC contract: types and channel names only. Logic must not land here.
          'src/shared/**',
          // Entry files and type-only modules.
          'src/engine/index.ts',
          'src/engine/types.ts',
          'src/engine/diarization-protocol.ts',
          // Entry of the Speaker separation process: it runs in a child process, out of the
          // coverage tool's reach, and is exercised by the engine tests through that process.
          'src/engine/diarization-worker.ts',
          // The same for search by meaning's embedding process (ticket 26).
          'src/engine/embedding-protocol.ts',
          'src/engine/embedding-worker.ts',
          'src/renderer/src/main.tsx',
          // Entry of the MCP server process: exercised over stdio by tests/mcp, out of the
          // coverage tool's reach.
          'src/mcp/main.ts',
          // Entry and AudioWorklet glue of the capture window, over the tested capture modules.
          'src/renderer/src/capture/main.ts',
          'src/renderer/src/capture/pcm-worklet.ts',
          '**/*.d.ts'
        ],
        reporter: ['text', 'html'],
        thresholds: {
          'src/engine/**': { lines: 90, statements: 90, functions: 90, branches: 80 },
          'src/recorder/**': { lines: 90, statements: 90, functions: 90, branches: 80 },
          'src/desktop/**': { lines: 90, statements: 90, functions: 90, branches: 80 },
          'src/setup/**': { lines: 90, statements: 90, functions: 90, branches: 80 },
          'src/mcp/**': { lines: 90, statements: 90, functions: 90, branches: 80 },
          'src/renderer/**': { lines: 80, statements: 80, functions: 80, branches: 80 },
          'evals/lib/**': { lines: 90, statements: 90, functions: 90, branches: 80 },
          'benchmarks/lib/**': { lines: 90, statements: 90, functions: 90, branches: 80 }
        }
      }
    }
  }
})
