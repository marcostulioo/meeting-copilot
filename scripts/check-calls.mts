// Manual check of call detection with real call apps (~10 min), the part no test can drive:
//
//   npm run check:calls
//
// It runs the call detection helper (out/bin/call-watcher, built first) on its own, walks you
// through joining, muting, unmuting and leaving a call in each app you have (Enter at each
// moment, "s" skips an app), then prints what the helper saw per step: which apps used the
// microphone and the speakers, and when, next to your marks. Use it to check that an app is
// recognized (its bundle id is in Settings › Calls) and how it behaves when muted. Results go
// to $TMPDIR/meeting-copilot-check-calls/timeline.txt.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { knownCallApp } from '../src/engine/call-apps.ts'

interface App {
  bundleId: string
  name: string
}
interface Event {
  t: number
  input: App[]
  output: App[]
}
interface Mark {
  t: number
  step: string
  what: string
}

const HELPER = join(import.meta.dirname, '..', 'out', 'bin', 'call-watcher')
const OUT = join(process.env.TMPDIR ?? '/tmp', 'meeting-copilot-check-calls')

const CALL = [
  'joined the call (mic on)',
  'muted (wait ~40 s)',
  'unmuted',
  'left the call (wait ~40 s)'
]
const STEPS: [step: string, instructions: string, moments: string[]][] = [
  ['zoom', 'Zoom app: join the test meeting at https://zoom.us/test', CALL],
  ['meet-chrome', 'Google Meet in Chrome: open https://meet.new and join', CALL],
  ['meet-safari', 'Google Meet in Safari: open https://meet.new and join', CALL],
  ['teams', 'Microsoft Teams (app): start a "Meet now" call', CALL],
  ['slack', 'Slack: start a huddle in your own DM', CALL],
  ['facetime', 'FaceTime: Create Link, then join it yourself', CALL],
  ['voice-memos', 'Voice Memos (not a call): record ~5 s', ['started', 'stopped (wait ~5 s)']],
  [
    'dictation',
    'Dictation (not a call): dictate ~5 s in any text field',
    ['started', 'stopped (wait ~5 s)']
  ]
]

mkdirSync(OUT, { recursive: true })
const events: Event[] = []
const marks: Mark[] = []
const helper = spawn(HELPER, ['--exclude-pid', String(process.pid)], {
  stdio: ['pipe', 'pipe', 'inherit']
})
helper.on('error', (error) => {
  console.error(`Couldn't start ${HELPER} (${error.message}). Run npm run build:call-watcher.`)
  process.exit(1)
})
let pending = ''
helper.stdout.setEncoding('utf8').on('data', (chunk: string) => {
  pending += chunk
  const lines = pending.split('\n')
  pending = lines.pop() ?? ''
  for (const line of lines) {
    const message = JSON.parse(line) as {
      event: string
      input?: App[]
      output?: App[]
      message?: string
    }
    if (message.event === 'error') console.error(`The helper can't watch: ${message.message}`)
    else events.push({ t: Date.now(), input: message.input ?? [], output: message.output ?? [] })
  }
})

const prompt = createInterface({ input: process.stdin, output: process.stdout })
for (const [step, instructions, moments] of STEPS) {
  console.info(`\n== ${step}: ${instructions}`)
  if ((await prompt.question('   Enter to start this step, s to skip: ')).trim() === 's') continue
  for (const what of moments) {
    await prompt.question(`   Press Enter right when you ${what} `)
    marks.push({ t: Date.now(), step, what })
  }
}
prompt.close()
helper.stdin.end()

const label = (app: App): string => {
  const known = knownCallApp(app.bundleId)
  const kind = known ? (known.browser ? 'call app, browser' : 'call app') : 'not a call app'
  return `${known?.name ?? app.name} (${app.bundleId}, ${kind})`
}

// Each change, as "<app> mic on/off, speakers on/off", next to the marks, in time order.
const lines: string[] = []
const start = marks[0]?.t ?? events[0]?.t ?? Date.now()
const at = (t: number): string => `${((t - start) / 1_000).toFixed(1).padStart(7)} s`
const timeline: { t: number; text: string }[] = marks.map((mark) => ({
  t: mark.t,
  text: `-- ${mark.step}: you ${mark.what}`
}))
let previous: Event = { t: 0, input: [], output: [] }
for (const event of events) {
  for (const [kind, before, now] of [
    ['mic', previous.input, event.input],
    ['speakers', previous.output, event.output]
  ] as const) {
    for (const app of now.filter((a) => !before.some((b) => b.bundleId === a.bundleId))) {
      timeline.push({ t: event.t, text: `   ${label(app)}: ${kind} on` })
    }
    for (const app of before.filter((b) => !now.some((a) => a.bundleId === b.bundleId))) {
      timeline.push({ t: event.t, text: `   ${label(app)}: ${kind} off` })
    }
  }
  previous = event
}
timeline.sort((a, b) => a.t - b.t)
for (const entry of timeline) lines.push(`${at(entry.t)}  ${entry.text}`)
const report = lines.join('\n') + '\n'
writeFileSync(join(OUT, 'timeline.txt'), report)
console.info(`\n${report}\nSaved: ${join(OUT, 'timeline.txt')}`)
