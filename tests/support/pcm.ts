import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Channel, MeetingEngine } from '../../src/engine'

const execFileAsync = promisify(execFile)

/** Live audio is 16 kHz mono 16-bit PCM. */
export const SAMPLE_RATE = 16_000
/** Capture delivers frames of about 100 ms; tests append audio the same way. */
const FRAME_SAMPLES = 1_600

/** `ms` of digital silence: what a Channel delivers when its capture is broken. */
export const zeros = (ms: number): Int16Array => new Int16Array((ms * SAMPLE_RATE) / 1000)

/** `ms` of a quiet tone (440 Hz unless given): audio that is not silence, though not speech either. */
export function tone(ms: number, hz = 440): Int16Array {
  const samples = new Int16Array((ms * SAMPLE_RATE) / 1000)
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.round(3_000 * Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE))
  }
  return samples
}

/** Joins pieces of audio, e.g. `concat(speech, zeros(2_000))`. */
export function concat(...pieces: Int16Array[]): Int16Array {
  const out = new Int16Array(pieces.reduce((total, piece) => total + piece.length, 0))
  let offset = 0
  for (const piece of pieces) {
    out.set(piece, offset)
    offset += piece.length
  }
  return out
}

/** Appends `samples` to one Channel of the Meeting in ~100 ms frames, as live capture does. */
export function appendInFrames(
  engine: MeetingEngine,
  meetingId: string,
  channel: Channel,
  samples: Int16Array
): void {
  for (let start = 0; start < samples.length; start += FRAME_SAMPLES) {
    engine.appendAudio(meetingId, channel, samples.subarray(start, start + FRAME_SAMPLES))
  }
}

/**
 * Appends both Channels' audio frame by frame, alternating, as live capture delivers them, so
 * neither Channel falls behind the other.
 */
export function appendBothInFrames(
  engine: MeetingEngine,
  meetingId: string,
  audio: { microphone: Int16Array; system: Int16Array }
): void {
  const longest = Math.max(audio.microphone.length, audio.system.length)
  for (let start = 0; start < longest; start += FRAME_SAMPLES) {
    for (const channel of ['microphone', 'system'] as const) {
      const frame = audio[channel].subarray(start, start + FRAME_SAMPLES)
      if (frame.length > 0) engine.appendAudio(meetingId, channel, frame)
    }
  }
}

/** Decodes an audio fixture to 16 kHz mono PCM with macOS's afconvert. */
export async function decodeToPcm(audioPath: string): Promise<Int16Array> {
  const dir = await mkdtemp(join(tmpdir(), 'meeting-copilot-pcm-'))
  try {
    const wavPath = join(dir, 'audio.wav')
    await execFileAsync('afconvert', [
      '-f',
      'WAVE',
      '-d',
      'LEI16@16000',
      '-c',
      '1',
      audioPath,
      wavPath
    ])
    return readWavSamples(await readFile(wavPath))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The samples of a 16-bit PCM WAV file, from its data chunk. */
export function readWavSamples(wav: Buffer): Int16Array {
  let position = 12
  while (position + 8 <= wav.length) {
    const id = wav.toString('ascii', position, position + 4)
    const size = wav.readUInt32LE(position + 4)
    if (id === 'data') {
      const data = wav.subarray(position + 8, position + 8 + size)
      return new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
    }
    position += 8 + size + (size % 2)
  }
  throw new Error('WAV file has no data chunk')
}
