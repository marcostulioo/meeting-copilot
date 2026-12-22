import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => ({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Tests drive a real whisper-server, so loading a model and transcribing take seconds.
    testTimeout: 120_000,
    hookTimeout: 60_000,
    // Expose every variable from .env (not only VITE_*) to the tests.
    env: loadEnv(mode, process.cwd(), '')
  }
}))
