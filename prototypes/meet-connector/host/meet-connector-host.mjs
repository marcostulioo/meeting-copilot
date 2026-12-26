// PROTOTYPE: native messaging host. Chrome starts it when the extension connects, and sends each
// message as a 4-byte little-endian length followed by JSON. Each event is appended, with the time
// it arrived, to a JSONL file in PROTOTYPE-events/ (one file per Chrome session). Nothing leaves
// the Mac. In the real feature this is the app itself, through a small relay.
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const folder = process.env.MEET_CONNECTOR_EVENTS || join(dirname(fileURLToPath(import.meta.url)), '..', 'PROTOTYPE-events')
mkdirSync(folder, { recursive: true })
const file = join(folder, `events-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`)

function reply(object) {
  const body = Buffer.from(JSON.stringify(object))
  const header = Buffer.alloc(4)
  header.writeUInt32LE(body.length)
  process.stdout.write(Buffer.concat([header, body]))
}

let buffer = Buffer.alloc(0)
let count = 0
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  while (buffer.length >= 4) {
    const length = buffer.readUInt32LE(0)
    if (buffer.length < 4 + length) break
    const message = JSON.parse(buffer.subarray(4, 4 + length).toString('utf8'))
    buffer = buffer.subarray(4 + length)
    appendFileSync(file, JSON.stringify({ ...message, receivedAt: Date.now() }) + '\n')
    if (++count % 50 === 1) reply({ ok: true, count, file })
  }
})
process.stdin.on('end', () => process.exit(0))
