import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import models from '../../src/shared/models.json'

const appModelsDir = (): string =>
  join(homedir(), 'Library', 'Application Support', 'Meeting Copilot', 'models')

/**
 * The Whisper model the tests run with: MEETING_COPILOT_TEST_WHISPER_MODEL if set,
 * otherwise the small test model or the default model from the app's models folder.
 */
export function findTestWhisperModel(): string | undefined {
  const candidates = [
    process.env.MEETING_COPILOT_TEST_WHISPER_MODEL,
    join(appModelsDir(), models.testWhisper.file),
    join(appModelsDir(), models.whisper.file)
  ]
  return candidates.find((path): path is string => !!path && existsSync(path))
}

export function findVadModel(): string | undefined {
  const path = join(appModelsDir(), models.vad.file)
  return existsSync(path) ? path : undefined
}

export const missingModelMessage =
  'requires a Whisper model: run `npm run setup:models` or set MEETING_COPILOT_TEST_WHISPER_MODEL'

/** The Speaker separation models (pyannote segmentation + speaker embedding), when both are installed. */
export function findDiarizationModels():
  { segmentationModelPath: string; embeddingModelPath: string } | undefined {
  const segmentationModelPath = join(appModelsDir(), models.speakerSegmentation.file)
  const embeddingModelPath = join(appModelsDir(), models.speakerEmbedding.file)
  return existsSync(segmentationModelPath) && existsSync(embeddingModelPath)
    ? { segmentationModelPath, embeddingModelPath }
    : undefined
}

export const missingDiarizationModelsMessage =
  'requires the Speaker separation models: run `npm run setup:models`'

/** The embedding model and its tokenizer (search by meaning), when both are installed. */
export function embeddingModelFiles(): { modelPath: string; tokenizerPath: string } | undefined {
  const modelPath = join(appModelsDir(), models.embedding.model.file)
  const tokenizerPath = join(appModelsDir(), models.embedding.tokenizer.file)
  return existsSync(modelPath) && existsSync(tokenizerPath)
    ? { modelPath, tokenizerPath }
    : undefined
}

export const missingEmbeddingModelMessage =
  'requires the embedding model: run `npm run setup:models`'
