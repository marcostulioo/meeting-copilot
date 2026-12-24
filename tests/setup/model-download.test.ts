import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { downloadModel } from '../../src/setup/model-files'
import { ModelServer, sha256 } from './model-server'

const server = new ModelServer()
beforeAll(() => server.start())
afterAll(() => server.stop())

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'model-download-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('downloadModel', () => {
  it('saves the model in the folder, creating it, and reports the bytes received', async () => {
    const model = server.serve('vad.bin', 'a small voice activity model')
    const target = join(dir, 'models')
    const progress: number[] = []

    const result = await downloadModel(model, target, {
      onProgress: (received) => progress.push(received)
    })

    expect(result).toBe('downloaded')
    expect(readFileSync(join(target, 'vad.bin'), 'utf8')).toBe('a small voice activity model')
    expect(progress.length).toBeGreaterThan(1)
    expect(progress.at(-1)).toBe(model.bytes)
  })

  it('throws away a download whose checksum does not match, leaving no file behind', async () => {
    const model = server.serve('tampered.bin', 'not the expected model', {
      sha256: sha256('the expected model')
    })

    await expect(downloadModel(model, dir)).rejects.toThrow(/tampered\.bin.*checksum/i)
    expect(readdirSync(dir)).toEqual([])
  })

  it('refuses a download of the wrong size', async () => {
    const model = server.serve('short.bin', 'short', { bytes: 999 })

    await expect(downloadModel(model, dir)).rejects.toThrow(/short\.bin.*5 of 999 bytes/)
    expect(readdirSync(dir)).toEqual([])
  })

  it('reports an HTTP error with the file name', async () => {
    await expect(downloadModel(server.missing('gone.bin'), dir)).rejects.toThrow(
      /gone\.bin.*HTTP 404/
    )
    expect(readdirSync(dir)).toEqual([])
  })

  it('skips a model that is already installed, without downloading it', async () => {
    const model = server.serve('present.bin', 'present')
    writeFileSync(join(dir, 'present.bin'), 'present')
    const before = server.requests.length

    expect(await downloadModel(model, dir)).toBe('present')
    expect(server.requests.length).toBe(before)
  })

  it('stops when canceled, removing the partial file', async () => {
    const model = server.serve('big.bin', 'a model large enough to be canceled midway')
    server.hold()
    const controller = new AbortController()
    const download = downloadModel(model, dir, {
      signal: controller.signal,
      onProgress: () => controller.abort()
    })

    await expect(download).rejects.toThrow(/abort/i)
    server.release()
    expect(readdirSync(dir)).toEqual([])
  })
})
