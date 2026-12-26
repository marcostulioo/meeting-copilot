import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { request } from 'node:http'
import { Readable } from 'node:stream'
import { littleEndianBytes, wavHeader } from './live-recording'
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

/**
 * A piece of live audio transcribed on its own (see `Transcriber.transcribeSamples`), with what
 * it takes to join a word split between it and the piece before.
 */
/**
 * The start of a piece of audio that finishes the previous piece's last word ("ine" after
 * "pipel"), to be appended to the previous piece's last Segment; `endMs` is set when nothing
 * else came with it, so that Segment now ends there.
 */
export interface CarriedWord {
  text: string
  endMs: number | null
}

export interface ChunkTranscription extends Transcription {
  /** The end of the previous piece's last word, if any. Only when `previousText` was given. */
  carried: CarriedWord | null
  /** What this piece's transcript ends with, to pass as `previousText` with the next piece. */
  lastText: string
}

/** Turns 16 kHz mono audio into timed text. */
export interface Transcriber {
  /** Transcribes a WAV file. */
  transcribe(wavPath: string): Promise<Transcription>
  /**
   * Transcribes 16 kHz mono 16-bit samples (no file involved). `previousText` is the `lastText`
   * of the piece of audio that came right before, so a word split between them is joined.
   */
  transcribeSamples(samples: Int16Array, previousText?: string): Promise<ChunkTranscription>
  /** Starts whisper-server ahead of the first request, so that one does not wait for it. */
  warmUp(): Promise<void>
  /**
   * Stops whisper-server now if it has no work, instead of after its idle timeout, so something
   * that must not share memory with it can run; does nothing while it has work.
   */
  stopIfIdle(): Promise<void>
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

export interface WhisperServerTranscriberOptions extends WhisperSidecarOptions {
  /**
   * The initial prompt for the next request (the Vocabulary), read for each one so a change in
   * Settings applies at once; null for none.
   */
  initialPrompt?: () => string | null
}

/** Transcriber backed by whisper.cpp's `whisper-server`, run as an on-demand sidecar. */
export class WhisperServerTranscriber implements Transcriber {
  private readonly sidecar: WhisperSidecar
  private readonly initialPrompt: () => string | null

  constructor({ initialPrompt, ...options }: WhisperServerTranscriberOptions) {
    this.sidecar = new WhisperSidecar(options)
    this.initialPrompt = initialPrompt ?? (() => null)
  }

  async transcribe(wavPath: string): Promise<Transcription> {
    const { size } = await stat(wavPath)
    const { language, segments } = await this.infer({ size, read: () => createReadStream(wavPath) })
    return { language, segments }
  }

  async transcribeSamples(samples: Int16Array, previousText = ''): Promise<ChunkTranscription> {
    const wav = Buffer.concat([wavHeader(samples.byteLength), littleEndianBytes(samples)])
    return this.infer({ size: wav.length, read: () => [wav] }, previousText)
  }

  async warmUp(): Promise<void> {
    await this.sidecar.use(async () => undefined)
  }

  private async infer(wav: WavBody, previousText = ''): Promise<ChunkTranscription> {
    const result = (await this.sidecar.use((url) =>
      postInference(`${url}/inference`, wav, {
        response_format: 'verbose_json',
        temperature: '0.0',
        ...this.promptFields()
      })
    )) as VerboseJson

    if (result.error) throw new Error(`whisper-server could not transcribe: ${result.error}`)
    return { language: result.language ?? null, ...toSegments(result.segments ?? [], previousText) }
  }

  stopIfIdle(): Promise<void> {
    return this.sidecar.stopIfIdle()
  }

  close(): Promise<void> {
    return this.sidecar.close()
  }

  /**
   * The initial prompt, carried: whisper.cpp otherwise conditions only the first 30 s window
   * on it, and later windows on the text transcribed before them, so a name said after the
   * first half-minute of a Meeting would never see the Vocabulary.
   */
  private promptFields(): Record<string, string> {
    const prompt = this.initialPrompt()
    return prompt === null ? {} : { prompt, carry_initial_prompt: 'true' }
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
 *
 * Live audio is transcribed in pieces, and a word can be split between two of them: with the
 * previous piece's last text as `previousText`, a fragment that finishes its word is `carried`
 * back to it by the same rule.
 */
function toSegments(
  raw: WhisperSegment[],
  previousText = ''
): Pick<ChunkTranscription, 'segments' | 'carried' | 'lastText'> {
  // Stands for the previous piece's last Segment, so its word can be finished like any other.
  const previousPiece: TranscribedSegment = { startMs: 0, endMs: -1, text: '' }
  const segments: TranscribedSegment[] = previousText ? [previousPiece] : []
  let lastText = previousText
  for (const { start, end, text } of raw) {
    const last = segments.at(-1)
    const fragment = /^\S+/.exec(text)?.[0]
    const joined =
      last !== undefined && fragment !== undefined && continuesWord(lastText, fragment)
    if (joined) last.text += fragment
    lastText = text

    const rest = (joined ? text.slice(fragment.length) : text).trim()
    const endMs = Math.round(end * 1000)
    if (rest.length > 0) segments.push({ startMs: Math.round(start * 1000), endMs, text: rest })
    else if (joined) last.endMs = Math.max(last.endMs, endMs)
  }
  const carried =
    previousPiece.text === ''
      ? null
      : { text: previousPiece.text, endMs: previousPiece.endMs < 0 ? null : previousPiece.endMs }
  return {
    segments: segments.filter((segment) => segment !== previousPiece),
    carried,
    lastText: raw.length > 0 ? lastText : ''
  }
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

/** A WAV file's bytes: how many, and a way to read them (streamed from disk, or from memory). */
interface WavBody {
  size: number
  read(): AsyncIterable<Buffer> | Iterable<Buffer>
}

/**
 * POSTs the WAV as multipart/form-data, streaming it. Uses `node:http` rather than fetch
 * because transcribing a long Meeting can take longer than fetch's default headers timeout.
 */
async function postInference(url: string, wav: WavBody, fields: Record<string, string>): Promise<unknown> {
  const boundary = `meeting-copilot-${randomUUID()}`
  const head =
    Object.entries(fields)
      .map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)
      .join('') +
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n`
  const tail = `\r\n--${boundary}--\r\n`
  const { size } = wav

  const body = Readable.from(
    (async function* () {
      yield Buffer.from(head)
      yield* wav.read()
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
