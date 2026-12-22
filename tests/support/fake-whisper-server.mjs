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
// A string body is sent as is (to simulate invalid JSON); anything else is sent as JSON.
import { readFileSync } from 'node:fs'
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
        const byDuration = behavior.inferenceByDurationMs?.[String(wavDurationMs(Buffer.concat(chunks)))]
        const { status = 200, body = {}, delayMs = 0 } =
          byDuration ?? answer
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
