// PROTOTYPE: does what the Meet page said about who was speaking name the Speakers that
// diarization found in the same call? Reads the events the extension recorded and the Meeting the
// app recorded at the same time (read-only), and prints, per Speaker label, the name each signal
// votes for. If you renamed the Speakers in the app after the call, those names are the truth and
// it also prints the accuracy. It also estimates how late Meet's captions arrive.
//
//   node scripts/match.mts [--events <file.jsonl>] [--meeting <id>] [--db <sqlite>] [--me <your name on Meet>]
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const option = (name: string) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

const here = dirname(fileURLToPath(import.meta.url))
const eventsFolder = join(here, '..', 'PROTOTYPE-events')
const eventsFile =
  option('--events') ??
  readdirSync(eventsFolder)
    .filter((name) => name.endsWith('.jsonl'))
    .map((name) => join(eventsFolder, name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
const dbFile =
  option('--db') ?? join(homedir(), 'Library', 'Application Support', 'Meeting Copilot', 'meeting-copilot.sqlite')

type Event = { type: string; t: number; name?: string; self?: boolean; id?: number; text?: string; firstSeen?: number; names?: string[]; code?: string; title?: string }
const events: Event[] = readFileSync(eventsFile, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line))
const first = Math.min(...events.map((e) => e.t))
const last = Math.max(...events.map((e) => e.t))

const db = new DatabaseSync(dbFile, { readOnly: true })
type MeetingRow = { id: string; title: string | null; created_at: string; duration_ms: number | null }
const meetings = db
  .prepare(`SELECT id, title, created_at, duration_ms FROM meetings WHERE source = 'live' ORDER BY created_at DESC LIMIT 50`)
  .all() as MeetingRow[]
const overlapWithEvents = (m: MeetingRow) => {
  const start = Date.parse(m.created_at)
  const end = start + (m.duration_ms ?? 0)
  return Math.min(end, last) - Math.max(start, first)
}
const meeting = option('--meeting')
  ? meetings.find((m) => m.id === option('--meeting'))
  : [...meetings].sort((a, b) => overlapWithEvents(b) - overlapWithEvents(a))[0]
if (!meeting || overlapWithEvents(meeting) <= 0) {
  console.error('No live Meeting overlaps these events. Record the call with the app while the extension runs.')
  process.exit(1)
}
const meetingStart = Date.parse(meeting.created_at)

type Segment = { channel: string | null; speaker: string | null; start_ms: number; end_ms: number; text: string }
const segments = (
  db.prepare(`SELECT channel, speaker, start_ms, end_ms, text FROM segments WHERE meeting_id = ? AND kind = 'final' ORDER BY start_ms`).all(meeting.id) as Segment[]
).map((s) => ({ ...s, label: s.channel === 'microphone' ? 'Me' : (s.speaker ?? 'Others') }))
const truth = new Map(
  (db.prepare(`SELECT label, name FROM speaker_names WHERE meeting_id = ?`).all(meeting.id) as { label: string; name: string }[]).map(
    (r) => [r.label, r.name]
  )
)

// Intervals in wall-clock time, per signal, each with the name Meet showed.
type Interval = { start: number; end: number; name: string }
const myName = option('--me')?.toLowerCase()
const SELF = /^(you|voc[eê]|t[uú])$/i
const nameOf = (e: Event) =>
  e.self || SELF.test(e.name ?? '') || (myName && e.name?.toLowerCase().startsWith(myName)) ? 'Me' : (e.name ?? '?')
const captionBlocks = new Map<number, Interval & { text: string; firstSeen: number }>()
for (const e of events.filter((e) => e.type === 'caption')) {
  const block = captionBlocks.get(e.id!)
  if (block) {
    block.end = e.t
    block.text = e.text ?? block.text
  } else {
    captionBlocks.set(e.id!, { start: e.firstSeen ?? e.t, end: e.t, name: nameOf(e), text: e.text ?? '', firstSeen: e.firstSeen ?? e.t })
  }
}
const signals: Record<string, Interval[]> = {
  captions: [...captionBlocks.values()],
  activity: events.filter((e) => e.type === 'activity').map((e) => ({ start: e.t - 300, end: e.t + 300, name: nameOf(e) }))
}

// Votes: for each Speaker label, how many ms each name overlaps its Segments, with the Meeting's
// timeline shifted by `shift` ms (captions arrive late, and clocks differ slightly).
function votes(intervals: Interval[], shift: number) {
  const byLabel = new Map<string, Map<string, number>>()
  for (const s of segments) {
    const start = meetingStart + s.start_ms + shift
    const end = meetingStart + s.end_ms + shift
    for (const i of intervals) {
      const overlap = Math.min(end, i.end) - Math.max(start, i.start)
      if (overlap <= 0) continue
      const tally = byLabel.get(s.label) ?? new Map<string, number>()
      tally.set(i.name, (tally.get(i.name) ?? 0) + overlap)
      byLabel.set(s.label, tally)
    }
  }
  return byLabel
}
const totalOverlap = (byLabel: Map<string, Map<string, number>>) =>
  [...byLabel.values()].reduce((sum, tally) => sum + [...tally.values()].reduce((a, b) => a + b, 0), 0)
const purity = (byLabel: Map<string, Map<string, number>>) => {
  let best = 0
  let total = 0
  for (const tally of byLabel.values()) {
    const values = [...tally.values()]
    best += Math.max(...values)
    total += values.reduce((a, b) => a + b, 0)
  }
  return total ? best / total : 0
}

const ms = (value: number) => `${(value / 1000).toFixed(1)} s`
console.log(`Meeting: ${meeting.title ?? meeting.id} (${meeting.created_at}, ${ms(meeting.duration_ms ?? 0)})`)
console.log(`Events: ${eventsFile}`)
const counts = events.reduce<Record<string, number>>((acc, e) => ((acc[e.type] = (acc[e.type] ?? 0) + 1), acc), {})
console.log(`  ${Object.entries(counts).map(([type, n]) => `${type} ${n}`).join(', ')}`)
const participants = events.filter((e) => e.type === 'participants').at(-1)?.names ?? []
console.log(`  participants seen: ${participants.join(', ') || '-'}`)
const talk = new Map<string, number>()
for (const s of segments) talk.set(s.label, (talk.get(s.label) ?? 0) + s.end_ms - s.start_ms)

for (const [signal, intervals] of Object.entries(signals)) {
  console.log(`\n== ${signal} (${intervals.length} intervals)`)
  if (!intervals.length) continue
  // The shift with the most agreement; on a tie, the one where the signal covers most speech.
  let bestShift = 0
  let bestPurity = -1
  let bestCover = -1
  for (let shift = -15000; shift <= 15000; shift += 250) {
    const byLabel = votes(intervals, shift)
    const p = Math.round(purity(byLabel) * 1000)
    const cover = totalOverlap(byLabel)
    if (p > bestPurity || (p === bestPurity && cover > bestCover)) [bestPurity, bestShift, bestCover] = [p, shift, cover]
  }
  bestPurity /= 1000
  console.log(`best time shift ${ms(bestShift)}, agreement ${(bestPurity * 100).toFixed(0)}%`)
  const byLabel = votes(intervals, bestShift)
  let right = 0
  let judged = 0
  for (const [label, time] of [...talk].sort((a, b) => b[1] - a[1])) {
    const tally = [...(byLabel.get(label) ?? new Map()).entries()].sort((a, b) => b[1] - a[1])
    const total = tally.reduce((sum, [, v]) => sum + v, 0)
    const [name, value] = tally[0] ?? ['-', 0]
    const runnerUp = tally[1] ? `, then ${tally[1][0]} ${((tally[1][1] / total) * 100).toFixed(0)}%` : ''
    const expected = label === 'Me' ? 'Me' : truth.get(label)
    let verdict = ''
    if (expected && tally.length) {
      judged++
      if (expected.toLowerCase() === name.toLowerCase()) right++
      verdict = expected.toLowerCase() === name.toLowerCase() ? '  ✓' : `  ✗ (truth: ${expected})`
    }
    const share = total ? ` ${((value / total) * 100).toFixed(0)}%` : ''
    console.log(`  ${label.padEnd(10)} talk ${ms(time).padStart(8)}  →  ${name}${share}${runnerUp}${verdict}`)
  }
  if (judged) console.log(`accuracy against your renames: ${right}/${judged}`)
}

// How late captions arrive: a caption block's first appearance vs the Segment with the same words.
const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2)
  )
const delays: number[] = []
for (const block of captionBlocks.values()) {
  const blockWords = words(block.text)
  if (blockWords.size < 3) continue
  let best: { shared: number; delay: number; segment: (typeof segments)[number] } | undefined
  // Only Segments that start from 30 s before to 5 s after the caption appeared, so a sentence
  // said twice is matched to the right time.
  for (const s of segments) {
    const delay = block.firstSeen - (meetingStart + s.start_ms)
    if (delay > 30000 || delay < -5000) continue
    const shared = [...words(s.text)].filter((w) => blockWords.has(w)).length
    if (shared < 3) continue
    if (!best || shared > best.shared || (shared === best.shared && Math.abs(delay) < Math.abs(best.delay))) {
      best = { shared, delay, segment: s }
    }
  }
  if (best) delays.push(block.firstSeen - (meetingStart + best.segment.start_ms))
}
delays.sort((a, b) => a - b)
if (delays.length) {
  const at = (q: number) => delays[Math.min(delays.length - 1, Math.floor(q * delays.length))]
  console.log(`\nCaption delay vs Whisper (${delays.length} blocks matched by words): median ${ms(at(0.5))}, p90 ${ms(at(0.9))}`)
} else {
  console.log('\nCaption delay: no caption block matched a Segment by words')
}
