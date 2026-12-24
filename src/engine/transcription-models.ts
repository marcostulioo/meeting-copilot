import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import models from '../shared/models.json'
import type { TranscriptionModel } from './types'

/** A Whisper model Meeting Copilot knows, as `src/shared/models.json` lists it. */
type KnownModel = (typeof models.whisperModels)[number]

/** The file names of the Whisper models the User can pick, in the order Settings shows them. */
export const KNOWN_MODEL_FILES: readonly string[] = models.whisperModels.map((model) => model.file)

/** The command that downloads a known Whisper model into the app's models folder. */
export const downloadCommand = (file: string): string => `npm run setup:models -- --whisper ${file}`

/**
 * Every Whisper model Meeting Copilot knows, with what the evals measured of it and whether it is
 * in `modelsDir`. `defaultModelPath` is the model used until the User picks one. Also what a
 * first-run check can use to tell which models are missing.
 */
export function listTranscriptionModels(
  modelsDir: string,
  defaultModelPath: string
): TranscriptionModel[] {
  return models.whisperModels.map((model: KnownModel) => ({
    file: model.file,
    name: model.name,
    sizeMb: model.sizeMb,
    memoryMb: model.memoryMb,
    werPercent: model.werPercent,
    realTimeFactor: model.realTimeFactor,
    installed: existsSync(join(modelsDir, model.file)),
    default: basename(defaultModelPath) === model.file,
    downloadCommand: downloadCommand(model.file)
  }))
}

/** Checks a picked model (from the renderer, so not trusted): a known file name, or null. */
export function parseTranscriptionModel(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !KNOWN_MODEL_FILES.includes(value)) {
    throw new Error(
      `The transcription model must be one of ${KNOWN_MODEL_FILES.join(', ')}, or null for the default`
    )
  }
  return value
}
