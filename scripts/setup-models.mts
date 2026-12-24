// Downloads the models Meeting Copilot needs into the app data folder.
//
//   npm run setup:models                     Whisper large-v3-turbo (q5_0) + Silero VAD
//                                            + Speaker separation (pyannote segmentation 3.0
//                                            and the 3D-Speaker CAM++ speaker-embedding model)
//   npm run setup:models -- --with-test-model  also the smaller model the tests prefer
//   npm run setup:models -- --test-models-only only what the tests need (the smaller Whisper
//                                            model, VAD and Speaker separation), without the
//                                            app's large model: used by CI
//   npm run setup:models -- --whisper <file>    also another Whisper model the app can transcribe
//                                            with (picked in Settings), e.g. ggml-small.bin; the
//                                            known ones are listed in src/shared/models.json
//   npm run setup:models -- --dir <folder>      download somewhere else
//
// Files that already exist are skipped. Each download goes to a unique `.part`
// file and is renamed only when complete, so an interrupted run (or another
// process downloading into the same folder) never leaves a truncated model.
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import models from '../src/shared/models.json' with { type: 'json' }

interface ModelFile {
  file: string
  url: string
}

const defaultModelsDir = join(homedir(), 'Library', 'Application Support', 'Meeting Copilot', 'models')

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
  const target = join(dir, model.file)
  if (existsSync(target)) {
    console.log(`✓ ${model.file} already present, skipping`)
    return
  }

  const part = `${target}.${process.pid}.part`
  const response = await fetch(model.url)
  if (!response.ok || !response.body) {
    throw new Error(`Download of ${model.file} failed: HTTP ${response.status}`)
  }
  const total = Number(response.headers.get('content-length') ?? 0)
  console.log(`↓ ${model.file} (${total ? formatMb(total) : 'unknown size'})`)

  let received = 0
  let lastReport = 0
  const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)
  body.on('data', (chunk: Buffer) => {
    received += chunk.length
    if (total && received - lastReport > total / 20) {
      lastReport = received
      process.stdout.write(`  ${Math.round((received / total) * 100)}%\r`)
    }
  })

  try {
    await pipeline(body, createWriteStream(part))
    const { size } = await stat(part)
    if (total && size !== total) {
      throw new Error(`Download of ${model.file} is incomplete (${size} of ${total} bytes)`)
    }
    if (existsSync(target)) {
      // Someone else finished the same file while we were downloading.
      await rm(part)
    } else {
      await rename(part, target)
    }
    console.log(`✓ ${model.file} saved`)
  } catch (error) {
    await rm(part, { force: true })
    throw error
  }
}

async function main(): Promise<void> {
  const { dir, withAppModel, withTestModel, extraWhisper } = parseArgs(process.argv.slice(2))
  await mkdir(dir, { recursive: true })
  console.log(`Models folder: ${dir}`)

  const wanted: ModelFile[] = [models.vad, models.speakerSegmentation, models.speakerEmbedding]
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
