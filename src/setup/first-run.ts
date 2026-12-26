// What the app needs before it can transcribe (whisper-server and the models), and getting the
// models on the first run. Plain TypeScript, tested without Electron; the main process opens the
// setup window from it.
import { accessSync, constants } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { downloadModel, modelStatuses } from './model-files'
import type { DownloadProgress, ModelFile, SetupStatus } from './types'

export type { DownloadProgress, SetupStatus }

/** The shape of src/shared/models.json. */
export interface ModelManifest {
  whisper: ModelFile
  vad: ModelFile
  testWhisper: ModelFile
  speakerSegmentation: ModelFile
  speakerEmbedding: ModelFile
  /** The Whisper models the User can pick in Settings. */
  whisperModels: ModelFile[]
  /** Search by meaning: the embedding model and its tokenizer. */
  embedding: { model: ModelFile; tokenizer: ModelFile }
}

/**
 * The models the app needs: the Whisper model it transcribes with, VAD, the two Speaker
 * separation models and search by meaning's embedding model with its tokenizer. The Whisper model is the one picked in Settings (the engine's
 * `transcriptionModel` setting), else the default; MEETING_COPILOT_WHISPER_MODEL replaces the
 * default with a model outside the catalog, which is then not checked. The test model is for the
 * test suite only.
 */
export function requiredModels(
  manifest: ModelManifest,
  {
    env,
    pickedWhisperModel
  }: { env: Record<string, string | undefined>; pickedWhisperModel: string | null }
): ModelFile[] {
  const required = [
    manifest.vad,
    manifest.speakerSegmentation,
    manifest.speakerEmbedding,
    manifest.embedding.model,
    manifest.embedding.tokenizer
  ]
  const picked = manifest.whisperModels.find((model) => model.file === pickedWhisperModel)
  if (picked) return [picked, ...required]
  return env.MEETING_COPILOT_WHISPER_MODEL ? required : [manifest.whisper, ...required]
}

export interface SetupCheck {
  /** As the transcriber would start it: an absolute path, or a command name looked up on the PATH. */
  whisperServerPath: string
  modelsDir: string
  /** The models the app needs (entries of src/shared/models.json). */
  models: ModelFile[]
  /** The PATH to look a bare command name up on; defaults to this process's. */
  pathEnv?: string
}

export function checkSetup({
  whisperServerPath,
  modelsDir,
  models,
  pathEnv = process.env.PATH ?? ''
}: SetupCheck): SetupStatus {
  const found = isAbsolute(whisperServerPath)
    ? [whisperServerPath].find(isExecutable)
    : pathEnv
        .split(delimiter)
        .filter(Boolean)
        .map((folder) => join(folder, whisperServerPath))
        .find(isExecutable)
  const statuses = modelStatuses(modelsDir, models)
  return {
    whisperServer: { installed: !!found, path: found ?? whisperServerPath },
    models: statuses,
    ready: !!found && statuses.every((model) => model.installed)
  }
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** How often progress is reported, as a fraction of the total: a few hundred updates at most. */
const PROGRESS_STEP = 0.005

/**
 * Downloads, one after the other, the models not installed in `modelsDir`, each verified against
 * its checksum (see `downloadModel`). Progress starts at 0 for each file and ends at the total;
 * in between it is reported every half percent, so the main process can forward each update to
 * a window. Stops at the first failure, with its reason; aborting `signal` cancels.
 */
export async function downloadMissingModels({
  modelsDir,
  models,
  onProgress,
  signal
}: {
  modelsDir: string
  models: ModelFile[]
  onProgress: (progress: DownloadProgress) => void
  signal?: AbortSignal
}): Promise<void> {
  const missing = modelStatuses(modelsDir, models).filter((model) => !model.installed)
  const total = missing.reduce((sum, model) => sum + model.bytes, 0)
  let done = 0
  for (const [fileIndex, model] of missing.entries()) {
    const report = (received: number): void =>
      onProgress({ file: model.file, fileIndex, fileCount: missing.length, received, total })
    report(done)
    let lastReported = done
    await downloadModel(model, modelsDir, {
      signal,
      onProgress: (fileReceived) => {
        const received = done + fileReceived
        if (received - lastReported >= total * PROGRESS_STEP || fileReceived === model.bytes) {
          lastReported = received
          report(received)
        }
      }
    })
    done += model.bytes
  }
}
