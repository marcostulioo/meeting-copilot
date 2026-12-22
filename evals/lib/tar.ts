// A minimal streaming reader of tar archives (ustar, with pax and GNU long names), enough to
// pull a few files out of a large remote .tar.gz and stop downloading once they are found.

export interface TarEntry {
  name: string
  data: Buffer
}

const BLOCK = 512

const field = (header: Buffer, start: number, length: number): string => {
  const raw = header.subarray(start, start + length)
  const end = raw.indexOf(0)
  return raw.toString('utf8', 0, end < 0 ? length : end)
}

/** The "path" record of a pax extended header ("<length> path=<value>\n" records). */
function paxPath(data: Buffer): string | undefined {
  for (const record of data.toString('utf8').split('\n')) {
    const match = /^\d+ path=(.*)$/.exec(record)
    if (match) return match[1]
  }
  return undefined
}

/**
 * Yields the regular files of an uncompressed tar stream, in archive order. Breaking out of
 * the loop stops reading the stream.
 */
export async function* readTarEntries(stream: AsyncIterable<Buffer>): AsyncGenerator<TarEntry> {
  let buffered = Buffer.alloc(0)
  const iterator = stream[Symbol.asyncIterator]()

  /** Reads exactly `bytes` bytes, or returns undefined at the end of the stream. */
  async function read(bytes: number): Promise<Buffer | undefined> {
    while (buffered.length < bytes) {
      const next = await iterator.next()
      if (next.done) return undefined
      buffered = Buffer.concat([buffered, next.value])
    }
    const chunk = buffered.subarray(0, bytes)
    buffered = buffered.subarray(bytes)
    return chunk
  }

  let nextName: string | undefined
  try {
    for (;;) {
      const header = await read(BLOCK)
      // The archive ends with zero blocks.
      if (!header || header.every((byte) => byte === 0)) return
      const size = parseInt(field(header, 124, 12).trim() || '0', 8)
      const type = String.fromCharCode(header[156] || 48) // NUL means a regular file, like "0"
      const data = await read(Math.ceil(size / BLOCK) * BLOCK)
      if (!data) throw new Error('The tar archive ends in the middle of an entry')
      const content = Buffer.from(data.subarray(0, size))

      if (type === 'x') {
        nextName = paxPath(content) ?? nextName
      } else if (type === 'L') {
        nextName = field(content, 0, content.length)
      } else if (type === '0') {
        const prefix = field(header, 345, 155)
        const name = field(header, 0, 100)
        yield { name: nextName ?? (prefix ? `${prefix}/${name}` : name), data: content }
        nextName = undefined
      } else {
        // Directories, links and global headers carry no file to return.
        nextName = undefined
      }
    }
  } finally {
    await iterator.return?.()
  }
}
