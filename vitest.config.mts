import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => {
  // Every variable from .env (not only VITE_*), without overriding the shell's.
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  Object.assign(process.env, env)

  return {
    test: {
      include: ['tests/**/*.test.ts'],
      environment: 'node',
      globalSetup: ['tests/support/global-setup.ts'],
      // Tests drive a real whisper-server, so loading a model and transcribing take seconds.
      testTimeout: 120_000,
      hookTimeout: 60_000
    }
  }
})
