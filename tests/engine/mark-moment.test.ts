import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { startTestEngine, type FakeTranscript, type TestEngine } from '../support/engine'
import type { ChatRequestBody } from '../support/fake-llm-server'
import { importReady } from '../support/fake-whisper'
import { appendBothInFrames, tone } from '../support/pcm'

const planningTranscript: FakeTranscript = {
  language: 'portuguese',
  segments: [
    { start: 0, end: 2, text: 'Bom dia, vamos falar do lançamento.' },
    { start: 2, end: 4, text: 'Decidimos lançar a versão nova na sexta.' }
  ]
}

const engines: TestEngine[] = []
let dataDir: string | undefined
afterEach(async () => {
  for (const engine of engines.reverse()) await engine.dispose()
  engines.length = 0
  if (dataDir) await rm(dataDir, { recursive: true, force: true })
  dataDir = undefined
})

async function startEngine(): Promise<TestEngine> {
  dataDir ??= await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
  const engine = await startTestEngine({ dataDir, fakeTranscript: planningTranscript })
  engines.push(engine)
  return engine
}

/** A live Meeting with `ms` of audio recorded on both Channels so far. */
async function recordingFor(t: TestEngine, ms: number): Promise<string> {
  const meeting = await t.engine.startMeeting()
  appendBothInFrames(t.engine, meeting.id, { microphone: tone(ms), system: tone(ms) })
  return meeting.id
}

const systemPromptOf = (body: ChatRequestBody): string =>
  body.messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n')

describe('marking a moment of the Meeting being recorded', () => {
  test('adds a User Note with the time on the Meeting timeline, and announces it', async () => {
    const t = await startEngine()
    const meetingId = await recordingFor(t, 3_000)

    const mark = t.engine.markMoment(meetingId)

    expect(mark).toEqual({ atMs: 3_000, line: '★ Marked at 0:03' })
    expect(t.engine.getMeeting(meetingId)?.userNotes).toBe('★ Marked at 0:03')
    expect(t.events).toContainEqual({
      type: 'moment-marked',
      meetingId,
      atMs: 3_000,
      line: '★ Marked at 0:03'
    })
  })

  test('goes on a line of its own after what the User typed, one line per mark', async () => {
    const t = await startEngine()
    const meetingId = await recordingFor(t, 1_000)
    t.engine.setUserNotes(meetingId, 'Cliente pediu desconto.')

    t.engine.markMoment(meetingId)
    appendBothInFrames(t.engine, meetingId, { microphone: tone(1_000), system: tone(1_000) })
    t.engine.markMoment(meetingId)

    expect(t.engine.getMeeting(meetingId)?.userNotes).toBe(
      'Cliente pediu desconto.\n★ Marked at 0:01\n★ Marked at 0:02'
    )
  })

  test('after notes that end with a new line, adds no empty line', async () => {
    const t = await startEngine()
    const meetingId = await recordingFor(t, 1_000)
    t.engine.setUserNotes(meetingId, 'Prazo:\n')

    t.engine.markMoment(meetingId)

    expect(t.engine.getMeeting(meetingId)?.userNotes).toBe('Prazo:\n★ Marked at 0:01')
  })

  test('before any audio arrived, marks the start', async () => {
    const t = await startEngine()
    const meeting = await t.engine.startMeeting()

    expect(t.engine.markMoment(meeting.id).line).toBe('★ Marked at 0:00')
  })

  test('is refused for a Meeting that is not being recorded, and for an unknown one', async () => {
    const t = await startEngine()
    const ready = await importReady(t)

    expect(() => t.engine.markMoment(ready.id)).toThrow(/not being recorded/)
    expect(() => t.engine.markMoment('no-such-meeting')).toThrow(/not being recorded/)
    expect(t.engine.getMeeting(ready.id)?.userNotes).toBe('')
  })

  test('the Summary is told to weigh the marked moments, which stay context, not evidence', async () => {
    const t = await startEngine()
    const meetingId = await recordingFor(t, 4_000)
    t.engine.markMoment(meetingId)

    await t.engine.stopMeeting(meetingId)
    await t.waitForStage(meetingId, 'ready')

    const body = t.llm.requests.at(-1)!.body
    const system = systemPromptOf(body)
    expect(system).toContain('★ Marked at')
    expect(system).toMatch(/marked/i)
    expect(system).toMatch(/weight/i)
    expect(system).toMatch(/not evidence/i)
    expect(body.messages.at(-1)?.content).toBe('User Notes:\n★ Marked at 0:04')
  })

  test('notes without a mark do not get the marked moments instruction', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.setUserNotes(meeting.id, 'Só uma nota.')
    const before = t.llm.requests.length

    await t.engine.regenerateSummary(meeting.id)
    await expect.poll(() => t.llm.requests.length, { timeout: 30_000 }).toBe(before + 1)

    expect(systemPromptOf(t.llm.requests.at(-1)!.body)).not.toContain('★ Marked at')
  })

  test('a mark the User indented in the notes still gets the marked moments instruction', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.setUserNotes(meeting.id, 'Preço:\n  ★ Marked at 0:01 — desconto')
    const before = t.llm.requests.length

    await t.engine.regenerateSummary(meeting.id)
    await expect.poll(() => t.llm.requests.length, { timeout: 30_000 }).toBe(before + 1)

    expect(systemPromptOf(t.llm.requests.at(-1)!.body)).toContain('★ Marked at')
  })

  test('the export shows the marks with the User Notes', async () => {
    const t = await startEngine()
    const meetingId = await recordingFor(t, 2_000)
    t.engine.setUserNotes(meetingId, 'Cobrar a Ana.')
    t.engine.markMoment(meetingId)
    await t.engine.stopMeeting(meetingId)
    await t.waitForStage(meetingId, 'ready')

    const { markdown } = t.engine.exportMarkdown(meetingId)

    expect(markdown).toContain(
      '## User Notes\n\n_Typed by the User; not said in the Meeting._\n\nCobrar a Ana.\n★ Marked at 0:02\n\n'
    )
  })
})

describe('the Mark moment shortcut', () => {
  test('is ⌥⌘K until the User changes it, and a change is kept across a restart', async () => {
    const first = await startEngine()
    expect(first.engine.getMarkShortcut()).toBe('Alt+Command+K')

    expect(first.engine.setMarkShortcut(' cmd+shift+m ')).toBe('Shift+Command+M')
    await first.engine.close()
    const next = await startEngine()

    expect(next.engine.getMarkShortcut()).toBe('Shift+Command+M')
  })

  test('refuses an invalid shortcut, keeping the one it had', async () => {
    const t = await startEngine()

    expect(() => t.engine.setMarkShortcut('Shift+M')).toThrow(
      'Choose a key with Command, Control or Option'
    )
    expect(t.engine.getMarkShortcut()).toBe('Alt+Command+K')
  })

  test('cannot be the shortcut that starts and stops a Meeting, and the other way round', async () => {
    const t = await startEngine()

    expect(() => t.engine.setMarkShortcut('Command+Alt+R')).toThrow(
      '⌥⌘R already starts and stops a Meeting'
    )
    expect(() => t.engine.setGlobalShortcut('Alt+Command+K')).toThrow('⌥⌘K already marks a moment')
    expect(t.engine.getMarkShortcut()).toBe('Alt+Command+K')
    expect(t.engine.getGlobalShortcut()).toBe('Alt+Command+R')
  })
})

describe('the floating window mode', () => {
  test('is full until the User picks the pill, which is kept across a restart', async () => {
    const first = await startEngine()
    expect(first.engine.getFloatingWindowMode()).toBe('full')

    first.engine.setFloatingWindowMode('pill')
    await first.engine.close()
    const next = await startEngine()

    expect(next.engine.getFloatingWindowMode()).toBe('pill')
    next.engine.setFloatingWindowMode('full')
    expect(next.engine.getFloatingWindowMode()).toBe('full')
  })

  test('refuses a mode it does not know', async () => {
    const t = await startEngine()

    expect(() => t.engine.setFloatingWindowMode('tiny' as 'pill')).toThrow(
      /not a floating window mode/
    )
    expect(t.engine.getFloatingWindowMode()).toBe('full')
  })
})
