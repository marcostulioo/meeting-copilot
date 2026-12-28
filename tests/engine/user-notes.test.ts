import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent, MeetingDetail, Segment } from '../../src/engine'
import { startTestEngine, type FakeTranscript, type TestEngine } from '../support/engine'
import { chatCompletion, emptySummary, type ChatRequestBody } from '../support/fake-llm-server'
import { importReady } from '../support/fake-whisper'
import { appendBothInFrames, tone } from '../support/pcm'

const planningTranscript: FakeTranscript = {
  language: 'portuguese',
  segments: [
    { start: 0, end: 4, text: 'Bom dia, vamos falar do lançamento.' },
    { start: 4, end: 9, text: 'Decidimos lançar a versão nova na sexta.' }
  ]
}

/** Engines started in a test, closed in reverse order afterwards. */
const engines: TestEngine[] = []
let dataDir: string | undefined
afterEach(async () => {
  for (const engine of engines.reverse()) await engine.dispose()
  engines.length = 0
  if (dataDir) await rm(dataDir, { recursive: true, force: true })
  dataDir = undefined
})

/** Starts an engine on the test's data folder, transcribing any audio to `planningTranscript`. */
async function startEngine(): Promise<TestEngine> {
  dataDir ??= await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
  const engine = await startTestEngine({ dataDir, fakeTranscript: planningTranscript })
  engines.push(engine)
  return engine
}

describe('User Notes', () => {
  test('are kept per Meeting and survive a restart', async () => {
    const first = await startEngine()
    const noted = await importReady(first)
    const other = await importReady(first)

    first.engine.setUserNotes(noted.id, 'Perguntar do suporte.\nCobrar a Ana.')
    await first.engine.close()
    const next = await startEngine()

    expect(next.engine.getMeeting(noted.id)?.userNotes).toBe('Perguntar do suporte.\nCobrar a Ana.')
    expect(next.engine.getMeeting(other.id)?.userNotes).toBe('')
  })

  test('are refused for an unknown Meeting', async () => {
    const t = await startEngine()

    expect(() => t.engine.setUserNotes('no-such-meeting', 'Oi')).toThrow(/Meeting not found/)
  })

  test('blank notes are forgotten', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.setUserNotes(meeting.id, 'Cobrar a Ana.')

    t.engine.setUserNotes(meeting.id, '  \n ')

    expect(t.engine.getMeeting(meeting.id)?.userNotes).toBe('')
    expect(t.engine.searchMeetings('Cobrar')).toEqual([])
  })
})

describe('searching User Notes', () => {
  test('finds the Meeting whose notes match, ignoring accents, and points to its notes', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.setUserNotes(meeting.id, 'Ligar para o JURÍDICO amanhã.')

    const hits = t.engine.searchMeetings('juridico')

    expect(hits).toEqual([
      {
        meetingId: meeting.id,
        meetingTitle: 'Weekly sync',
        meetingCreatedAt: meeting.createdAt,
        match: { source: 'user-notes' },
        excerpt: [
          { text: 'Ligar para o ', matched: false },
          { text: 'JURÍDICO', matched: true },
          { text: ' amanhã.', matched: false }
        ]
      }
    ])
  })

  test('follows edits and forgets a deleted Meeting', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.setUserNotes(meeting.id, 'Ligar para o jurídico.')
    t.engine.setUserNotes(meeting.id, 'Ligar para o financeiro.')

    expect(t.engine.searchMeetings('jurídico')).toEqual([])
    expect(t.engine.searchMeetings('financeiro')).toHaveLength(1)

    await t.engine.deleteMeeting(meeting.id)

    expect(t.engine.searchMeetings('financeiro')).toEqual([])
  })
})

const readyCount = (events: EngineEvent[], meetingId: string): number =>
  events.filter(
    (e) => e.type === 'meeting-stage-changed' && e.meetingId === meetingId && e.stage === 'ready'
  ).length

/** Asks for the Summary again and waits until the Meeting is ready once more. */
async function summarizeAgain(t: TestEngine, meetingId: string): Promise<MeetingDetail> {
  const before = readyCount(t.events, meetingId)
  await t.engine.regenerateSummary(meetingId)
  await expect.poll(() => readyCount(t.events, meetingId), { timeout: 30_000 }).toBe(before + 1)
  return t.engine.getMeeting(meetingId)!
}

/** The prompt's messages, by role: what the model is told to do, and the content it reads. */
function promptOf(body: ChatRequestBody): { system: string; user: string[] } {
  return {
    system: body.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n'),
    user: body.messages.filter((m) => m.role === 'user').map((m) => m.content)
  }
}

describe('User Notes in the Summary', () => {
  test('go to the provider as context apart from the Final Transcript, which stays the only evidence', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.setUserNotes(meeting.id, 'Importante: o prazo do suporte.')

    await summarizeAgain(t, meeting.id)

    const { system, user } = promptOf(t.llm.requests.at(-1)!.body)
    const [transcript, notes] = user
    expect(user).toHaveLength(2)
    expect(transcript).toMatch(/^Transcript:\n#\d+ \[00:00:00\] /)
    expect(transcript).not.toContain('prazo do suporte')
    expect(notes).toBe('User Notes:\nImportante: o prazo do suporte.')
    expect(system).toContain('User Notes')
    expect(system).toMatch(/not evidence/i)
    // Notes never relax the rule that every item cites the transcript's Segments.
    expect(system).toContain('evidenceSegmentIds')
  })

  test('a Meeting without notes is summarized from its Final Transcript alone', async () => {
    const t = await startEngine()

    await importReady(t)

    const { system, user } = promptOf(t.llm.requests.at(-1)!.body)
    expect(user).toHaveLength(1)
    expect(system).not.toContain('User Notes')
  })

  test('regenerating after editing them sends the new notes and replaces the Summary', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    const before = t.engine.getMeeting(meeting.id)!.summary
    t.engine.setUserNotes(meeting.id, 'A Ana cuida do release.')
    t.llm.answerWith((request) => {
      const segments: Segment[] = t.engine.getMeeting(meeting.id)!.finalTranscript
      const noted = promptOf(request.body).user[1]?.includes('A Ana cuida do release.')
      return {
        body: chatCompletion({
          ...emptySummary(),
          actionItems: noted
            ? [
                {
                  text: 'Ana cuida do release',
                  owner: 'Ana',
                  dueDate: null,
                  evidenceSegmentIds: [segments[1].id]
                }
              ]
            : []
        })
      }
    })

    const after = await summarizeAgain(t, meeting.id)

    expect(before?.actionItems).toEqual([])
    expect(after.summary?.actionItems).toEqual([
      {
        text: 'Ana cuida do release',
        owner: 'Ana',
        dueDate: null,
        evidenceSegmentIds: [after.finalTranscript[1].id],
        done: false
      }
    ])
  })
})

describe('User Notes of a Meeting being recorded', () => {
  test('are typed while it records, kept when Meeting Copilot quits, and sent with its Summary once it is finished', async () => {
    const crashed = await startEngine()
    const meeting = await crashed.engine.startMeeting()
    appendBothInFrames(crashed.engine, meeting.id, { microphone: tone(2_000), system: tone(2_000) })

    crashed.engine.setUserNotes(meeting.id, 'Cliente pediu desconto.')
    // The engine is left without closing, as a crash would leave it.
    const next = await startEngine()

    expect(next.engine.getMeeting(meeting.id)).toMatchObject({
      stage: 'interrupted',
      userNotes: 'Cliente pediu desconto.'
    })
    await next.engine.finishMeeting(meeting.id)
    await next.waitForStage(meeting.id, 'ready')
    expect(promptOf(next.llm.requests.at(-1)!.body).user[1]).toBe(
      'User Notes:\nCliente pediu desconto.'
    )
  })
})

describe('exporting a Meeting with User Notes', () => {
  test('writes them between the Summary and the Final Transcript', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.setUserNotes(meeting.id, 'Cobrar a Ana.')

    const { markdown } = t.engine.exportMarkdown(meeting.id)

    expect(markdown).toContain(
      '## User Notes\n\n_Typed by the User; not said in the Meeting._\n\nCobrar a Ana.\n\n## Final Transcript'
    )
  })
})
