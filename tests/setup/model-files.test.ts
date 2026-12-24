import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { modelStatuses, type ModelFile } from '../../src/setup/model-files'

const vad: ModelFile = {
  file: 'vad.bin',
  url: 'http://127.0.0.1/vad.bin',
  bytes: 5,
  sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
}
const whisper: ModelFile = { ...vad, file: 'whisper.bin', bytes: 11 }

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'model-files-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('modelStatuses', () => {
  it('reports each model as installed or missing, in the order asked', () => {
    writeFileSync(join(dir, 'vad.bin'), 'hello')

    expect(modelStatuses(dir, [whisper, vad])).toEqual([
      { ...whisper, installed: false },
      { ...vad, installed: true }
    ])
  })

  it('counts a file of the wrong size as missing, so a truncated model is downloaded again', () => {
    writeFileSync(join(dir, 'whisper.bin'), 'hello')

    expect(modelStatuses(dir, [whisper])[0].installed).toBe(false)
  })

  it('reports every model as missing when the models folder does not exist yet', () => {
    expect(modelStatuses(join(dir, 'nowhere'), [vad])[0].installed).toBe(false)
  })
})
