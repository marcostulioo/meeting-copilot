// The model files Meeting Copilot downloads (src/shared/models.json): which are installed, and
// downloading one with its checksum verified. Shared by `npm run setup:models` (run by Node
// straight from TypeScript, so this file imports only Node built-ins) and the app's first run.
import { createHash } from 'node:crypto'
import { createWriteStream, statSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { pipeline } from 'node:stream/promises'
// Type-only, so Node erases it when running scripts/setup-models.mts.
import type { ModelFile, ModelStatus } from './types'

export type { ModelFile, ModelStatus }

/**
 * Which of `models` are installed in `dir`, in the order given. A model is installed when its
 * file is there with the expected size; hashing ~550 MB on every launch would be too slow, so
 * the checksum is verified once, when downloading.
 */
export function modelStatuses(dir: string, models: ModelFile[]): ModelStatus[] {
  return models.map((model) => ({
    ...model,
    installed: hasSize(join(dir, model.file), model.bytes)
  }))
}

function hasSize(path: string, bytes: number): boolean {
  try {
    return statSync(path).size === bytes
  } catch {
    return false
  }
}

export interface DownloadOptions {
  /** Called as bytes arrive, with the total received so far for this file. */
  onProgress?: (received: number) => void
  /** Aborting stops the download and removes the partial file. */
  signal?: AbortSignal
}

/**
 * Downloads `model` into `dir` (created if needed), unless it is already installed. The bytes go
 * to a unique `.part` file, hashed on the way, and the file is renamed into place only when its
 * size and SHA-256 match the manifest: an interrupted, truncated or tampered download never
 * leaves a model behind, and two processes downloading the same file don't clash.
 */
export async function downloadModel(
  model: ModelFile,
  dir: string,
  { onProgress, signal }: DownloadOptions = {}
): Promise<'downloaded' | 'present'> {
  const target = join(dir, model.file)
  if (hasSize(target, model.bytes)) return 'present'
  await mkdir(dir, { recursive: true })

  const part = `${target}.${process.pid}-${Date.now()}.part`
  try {
    const response = await fetch(model.url, { signal })
    if (!response.ok || !response.body) {
      throw new Error(`Download of ${model.file} failed: HTTP ${response.status}`)
    }
    const hash = createHash('sha256')
    let received = 0
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk)
        received += chunk.length
        onProgress?.(received)
        done(null, chunk)
      }
    })
    await pipeline(
      Readable.fromWeb(response.body as ReadableStream),
      measure,
      createWriteStream(part),
      {
        signal
      }
    )
    if (received !== model.bytes) {
      throw new Error(
        `Download of ${model.file} is incomplete (${received} of ${model.bytes} bytes)`
      )
    }
    if (hash.digest('hex') !== model.sha256) {
      throw new Error(
        `Download of ${model.file} failed its checksum: the file is not the expected model`
      )
    }
    // Someone else may have finished the same file meanwhile; theirs was verified too. A wrong
    // file in the way (truncated by hand, say) is replaced.
    if (hasSize(target, model.bytes)) await rm(part)
    else await rename(part, target)
    return 'downloaded'
  } catch (error) {
    await rm(part, { force: true })
    throw error
  }
}
