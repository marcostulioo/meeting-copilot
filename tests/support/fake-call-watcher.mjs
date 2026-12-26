// Stands in for the call detection helper (native/call-watcher): a real process that takes the
// same flags and speaks the same JSON lines, driven by files in a control folder so tests decide
// what it says and when. Started through a small shell script (see fakeCallWatcher in
// tests/recorder/call-watcher.test.ts): `fake-call-watcher.mjs <control dir> [helper flags]`.
//
// Control folder:
//   args.json     written at start: the flags it was given, and its pid
//   script.json   read at start (optional): { "lines": [...], "stderr": "...", "exitCode": 3,
//                 "ignoreEof": true }. Lines are written as given (objects as JSON), then stderr,
//                 then it exits with exitCode if there is one.
//   emit.jsonl    lines appended here later are written to stdout as they arrive
//   exited        written when stdin closes (the app stopping it), before it exits
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [dir, ...flags] = process.argv.slice(2)
writeFileSync(join(dir, 'args.json'), JSON.stringify({ flags, pid: process.pid }))

const scriptFile = join(dir, 'script.json')
const script = existsSync(scriptFile) ? JSON.parse(readFileSync(scriptFile, 'utf8')) : {}
const write = (line) =>
  process.stdout.write(`${typeof line === 'string' ? line : JSON.stringify(line)}\n`)
for (const line of script.lines ?? []) write(line)
if (script.stderr) process.stderr.write(`${script.stderr}\n`)
if (script.exitCode !== undefined) {
  // Once what it wrote is flushed: writes to a pipe are asynchronous on macOS.
  process.stdout.write('', () => process.stderr.write('', () => process.exit(script.exitCode)))
} else {
  run()
}

function run() {
  const emitFile = join(dir, 'emit.jsonl')
  appendFileSync(emitFile, '')
  let emitted = 0
  // Read every 10 ms rather than on a change notice: a notice can come while a long line is
  // still being appended, and none would come for the rest of it.
  setInterval(() => {
    const text = readFileSync(emitFile, 'utf8')
    const fresh = text.slice(emitted)
    const end = fresh.lastIndexOf('\n') + 1
    emitted += end
    for (const line of fresh.slice(0, end).split('\n').filter(Boolean)) write(line)
  }, 10)

  process.stdin.resume()
  process.stdin.on('end', () => {
    writeFileSync(join(dir, 'exited'), '')
    if (!script.ignoreEof) process.exit(0)
  })
}
