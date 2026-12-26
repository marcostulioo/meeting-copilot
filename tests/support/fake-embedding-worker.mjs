#!/usr/bin/env node
// Stand-in for src/engine/embedding-worker.ts, for engine tests that need vectors they can
// reason about, or answers a real model never gives. It takes the same requests; the file passed
// as `modelPath` is JSON that says how to behave:
//   { "concepts": [["orçamento", "verba"], ["prazo", "entrega"]] }
//       a word that starts with one of a concept's stems counts toward that concept; any other
//       word adds a little to one of a few dimensions picked by hashing it. Texts about the same
//       concepts in other words get close vectors; the "query: " and "passage: " prefixes the
//       engine adds are ignored.
//   { "fail": "message" }   answer every request with a failure
//   { "exit": 3 }           exit without answering
//   { "hang": true }        never answer
//   "delayMs": 200          wait this long before each answer
// It writes its process ID next to that file (`<file>.pid`) and appends each request's texts to
// `<file>.requests.jsonl`, so tests can check when the engine started it, what it asked and that
// it killed it.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

const HASHED_DIMENSIONS = 16
const fold = (word) => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

function embed(text, concepts) {
  const vector = new Float32Array(concepts.length + HASHED_DIMENSIONS)
  const words = fold(text.replace(/^(query|passage): /, '')).match(/[\p{L}\p{N}]+/gu) ?? []
  for (const word of words) {
    const concept = concepts.findIndex((stems) => stems.some((stem) => word.startsWith(fold(stem))))
    if (concept >= 0) vector[concept] += 1
    else {
      let hash = 0
      for (const char of word) hash = (hash * 31 + char.codePointAt(0)) >>> 0
      vector[concepts.length + (hash % HASHED_DIMENSIONS)] += 0.3
    }
  }
  const norm = Math.hypot(...vector) || 1
  return vector.map((x) => x / norm)
}

let wrotePid = false
process.on('message', (request) => {
  if (!wrotePid) writeFileSync(`${request.modelPath}.pid`, String(process.pid))
  wrotePid = true
  appendFileSync(
    `${request.modelPath}.requests.jsonl`,
    `${JSON.stringify({ texts: request.texts, maxTokens: request.maxTokens, tokenizerPath: request.tokenizerPath })}\n`
  )
  const behavior = JSON.parse(readFileSync(request.modelPath, 'utf8'))
  const answer = () => {
    if (behavior.exit !== undefined) process.exit(behavior.exit)
    else if (behavior.fail) process.send({ id: request.id, type: 'failed', message: behavior.fail })
    else if (behavior.hang) setInterval(() => {}, 60_000)
    else {
      const vectors = request.texts.map((text) => embed(text, behavior.concepts ?? []))
      process.send({ id: request.id, type: 'vectors', vectors })
    }
  }
  if (behavior.delayMs) setTimeout(answer, behavior.delayMs)
  else answer()
})
