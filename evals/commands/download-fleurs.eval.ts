// npm run eval:download-fleurs
//
// Downloads the public Portuguese WER set: the first recordings (one per sentence) of
// FLEURS' pt_br test split, at a pinned revision. The archive is streamed and the download
// stops once enough clips are found (~17 MB downloaded of a 620 MB archive; 21 MB of WAV). Audio goes to
// evals/datasets/fleurs-pt-br/audio/ (not committed); the manifest with the references and
// checksums is committed, so the WER eval can tell when the audio differs.
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { createGunzip } from 'node:zlib'
import { test } from 'vitest'
import { FleursSelection, parseFleursTsv } from '../lib/fleurs'
import { readTarEntries } from '../lib/tar'
import { FLEURS_DIR } from './environment'
import { FLEURS_SOURCE, type FleursManifest } from './fleurs-manifest'

/** Enough clips for a stable WER (~3 min of speech) while keeping the download small. */
const CLIP_COUNT = 25

async function download(path: string): Promise<Response> {
  const url = `${FLEURS_SOURCE.baseUrl}/resolve/${FLEURS_SOURCE.revision}/${path}`
  const response = await fetch(url)
  if (!response.ok || !response.body)
    throw new Error(`Download of ${url} failed: HTTP ${response.status}`)
  return response
}

test('download the FLEURS pt-BR subset', async () => {
  const tsv = await (await download('data/pt_br/test.tsv')).text()
  const selection = new FleursSelection(parseFleursTsv(tsv), CLIP_COUNT)

  const audioDir = join(FLEURS_DIR, 'audio')
  await mkdir(audioDir, { recursive: true })
  const archive = await download('data/pt_br/audio/test.tar.gz')
  const abort = new AbortController()
  const tar = Readable.fromWeb(archive.body as ReadableStream, { signal: abort.signal }).pipe(
    createGunzip()
  )
  const checksums = new Map<string, string>()
  try {
    for await (const entry of readTarEntries(tar)) {
      const recording = selection.offer(entry.name)
      if (!recording) continue
      await writeFile(join(audioDir, recording.file), entry.data)
      checksums.set(recording.file, createHash('sha256').update(entry.data).digest('hex'))
      console.log(`✓ ${recording.file} (${selection.picked.length}/${CLIP_COUNT})`)
      if (selection.complete) break
    }
  } finally {
    // Stop downloading the rest of the archive.
    abort.abort()
    tar.destroy()
  }
  if (!selection.complete)
    throw new Error(`Found only ${selection.picked.length} of ${CLIP_COUNT} clips`)

  const manifest: FleursManifest = {
    ...FLEURS_SOURCE,
    clips: selection.picked.map((recording) => ({
      ...recording,
      sha256: checksums.get(recording.file)!
    }))
  }
  await writeFile(join(FLEURS_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
})
