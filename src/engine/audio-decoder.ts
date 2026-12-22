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

/** Where a PCM WAV file keeps its samples, and their format. */
export interface WavLayout {
  sampleRate: number
  channels: number
  bitsPerSample: number
  byteRate: number
  /** Byte offset of the first sample (the start of the `data` chunk's payload). */
  dataOffset: number
  dataBytes: number
}

/** Reads a WAV file's format and where its samples are, from its `fmt ` and `data` chunks. */
export async function readWavLayout(path: string): Promise<WavLayout> {
  const file = await open(path, 'r')
  try {
    const header = Buffer.alloc(12)
    await file.read(header, 0, 12, 0)
    if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('Not a WAV file')
    }

    let format: Omit<WavLayout, 'dataOffset' | 'dataBytes'> | undefined
    let position = 12
    const chunkHeader = Buffer.alloc(8)
    for (;;) {
      const { bytesRead } = await file.read(chunkHeader, 0, 8, position)
      if (bytesRead < 8) throw new Error('WAV file has no data chunk')
      const id = chunkHeader.toString('ascii', 0, 4)
      const size = chunkHeader.readUInt32LE(4)
      if (id === 'fmt ') {
        const fmt = Buffer.alloc(16)
        await file.read(fmt, 0, 16, position + 8)
        format = {
          channels: fmt.readUInt16LE(2),
          sampleRate: fmt.readUInt32LE(4),
          byteRate: fmt.readUInt32LE(8),
          bitsPerSample: fmt.readUInt16LE(14)
        }
      } else if (id === 'data') {
        if (!format) throw new Error('WAV data chunk comes before its format')
        return { ...format, dataOffset: position + 8, dataBytes: size }
      }
      position += 8 + size + (size % 2)
    }
  } finally {
    await file.close()
  }
}

/** Reads a WAV file's duration from its `fmt ` and `data` chunks. */
export async function readWavDurationMs(path: string): Promise<number> {
  const { dataBytes, byteRate } = await readWavLayout(path)
  return Math.round((dataBytes / byteRate) * 1000)
}
