#!/usr/bin/env node
// Stand-in for whisper.cpp's `whisper-server`, for engine tests that need answers a real
// model never gives. It takes the same flags; the file passed as `--model` is JSON that
// says how to behave:
//   { "exitOnStart": { "code": 3, "output": "..." } }  print `output` and exit while starting
//   { "inference": { "status": 500, "body": ... } }     answer POST /inference with this
// A string body is sent as is (to simulate invalid JSON); anything else is sent as JSON.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'

const flag = (name) => process.argv[process.argv.indexOf(name) + 1]
const behavior = JSON.parse(readFileSync(flag('--model'), 'utf8'))

if (behavior.exitOnStart) {
  process.stderr.write(`${behavior.exitOnStart.output}\n`)
  process.exitCode = behavior.exitOnStart.code
} else {
  createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":"ok"}')
      return
    }
    if (req.method === 'POST' && req.url === '/inference') {
      const { status = 200, body = {} } = behavior.inference ?? {}
      req.resume()
      req.on('end', () => {
        res
          .writeHead(status, { 'Content-Type': 'application/json' })
          .end(typeof body === 'string' ? body : JSON.stringify(body))
      })
      return
    }
    res.writeHead(404).end()
  }).listen(Number(flag('--port')), flag('--host'))
}
