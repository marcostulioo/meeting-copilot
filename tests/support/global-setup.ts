import { findTestWhisperModel } from './models'

// Runs once in Vitest's main process, where output is always shown, so a missing
// model is reported even though the suites that need it are skipped.
export default function setup(): void {
  const model = findTestWhisperModel()
  if (model) {
    console.log(`[meeting-copilot] Engine tests use the Whisper model at ${model}`)
  } else {
    console.warn(
      '\n[meeting-copilot] No Whisper model found: skipping the engine tests that need one. ' +
        'Run `npm run setup:models` or set MEETING_COPILOT_TEST_WHISPER_MODEL.\n'
    )
  }
}
