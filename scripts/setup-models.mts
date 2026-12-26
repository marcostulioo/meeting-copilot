// Downloads the models Meeting Copilot needs into the app data folder.
//
//   npm run setup:models                     Whisper large-v3-turbo (q5_0) + Silero VAD
//                                            + Speaker separation (pyannote segmentation 3.0
//                                            and the 3D-Speaker CAM++ speaker-embedding model)
//                                            + search by meaning (multilingual-e5-small int8
//                                            and its tokenizer)
//   npm run setup:models -- --with-test-model  also the smaller model the tests prefer
//   npm run setup:models -- --test-models-only only what the tests need (the smaller Whisper
//                                            model, VAD, Speaker separation and search by
//                                            meaning), without the app's large
//                                            model: used by CI
//   npm run setup:models -- --whisper <file>    also another Whisper model the app can transcribe
//                                            with (picked in Settings), e.g. ggml-small.bin; the
//                                            known ones are listed in src/shared/models.json
//   npm run setup:models -- --dir <folder>      download somewhere else
//
// Files already there with the right size are skipped. Each download is checked against the
// size and SHA-256 in src/shared/models.json and renamed into place only when both match (see
// src/setup/model-files.ts, which the packaged app's first run uses too), so an interrupted,
// truncated or tampered download never leaves a model behind.
import { homedir } from 'node:os'
import { join } from 'node:path'
import models from '../src/shared/models.json' with { type: 'json' }
import { downloadModel, type ModelFile } from '../src/setup/model-files.ts'

const defaultModelsDir = join(
  homedir(),
  'Library',
  'Application Support',
  'Meeting Copilot',
  'models'
)

function parseArgs(argv: string[]): {
  dir: string
  withAppModel: boolean
  withTestModel: boolean
  extraWhisper: ModelFile | undefined
} {
  const valueOf = (flag: string): string | undefined => {
    const index = argv.indexOf(flag)
    return index >= 0 ? argv[index + 1] : undefined
  }
  const testModelsOnly = argv.includes('--test-models-only')
  const whisperFile = valueOf('--whisper')
  const extraWhisper = whisperFile && models.whisperModels.find((m) => m.file === whisperFile)
  if (whisperFile && !extraWhisper) {
    const known = models.whisperModels.map((m) => m.file).join(', ')
    throw new Error(`Unknown Whisper model "${whisperFile}". Known models: ${known}`)
  }
  return {
    dir: valueOf('--dir') || defaultModelsDir,
    withAppModel: !testModelsOnly,
    withTestModel: testModelsOnly || argv.includes('--with-test-model'),
    extraWhisper: extraWhisper || undefined
  }
}

function formatMb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(0)} MB`
}

async function download(model: ModelFile, dir: string): Promise<void> {
  let started = false
  let lastReport = 0
  const result = await downloadModel(model, dir, {
    onProgress: (received) => {
      if (!started) console.log(`↓ ${model.file} (${formatMb(model.bytes)})`)
      started = true
      if (received - lastReport > model.bytes / 20) {
        lastReport = received
        process.stdout.write(`  ${Math.round((received / model.bytes) * 100)}%\r`)
      }
    }
  })
  console.log(
    result === 'present'
      ? `✓ ${model.file} already present, skipping`
      : `✓ ${model.file} saved (checksum verified)`
  )
}

async function main(): Promise<void> {
  const { dir, withAppModel, withTestModel, extraWhisper } = parseArgs(process.argv.slice(2))
  console.log(`Models folder: ${dir}`)

  const wanted: ModelFile[] = [
    models.vad,
    models.speakerSegmentation,
    models.speakerEmbedding,
    models.embedding.model,
    models.embedding.tokenizer
  ]
  if (withAppModel) wanted.unshift(models.whisper)
  if (withTestModel) wanted.push(models.testWhisper)
  if (extraWhisper && !wanted.some((model) => model.file === extraWhisper.file)) {
    wanted.push(extraWhisper)
  }
  for (const model of wanted) {
    await download(model, dir)
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
