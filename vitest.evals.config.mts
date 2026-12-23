import { defineConfig } from 'vitest/config'

// Evals and benchmarks run on demand (`npm run eval:*`, `npm run benchmark:*`), never with
// `npm test`: they are slow, need the Whisper models and write results into the repo. Each
// command is one *.eval.ts file.
export default defineConfig({
  test: {
    include: ['evals/commands/**/*.eval.ts', 'benchmarks/commands/**/*.eval.ts'],
    environment: 'node',
    // One eval at a time, so timings are not skewed by another eval's whisper-server.
    fileParallelism: false,
    // Always show progress and results, even where Vitest would hide logs of passing tests.
    silent: false,
    testTimeout: 60 * 60_000,
    hookTimeout: 60_000
  }
})
