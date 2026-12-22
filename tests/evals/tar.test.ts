import { execFile } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { createGunzip } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readTarEntries } from '../../evals/lib/tar'

const run = promisify(execFile)

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'meeting-copilot-tar-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** Builds a .tar.gz with the system's tar: an independent writer of the format. */
async function makeArchive(
  files: Record<string, string | Buffer>,
  format: 'ustar' | 'pax' | 'gnutar',
  entries: string[] = Object.keys(files)
): Promise<string> {
  const content = join(dir, 'content')
  for (const [name, data] of Object.entries(files)) {
    await mkdir(join(content, name, '..'), { recursive: true })
    await writeFile(join(content, name), data)
  }
  const archive = join(dir, 'archive.tar.gz')
  await run('tar', ['--format', format, '-czf', archive, '-C', content, ...entries], {
    env: { ...process.env, COPYFILE_DISABLE: '1' }
  })
  return archive
}

const entriesOf = async (archive: string): Promise<Record<string, string>> => {
  const entries: Record<string, string> = {}
  for await (const entry of readTarEntries(createReadStream(archive).pipe(createGunzip()))) {
    entries[entry.name] = entry.data.toString('utf8')
  }
  return entries
}

describe('readTarEntries', () => {
  it('yields each file of an archive with its name and content', async () => {
    const archive = await makeArchive(
      { 'test/a.wav': 'first', 'test/b.wav': 'x'.repeat(1500) },
      'ustar'
    )
    expect(await entriesOf(archive)).toEqual({
      'test/a.wav': 'first',
      'test/b.wav': 'x'.repeat(1500)
    })
  })

  it('reads names longer than 100 characters from pax headers', async () => {
    const longName = `test/${'n'.repeat(120)}.wav`
    const archive = await makeArchive({ [longName]: 'long' }, 'pax')
    expect(await entriesOf(archive)).toEqual({ [longName]: 'long' })
  })

  it('lets the caller stop early without reading the rest', async () => {
    const archive = await makeArchive({ 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c' }, 'ustar')
    const names: string[] = []
    for await (const entry of readTarEntries(createReadStream(archive).pipe(createGunzip()))) {
      names.push(entry.name)
      if (names.length === 2) break
    }
    expect(names).toEqual(['a.txt', 'b.txt'])
  })

  it('reads names longer than 100 characters from GNU long-name entries', async () => {
    const longName = `test/${'g'.repeat(120)}.wav`
    const archive = await makeArchive({ [longName]: 'gnu' }, 'gnutar')
    expect(await entriesOf(archive)).toEqual({ [longName]: 'gnu' })
  })

  it('skips directory entries', async () => {
    const archive = await makeArchive({ 'test/a.wav': 'a' }, 'ustar', ['test'])
    expect(await entriesOf(archive)).toEqual({ 'test/a.wav': 'a' })
  })

  it('fails on an archive cut in the middle of a file', async () => {
    const plain = join(dir, 'cut.tar')
    await writeFile(join(dir, 'big.txt'), 'x'.repeat(4000))
    await run('tar', ['--format', 'ustar', '-cf', plain, '-C', dir, 'big.txt'], {
      env: { ...process.env, COPYFILE_DISABLE: '1' }
    })
    const cut = (await readFile(plain)).subarray(0, 512 + 1024)
    const read = async (): Promise<void> => {
      for await (const _ of readTarEntries(Readable.from([cut]))) void _
    }
    await expect(read()).rejects.toThrow(/ends in the middle of an entry/)
  })
})
