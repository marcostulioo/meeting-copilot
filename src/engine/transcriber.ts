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

/** A segment as whisper-server writes it: times in seconds, text with its leading spaces. */
interface WhisperSegment {
  start: number
  end: number
  text: string
}

interface VerboseJson {
  language?: string
  segments?: WhisperSegment[]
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
      segments: toSegments(result.segments ?? [])
    }
  }

  close(): Promise<void> {
    return this.sidecar.close()
  }
}

/**
 * Turns whisper-server's segments into trimmed Segments with times in milliseconds, dropping
 * blank ones.
 *
 * whisper writes every word with its leading space, so a segment that starts without one
 * finishes the previous segment's last word ("pipel" + "ine quebrou."). Only that fragment
 * moves back to the previous Segment, so the boundary falls between two words; merging whole
 * segments instead would make Segments longer and coarser for Speaker separation, which labels
 * each Segment by its time range. A segment left with nothing but the fragment is dropped and
 * its end time goes to the Segment that took it.
 */
function toSegments(raw: WhisperSegment[]): TranscribedSegment[] {
  const segments: TranscribedSegment[] = []
  let previousText = ''
  for (const { start, end, text } of raw) {
    const last = segments.at(-1)
    const fragment = /^\S+/.exec(text)?.[0]
    const joined =
      last !== undefined && fragment !== undefined && continuesWord(previousText, fragment)
    if (joined) last.text += fragment
    previousText = text

    const rest = (joined ? text.slice(fragment.length) : text).trim()
    const endMs = Math.round(end * 1000)
    if (rest.length > 0) segments.push({ startMs: Math.round(start * 1000), endMs, text: rest })
    else if (joined) last.endMs = Math.max(last.endMs, endMs)
  }
  return segments
}

/**
 * A character of a script written without spaces between words (Chinese, Japanese, Thai…),
 * or of the full-width punctuation those scripts use (。，？).
 */
const UNSPACED_SCRIPT_CHAR =
  '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}\\p{Script=Tibetan}\\u3000-\\u303F\\uFF00-\\uFFEF]'
const ENDS_IN_SPACED_WORD = new RegExp(`(?!${UNSPACED_SCRIPT_CHAR})\\S$`, 'u')
const HAS_UNSPACED = new RegExp(UNSPACED_SCRIPT_CHAR, 'u')
/** Opening brackets and quotes (and Spanish ¿ ¡) start something new, never finish a word. */
const OPENS_SOMETHING = /^[\p{Ps}\p{Pi}¿¡]/u

/**
 * Whether `fragment`, at the start of a segment, finishes the word `previousText` ends with.
 * In scripts without spaces between words a missing space means nothing, so their segments
 * are never joined.
 */
function continuesWord(previousText: string, fragment: string): boolean {
  return (
    ENDS_IN_SPACED_WORD.test(previousText) &&
    !HAS_UNSPACED.test(fragment) &&
    !OPENS_SOMETHING.test(fragment)
  )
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
