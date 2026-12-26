import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  checkSetup,
  downloadMissingModels,
  requiredModels,
  type DownloadProgress
} from '../../src/setup/first-run'
import { ModelServer } from './model-server'

const server = new ModelServer()
beforeAll(() => server.start())
afterAll(() => server.stop())

let dir: string
let modelsDir: string
let whisperServer: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'first-run-'))
  modelsDir = join(dir, 'models')
  mkdirSync(join(dir, 'bin'))
  whisperServer = join(dir, 'bin', 'whisper-server')
  writeFileSync(whisperServer, '#!/bin/sh\n')
  chmodSync(whisperServer, 0o755)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('checkSetup', () => {
  it('is ready when whisper-server and every model are installed', () => {
    const vad = server.serve('vad.bin', 'vad')
    mkdirSync(modelsDir)
    writeFileSync(join(modelsDir, 'vad.bin'), 'vad')

    const status = checkSetup({ whisperServerPath: whisperServer, modelsDir, models: [vad] })

    expect(status.ready).toBe(true)
    expect(status.whisperServer).toEqual({ installed: true, path: whisperServer })
    expect(status.models).toEqual([{ ...vad, installed: true }])
  })

  it('is not ready while a model is missing', () => {
    const vad = server.serve('vad.bin', 'vad')

    const status = checkSetup({ whisperServerPath: whisperServer, modelsDir, models: [vad] })

    expect(status.ready).toBe(false)
    expect(status.models[0].installed).toBe(false)
  })

  it('is not ready without whisper-server at the path it would be started from', () => {
    const status = checkSetup({
      whisperServerPath: '/opt/nowhere/whisper-server',
      modelsDir,
      models: []
    })

    expect(status.ready).toBe(false)
    expect(status.whisperServer.installed).toBe(false)
  })

  it('looks a bare command name up on the PATH, as starting it would', () => {
    const found = checkSetup({
      whisperServerPath: 'whisper-server',
      modelsDir,
      models: [],
      pathEnv: `/opt/nowhere:${join(dir, 'bin')}`
    })
    const notFound = checkSetup({
      whisperServerPath: 'whisper-server',
      modelsDir,
      models: [],
      pathEnv: '/opt/nowhere'
    })

    expect(found.whisperServer).toEqual({ installed: true, path: whisperServer })
    expect(notFound.whisperServer).toEqual({ installed: false, path: 'whisper-server' })
  })

  it('does not count a file that cannot be run as whisper-server', () => {
    chmodSync(whisperServer, 0o644)

    const status = checkSetup({ whisperServerPath: whisperServer, modelsDir, models: [] })

    expect(status.whisperServer.installed).toBe(false)
  })
})

describe('downloadMissingModels', () => {
  it('downloads only the missing models, reporting progress over all of them', async () => {
    const present = server.serve('present.bin', 'already here')
    const vad = server.serve('vad.bin', 'a voice activity model')
    const whisper = server.serve('whisper.bin', 'a much larger transcription model')
    mkdirSync(modelsDir)
    writeFileSync(join(modelsDir, 'present.bin'), 'already here')
    const progress: DownloadProgress[] = []

    await downloadMissingModels({
      modelsDir,
      models: [present, vad, whisper],
      onProgress: (update) => progress.push(update)
    })

    expect(readFileSync(join(modelsDir, 'vad.bin'), 'utf8')).toBe('a voice activity model')
    expect(readFileSync(join(modelsDir, 'whisper.bin'), 'utf8')).toBe(
      'a much larger transcription model'
    )
    expect(server.requests).not.toContain('present.bin')
    const total = vad.bytes + whisper.bytes
    expect(progress[0]).toEqual({ file: 'vad.bin', fileIndex: 0, fileCount: 2, received: 0, total })
    expect(progress.map((update) => update.file)).toContain('whisper.bin')
    expect(progress.at(-1)).toEqual({
      file: 'whisper.bin',
      fileIndex: 1,
      fileCount: 2,
      received: total,
      total
    })
    const received = progress.map((update) => update.received)
    expect(received).toEqual([...received].sort((a, b) => a - b))
  })

  it('stops at the first model that fails, with its reason', async () => {
    const broken = server.missing('broken.bin')
    const after = server.serve('after.bin', 'never reached')

    await expect(
      downloadMissingModels({ modelsDir, models: [broken, after], onProgress: () => {} })
    ).rejects.toThrow(/broken\.bin.*HTTP 404/)
    expect(server.requests).not.toContain('after.bin')
  })
})

describe('requiredModels', () => {
  const turbo = server.missing('whisper.bin')
  const small = server.missing('small.bin')
  const manifest = {
    whisper: turbo,
    vad: server.missing('vad.bin'),
    testWhisper: small,
    speakerSegmentation: server.missing('segmentation.onnx'),
    speakerEmbedding: server.missing('embedding.onnx'),
    whisperModels: [turbo, small],
    embedding: {
      model: server.missing('e5.onnx'),
      tokenizer: server.missing('e5-tokenizer.json')
    }
  }
  const files = (models: { file: string }[]): string[] => models.map((model) => model.file)

  it('is the default Whisper model, VAD, the two Speaker separation models and search by meaning’s', () => {
    expect(files(requiredModels(manifest, { env: {}, pickedWhisperModel: null }))).toEqual([
      'whisper.bin',
      'vad.bin',
      'segmentation.onnx',
      'embedding.onnx',
      'e5.onnx',
      'e5-tokenizer.json'
    ])
  })

  it('needs the Whisper model picked in Settings instead of the default', () => {
    expect(files(requiredModels(manifest, { env: {}, pickedWhisperModel: 'small.bin' }))).toEqual([
      'small.bin',
      'vad.bin',
      'segmentation.onnx',
      'embedding.onnx',
      'e5.onnx',
      'e5-tokenizer.json'
    ])
  })

  it('falls back to the default for a picked model it does not know', () => {
    expect(files(requiredModels(manifest, { env: {}, pickedWhisperModel: 'unknown.bin' }))[0]).toBe(
      'whisper.bin'
    )
  })

  it('leaves Whisper out when MEETING_COPILOT_WHISPER_MODEL points at another model', () => {
    const env = { MEETING_COPILOT_WHISPER_MODEL: '/models/other.bin' }

    expect(files(requiredModels(manifest, { env, pickedWhisperModel: null }))).toEqual([
      'vad.bin',
      'segmentation.onnx',
      'embedding.onnx',
      'e5.onnx',
      'e5-tokenizer.json'
    ])
  })
})
