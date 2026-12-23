#!/usr/bin/env node
// Stand-in for whisper.cpp's `whisper-server`, for engine tests that need answers a real
// model never gives, or a transcript they choose. It takes the same flags; the file passed
// as `--model` is JSON that says how to behave:
//   { "exitOnStart": { "code": 3, "output": "..." } }        print `output` and exit while starting
//   { "neverReady": true }                                    keep answering /health with 503, as
//                                                             whisper-server does while it loads
//   { "inference": { "status": 500, "body": ..., "delayMs": 0 } }  answer POST /inference with this
//   { "inference": [answer1, answer2, ...] }                  answer the nth request with the nth
//                                                             answer (the last one repeats)
//   { "inferenceByDurationMs": { "2000": answer, ... } }      answer by the uploaded WAV's duration
//                                                             (falls back to "inference"), so tests
//                                                             can tell a live Meeting's Channels apart
//   { "describeSound": { "delayMs": 0 } }                     transcribe each stretch of sound in the
//                                                             uploaded WAV (runs of non-zero samples
//                                                             apart by 300 ms of zeros) as a segment
//                                                             "<frequency> Hz" at its time in the WAV,
//                                                             so tests know what any chunk says
//                                                             ("inferenceByDurationMs" goes first)
// A string body is sent as is (to simulate invalid JSON); anything else is sent as JSON.
// Each POST /inference appends its form fields (all but the audio file) as a line of JSON to
// `<model file>.requests.jsonl`, so tests can check what the engine asked for (e.g. the prompt).
import { appendFileSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'

const flag = (name) => process.argv[process.argv.indexOf(name) + 1]
const behavior = JSON.parse(readFileSync(flag('--model'), 'utf8'))
const answers = [behavior.inference ?? {}].flat()
let requests = 0

if (behavior.exitOnStart) {
  process.stderr.write(`${behavior.exitOnStart.output}\n`)
  process.exitCode = behavior.exitOnStart.code
} else {
  createServer((req, res) => {
    if (req.url === '/health' && behavior.neverReady) {
      res.writeHead(503, { 'Content-Type': 'application/json' }).end('{"status":"loading model"}')
      return
    }
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":"ok"}')
      return
    }
    if (req.method === 'POST' && req.url === '/inference') {
      const answer = answers[Math.min(requests++, answers.length - 1)]
      const chunks = []
      req.on('data', (chunk) => chunks.push(chunk))
      req.on('end', () => {
        const upload = Buffer.concat(chunks)
        appendFileSync(`${flag('--model')}.requests.jsonl`, `${JSON.stringify(formFields(upload))}\n`)
        const byDuration = behavior.inferenceByDurationMs?.[String(wavDurationMs(upload))]
        const described = behavior.describeSound && {
          body: { language: 'portuguese', segments: describeSound(wavSamples(upload)) },
          delayMs: behavior.describeSound.delayMs
        }
        const { status = 200, body = {}, delayMs = 0 } = byDuration ?? described ?? answer
        setTimeout(() => {
          res
            .writeHead(status, { 'Content-Type': 'application/json' })
            .end(typeof body === 'string' ? body : JSON.stringify(body))
        }, delayMs)
      })
      return
    }
    res.writeHead(404).end()
  }).listen(Number(flag('--port')), flag('--host'))
}

/** Duration of the 16 kHz mono 16-bit WAV inside a multipart body, from its data chunk size. */
function wavDurationMs(body) {
  const data = body.indexOf('data', body.indexOf('WAVE'))
  return data < 0 ? -1 : Math.round((body.readUInt32LE(data + 4) / 32_000) * 1000)
}

/** The 16-bit samples of the WAV inside a multipart body. */
function wavSamples(body) {
  const data = body.indexOf('data', body.indexOf('WAVE'))
  const size = body.readUInt32LE(data + 4)
  const samples = []
  for (let i = 0; i < size; i += 2) samples.push(body.readInt16LE(data + 8 + i))
  return samples
}

/**
 * One segment per stretch of sound: from its first to its last non-zero sample, named after its
 * frequency (zero crossings), rounded to 10 Hz. Text starts with a space, as whisper's does.
 */
function describeSound(samples) {
  const rate = 16_000
  const gap = rate * 0.3
  const segments = []
  let start = -1
  let last = -1
  const close = () => {
    let crossings = 0
    for (let i = start + 1; i <= last; i++) {
      if (samples[i - 1] < 0 !== samples[i] < 0) crossings++
    }
    const seconds = (last + 1 - start) / rate
    const hz = Math.round(crossings / 2 / seconds / 10) * 10
    segments.push({ start: start / rate, end: (last + 1) / rate, text: ` ${hz} Hz` })
  }
  samples.forEach((sample, i) => {
    if (sample === 0) return
    if (start >= 0 && i - last > gap) close()
    if (start < 0 || i - last > gap) start = i
    last = i
  })
  if (start >= 0) close()
  return segments
}

/** The text fields of a multipart body, which the engine sends before the audio file. */
function formFields(body) {
  const head = body.subarray(0, body.indexOf('name="file"')).toString('utf8')
  const fields = {}
  for (const [, name, value] of head.matchAll(/name="([^"]+)"\r\n\r\n([\s\S]*?)\r\n--/g)) {
    fields[name] = value
  }
  return fields
}
