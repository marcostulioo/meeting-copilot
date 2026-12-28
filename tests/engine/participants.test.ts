import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, test } from 'vitest'
import type { MeetingDetail } from '../../src/engine'
import {
  fixturePath,
  startTestEngine,
  type FakeTranscript,
  type TestEngine
} from '../support/engine'

// Participants and Speaker name suggestions (ticket 48): the User lists who took part; the app
// suggests a name for each unnamed Speaker from what was said (never from voices), with the
// Segments that support it, and accepting one names the Speaker as a rename does.

// Three voices: A introduces himself as Bruno and thanks B (Carla), then asks C (Ana).
const conversation: FakeTranscript = {
  language: 'portuguese',
  segments: [
    { start: 0, end: 4, text: 'Oi, aqui é o Bruno, do time de dados.' },
    { start: 4, end: 8, text: 'Eu fecho o relatório até quinta.' },
    { start: 8, end: 12, text: 'Obrigado, Carla. E os testes, Ana?' },
    { start: 12, end: 16, text: 'Eu termino até sexta.' },
    { start: 16, end: 20, text: 'Perfeito.' },
    { start: 20, end: 24, text: 'Até mais.' }
  ]
}
const turn = (startS: number, endS: number, speaker: number) => ({
  startMs: startS * 1000,
  endMs: endS * 1000,
  speaker
})
const voices = [
  turn(0, 4, 0),
  turn(4, 8, 1),
  turn(8, 12, 0),
  turn(12, 16, 2),
  turn(16, 20, 0),
  turn(20, 24, 1)
]

let t: TestEngine | undefined
let dataDir: string | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
  if (dataDir) await rm(dataDir, { recursive: true, force: true })
  dataDir = undefined
})

async function start(): Promise<TestEngine> {
  dataDir ??= await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
  return startTestEngine({
    fakeTranscript: conversation,
    fakeDiarization: { turns: voices },
    dataDir
  })
}

/** The conversation above, imported, separated into three Speakers and ready. */
async function readyMeeting(): Promise<MeetingDetail> {
  t = await start()
  const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
  await t.waitForStage(meeting.id, 'ready')
  return t.engine.getMeeting(meeting.id)!
}

const idsAt = (meeting: MeetingDetail, ...indexes: number[]): number[] =>
  indexes.map((i) => meeting.finalTranscript[i].id)

const suggestedNames = (meeting: MeetingDetail): [string, string][] =>
  meeting.nameSuggestions.map((s) => [s.label, s.name])

describe('name suggestions', () => {
  test('name each unnamed Speaker of a ready Meeting from what was said, with its evidence', async () => {
    const meeting = await readyMeeting()

    expect(meeting.speakers.map((s) => s.label)).toEqual(['Speaker 1', 'Speaker 2', 'Speaker 3'])
    expect(meeting.nameSuggestions).toEqual([
      {
        label: 'Speaker 1',
        name: 'Bruno',
        reason: 'introduced',
        evidenceSegmentIds: idsAt(meeting, 0)
      },
      {
        label: 'Speaker 2',
        name: 'Carla',
        reason: 'addressed',
        evidenceSegmentIds: idsAt(meeting, 1, 2)
      },
      {
        label: 'Speaker 3',
        name: 'Ana',
        reason: 'addressed',
        evidenceSegmentIds: idsAt(meeting, 2, 3)
      }
    ])
  })

  test('accepting one names the Speaker as a rename does and lists them as a participant', async () => {
    const { id } = await readyMeeting()

    t!.engine.acceptNameSuggestion(id, 'Speaker 2', 'Carla')

    const named = t!.engine.getMeeting(id)!
    expect(named.speakers).toContainEqual({ label: 'Speaker 2', name: 'Carla' })
    expect(named.finalTranscript.map((s) => s.speaker)).toEqual([
      'Speaker 1',
      'Carla',
      'Speaker 1',
      'Speaker 3',
      'Speaker 1',
      'Carla'
    ])
    expect(named.participants).toEqual(['Carla'])
    expect(suggestedNames(named)).toEqual([
      ['Speaker 1', 'Bruno'],
      ['Speaker 3', 'Ana']
    ])
    // A participant already listed is not listed twice.
    t!.engine.setParticipants(id, ['ana'])
    t!.engine.acceptNameSuggestion(id, 'Speaker 3', 'Ana')
    expect(t!.engine.getMeeting(id)!.participants).toEqual(['ana'])
  })

  test('accepting one is refused like a rename: unknown Meeting, unknown Speaker, "Me"', async () => {
    const { id } = await readyMeeting()

    expect(() => t!.engine.acceptNameSuggestion('nope', 'Speaker 1', 'Bruno')).toThrow(/not found/)
    expect(() => t!.engine.acceptNameSuggestion(id, 'Speaker 9', 'Bruno')).toThrow(/no "Speaker 9"/)
    expect(() => t!.engine.acceptNameSuggestion(id, 'Me', 'Bruno')).toThrow(/no "Me"/)
    expect(t!.engine.getMeeting(id)!.participants).toEqual([])
  })

  test('a blank name or the label gives the Speaker its label back and lists no one', async () => {
    const { id } = await readyMeeting()

    t!.engine.acceptNameSuggestion(id, 'Speaker 1', ' ')
    t!.engine.acceptNameSuggestion(id, 'Speaker 2', 'Speaker 2')

    expect(t!.engine.getMeeting(id)!.participants).toEqual([])
  })

  test("a name another Speaker has, or the User's own, is never suggested", async () => {
    const { id } = await readyMeeting()

    t!.engine.renameSpeaker(id, 'Speaker 3', 'Carla')
    t!.engine.updateSettings({ userName: 'Bruno' })

    expect(suggestedNames(t!.engine.getMeeting(id)!)).toEqual([])
  })

  test('dismissing one hides it for good, even after a restart', async () => {
    const { id } = await readyMeeting()

    t!.engine.dismissNameSuggestion(id, 'Speaker 1', 'Bruno')
    expect(suggestedNames(t!.engine.getMeeting(id)!)).toEqual([
      ['Speaker 2', 'Carla'],
      ['Speaker 3', 'Ana']
    ])

    await t!.dispose()
    t = await start()
    const again = t.engine.getMeeting(id)!
    expect(suggestedNames(again)).toEqual([
      ['Speaker 2', 'Carla'],
      ['Speaker 3', 'Ana']
    ])
    // The Speaker was not renamed.
    expect(again.speakers[0]).toEqual({ label: 'Speaker 1', name: 'Speaker 1' })
  })

  test('dismissing is refused for an unknown Meeting or Speaker', async () => {
    const { id } = await readyMeeting()

    expect(() => t!.engine.dismissNameSuggestion('nope', 'Speaker 1', 'Bruno')).toThrow(/not found/)
    expect(() => t!.engine.dismissNameSuggestion(id, 'Me', 'Bruno')).toThrow(/no "Me"/)
  })

  test("take a participant's spelling", async () => {
    const { id } = await readyMeeting()

    t!.engine.setParticipants(id, ['Ana Souza', 'Carla Dias'])

    expect(suggestedNames(t!.engine.getMeeting(id)!)).toEqual([
      ['Speaker 1', 'Bruno'],
      ['Speaker 2', 'Carla Dias'],
      ['Speaker 3', 'Ana Souza']
    ])
  })
})

describe('participants', () => {
  test("are kept tidy, in the User's order, and survive a restart", async () => {
    const { id } = await readyMeeting()
    expect(t!.engine.getMeeting(id)!.participants).toEqual([])

    expect(
      t!.engine.setParticipants(id, [' Ana ', 'Bruno', '', 'ANA', 'Débora', 'debora'])
    ).toEqual(['Ana', 'Bruno', 'Débora'])

    await t!.dispose()
    t = await start()
    expect(t.engine.getMeeting(id)!.participants).toEqual(['Ana', 'Bruno', 'Débora'])
    t.engine.setParticipants(id, [])
    expect(t.engine.getMeeting(id)!.participants).toEqual([])
  })

  test.each([
    ['not a list', 'Ana', /list of names/],
    ['not names', ['Ana', 3], /must be a name/],
    ['on two lines', ['Ana\nSpeaker 1: hi'], /one line/],
    ['too long', ['A'.repeat(61)], /at most 60 characters/],
    ['too many', Array.from({ length: 51 }, (_, i) => `P${i}`), /at most 50 participants/]
  ])('are refused when %s', async (_, names, error) => {
    const { id } = await readyMeeting()

    expect(() => t!.engine.setParticipants(id, names as string[])).toThrow(error)
    expect(t!.engine.getMeeting(id)!.participants).toEqual([])
  })

  test('are refused for an unknown Meeting', async () => {
    t = await start()
    expect(() => t!.engine.setParticipants('nope', ['Ana'])).toThrow(/not found/)
  })

  test('are written in the Markdown export', async () => {
    const { id } = await readyMeeting()
    t!.engine.setParticipants(id, ['Ana', 'Bruno "B" Lima'])

    const { markdown } = t!.engine.exportMarkdown(id)

    expect(markdown).toContain('participants: ["Ana", "Bruno \\"B\\" Lima"]')
  })
})

describe('a database from before participants', () => {
  test('upgrades with no participants and nothing dismissed', async () => {
    // A deliberate exception to "only the public interface": an upgrade can only be tested from
    // a database an older version left behind, so this takes the tables of migration 15 out of a
    // new database (and any later ones would have to go too), sets the schema version back to
    // 14 and adds a Meeting by hand.
    t = await start()
    await t.dispose()
    t = undefined
    const db = new DatabaseSync(join(dataDir!, 'meeting-copilot.sqlite'))
    db.exec(`
      DROP TABLE participants;
      DROP TABLE dismissed_name_suggestions;
      INSERT INTO meetings (id, source, stage, title, created_at) VALUES
        ('old', 'imported', 'ready', 'Kickoff', '2026-01-01T10:00:00.000Z');
      INSERT INTO segments (meeting_id, kind, speaker, start_ms, end_ms, text) VALUES
        ('old', 'final', 'Speaker 1', 0, 2000, 'Aqui é a Ana.');
      PRAGMA user_version = 14;
    `)
    db.close()

    t = await start()
    const old = t.engine.getMeeting('old')!

    expect(old.participants).toEqual([])
    expect(old.nameSuggestions.map((s) => s.name)).toEqual(['Ana'])
    t.engine.setParticipants('old', ['Ana'])
    t.engine.dismissNameSuggestion('old', 'Speaker 1', 'Ana')
    expect(t.engine.getMeeting('old')).toMatchObject({ participants: ['Ana'], nameSuggestions: [] })
  })
})
