import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { request } from 'node:http'
import { Readable } from 'node:stream'
import { WhisperSidecar, type WhisperSidecarOptions } from './whisper-sidecar'

export interface TranscribedSegment {
  startMs: number
  endMs: number
  text: string
}

export interface Transcription {
  /** Language detected by the model, e.g. "portuguese". */
  language: string | null
  segments: TranscribedSegment[]
}

/** Turns a 16 kHz mono WAV file into timed text. */
export interface Transcriber {
  transcribe(wavPath: string): Promise<Transcription>
  close(): Promise<void>
}

interface VerboseJson {
  language?: string
  segments?: { start: number; end: number; text: string }[]
  error?: string
}

/** Transcriber backed by whisper.cpp's `whisper-server`, run as an on-demand sidecar. */
export class WhisperServerTranscriber implements Transcriber {
  private readonly sidecar: WhisperSidecar

  constructor(options: WhisperSidecarOptions) {
    this.sidecar = new WhisperSidecar(options)
  }

  async transcribe(wavPath: string): Promise<Transcription> {
    const result = (await this.sidecar.use((url) =>
      postInference(`${url}/inference`, wavPath, {
        response_format: 'verbose_json',
        temperature: '0.0'
      })
    )) as VerboseJson

    if (result.error) throw new Error(`whisper-server could not transcribe: ${result.error}`)
    return {
      language: result.language ?? null,
      segments: (result.segments ?? [])
        .map((s) => ({
          startMs: Math.round(s.start * 1000),
          endMs: Math.round(s.end * 1000),
          text: s.text.trim()
        }))
        .filter((s) => s.text.length > 0)
    }
  }

  close(): Promise<void> {
    return this.sidecar.close()
  }
}

/**
 * POSTs the WAV file as multipart/form-data, streaming it from disk. Uses `node:http`
 * rather than fetch because transcribing a long Meeting can take longer than fetch's
 * default headers timeout.
 */
async function postInference(url: string, wavPath: string, fields: Record<string, string>): Promise<unknown> {
  const boundary = `meeting-copilot-${randomUUID()}`
  const head =
    Object.entries(fields)
      .map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)
      .join('') +
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n`
  const tail = `\r\n--${boundary}--\r\n`
  const { size } = await stat(wavPath)

  const body = Readable.from(
    (async function* () {
      yield Buffer.from(head)
      yield* createReadStream(wavPath)
      yield Buffer.from(tail)
    })()
  )

  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': Buffer.byteLength(head) + size + Buffer.byteLength(tail)
        }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('error', reject)
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          if (res.statusCode !== 200) {
            reject(new Error(`whisper-server answered HTTP ${res.statusCode}: ${text.slice(0, 200)}`))
            return
          }
          try {
            resolve(JSON.parse(text))
          } catch {
            reject(new Error(`whisper-server returned invalid JSON: ${text.slice(0, 200)}`))
          }
        })
      }
    )
    req.on('error', reject)
    body.on('error', (error) => req.destroy(error))
    body.pipe(req)
  })
}
