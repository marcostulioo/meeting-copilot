import { execFile } from 'node:child_process'
import { open } from 'node:fs/promises'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Turns an audio file into the 16 kHz mono 16-bit WAV that whisper-server expects. */
export interface AudioDecoder {
  /** Writes `outputPath` and returns the audio's duration. */
  toWhisperWav(inputPath: string, outputPath: string): Promise<{ durationMs: number }>
}

/**
 * Decoder backed by macOS's built-in `afconvert`, which reads mp3, m4a/aac and wav.
 * Using it avoids an ffmpeg dependency (whisper-server's own `--convert` needs ffmpeg).
 */
export class AfconvertDecoder implements AudioDecoder {
  async toWhisperWav(inputPath: string, outputPath: string): Promise<{ durationMs: number }> {
    try {
      await execFileAsync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', inputPath, outputPath])
    } catch (error) {
      const stderr = (error as { stderr?: string }).stderr?.trim()
      throw new Error(`Could not decode the audio file${stderr ? `: ${stderr}` : ''}`)
    }
    return { durationMs: await readWavDurationMs(outputPath) }
  }
}

/** Reads a WAV file's duration from its `fmt ` and `data` chunks. */
export async function readWavDurationMs(path: string): Promise<number> {
  const file = await open(path, 'r')
  try {
    const header = Buffer.alloc(12)
    await file.read(header, 0, 12, 0)
    if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('Not a WAV file')
    }

    let byteRate = 0
    let position = 12
    const chunkHeader = Buffer.alloc(8)
    for (;;) {
      const { bytesRead } = await file.read(chunkHeader, 0, 8, position)
      if (bytesRead < 8) throw new Error('WAV file has no data chunk')
      const id = chunkHeader.toString('ascii', 0, 4)
      const size = chunkHeader.readUInt32LE(4)
      if (id === 'fmt ') {
        const fmt = Buffer.alloc(12)
        await file.read(fmt, 0, 12, position + 8)
        byteRate = fmt.readUInt32LE(8)
      } else if (id === 'data') {
        if (!byteRate) throw new Error('WAV data chunk comes before its format')
        return Math.round((size / byteRate) * 1000)
      }
      position += 8 + size + (size % 2)
    }
  } finally {
    await file.close()
  }
}
