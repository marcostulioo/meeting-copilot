#!/usr/bin/env node
// Stand-in for src/engine/diarization-worker.ts, for engine tests that need answers a real
// model never gives, or Speaker turns they choose. It takes the same request; the file passed
// as `segmentationModelPath` is JSON that says how to behave:
//   { "turns": [{ "startMs": 0, "endMs": 900, "speaker": 4 }, ...] }  answer these turns
//   { "fail": "message" }                                            answer a failure
//   { "exit": 3 }                                                    exit without answering
//   { "hang": true }                                                 never answer
// It also checks the request carries a readable WAV, as the real worker needs, and writes its
// process ID next to that file (`<file>.pid`) so tests can check the engine killed it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

process.once('message', (request) => {
  writeFileSync(`${request.segmentationModelPath}.pid`, String(process.pid))
  const behavior = JSON.parse(readFileSync(request.segmentationModelPath, 'utf8'))
  if (!existsSync(request.wavPath)) {
    process.send({ type: 'failed', message: `No audio at ${request.wavPath}` })
  } else if (behavior.exit !== undefined) {
    process.exit(behavior.exit)
  } else if (behavior.fail) {
    process.send({ type: 'failed', message: behavior.fail })
  } else if (behavior.turns) {
    process.send({ type: 'turns', turns: behavior.turns })
  } else if (behavior.hang) {
    setInterval(() => {}, 60_000) // stays alive, silent, until the engine kills it
  }
})
