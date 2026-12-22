import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { startTestEngine, type TestEngine } from '../support/engine'
import { importReady, startWithTranscripts } from '../support/fake-whisper'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

describe('searching Meetings', () => {
  test('finds the Segment whose text matches, with its Meeting and time', async () => {
    t = await startWithTranscripts([
      { start: 0, end: 3, text: 'Bom dia a todos.' },
      { start: 3, end: 7.5, text: 'Precisamos fechar o orçamento do trimestre.' }
    ])
    const meeting = await importReady(t)
    const { finalTranscript, title } = t.engine.getMeeting(meeting.id)!
    const segment = finalTranscript[1]

    const hits = t.engine.searchMeetings('orçamento')

    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({
      meetingId: meeting.id,
      // The title generated with the Summary (the fake provider's).
      meetingTitle: title,
      meetingCreatedAt: meeting.createdAt,
      match: { source: 'segment', segmentId: segment.id, startMs: 3_000 }
    })
    expect(hits[0].excerpt).toEqual([
      { text: 'Precisamos fechar o ', matched: false },
      { text: 'orçamento', matched: true },
      { text: ' do trimestre.', matched: false }
    ])
  })

  test('finds nothing when no Meeting says the words', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
    await importReady(t)

    expect(t.engine.searchMeetings('orçamento')).toEqual([])
  })

  test('finds nothing for a query with no words in it', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
    await importReady(t)

    expect(t.engine.searchMeetings('')).toEqual([])
    expect(t.engine.searchMeetings('   ')).toEqual([])
    expect(t.engine.searchMeetings('?!* "')).toEqual([])
  })

  test('ignores accents and case, both in the query and in the transcript', async () => {
    t = await startWithTranscripts([
      { start: 0, end: 3, text: 'A REUNIÃO de orçamento.' },
      { start: 3, end: 6, text: 'Foi uma reuniao rapida.' }
    ])
    await importReady(t)

    const texts = (query: string): string[] =>
      t!.engine.searchMeetings(query).map((hit) => hit.excerpt.map((p) => p.text).join(''))

    expect(texts('Orcamento')).toEqual(['A REUNIÃO de orçamento.'])
    expect(texts('ORÇAMENTO')).toEqual(['A REUNIÃO de orçamento.'])
    expect(texts('rápida')).toEqual(['Foi uma reuniao rapida.'])
    expect(texts('reunião').sort()).toEqual(['A REUNIÃO de orçamento.', 'Foi uma reuniao rapida.'])
  })

  test('matches words that start with what the User typed, so results show while typing', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Precisamos fechar o orçamento.' }])
    await importReady(t)

    const [hit] = t.engine.searchMeetings('orça')

    expect(hit.excerpt).toContainEqual({ text: 'orçamento', matched: true })
  })

  test('requires every word typed to appear in the Segment', async () => {
    t = await startWithTranscripts([
      { start: 0, end: 3, text: 'Vamos revisar o orçamento.' },
      { start: 3, end: 6, text: 'O orçamento de marketing foi aprovado.' }
    ])
    await importReady(t)

    const hits = t.engine.searchMeetings('orçamento marketing')

    expect(hits).toHaveLength(1)
    expect(hits[0].match).toMatchObject({ startMs: 3_000 })
  })

  test('treats search syntax the User types as plain words, never as an error', async () => {
    t = await startWithTranscripts([
      { start: 0, end: 3, text: 'Decidimos usar Node e não Python.' }
    ])
    await importReady(t)

    for (const query of [
      '"node',
      'node AND',
      'OR',
      'NOT python',
      'NEAR(node',
      'text:node',
      'node*',
      '-node',
      '(node',
      'node^',
      "d'água"
    ]) {
      expect(() => t!.engine.searchMeetings(query), query).not.toThrow()
    }
    expect(t.engine.searchMeetings('node AND')).toEqual([])
    expect(t.engine.searchMeetings('"node')).toHaveLength(1)
    // As FTS5 syntax this would match; as plain words, "or" and "java" are not in the Segment.
    expect(t.engine.searchMeetings('python OR java')).toEqual([])
  })

  test('searches every Meeting and ranks the closest matches first', async () => {
    t = await startWithTranscripts(
      [
        {
          start: 0,
          end: 6,
          text: 'Depois de muita conversa sobre prazos, equipe, contratações e o roadmap do produto, falamos rapidamente do orçamento.'
        }
      ],
      [{ start: 0, end: 3, text: 'Orçamento: o orçamento estourou.' }]
    )
    const passing = await importReady(t)
    const focused = await importReady(t)

    const hits = t.engine.searchMeetings('orçamento')

    expect(hits.map((hit) => hit.meetingId)).toEqual([focused.id, passing.id])
    // A long Segment is cut to a window around the match.
    expect(hits[1].excerpt[0].text).toMatch(/^…/)
    expect(hits[1].excerpt.slice(-2)).toEqual([
      { text: 'orçamento', matched: true },
      { text: '.', matched: false }
    ])
  })

  describe('titles', () => {
    test('finds a Meeting by its title', async () => {
      t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
      const meeting = await importReady(t)

      t.engine.renameMeeting(meeting.id, 'Planejamento do trimestre')
      const hits = t.engine.searchMeetings('trimestre')

      expect(hits).toEqual([
        {
          meetingId: meeting.id,
          meetingTitle: 'Planejamento do trimestre',
          meetingCreatedAt: meeting.createdAt,
          match: { source: 'title' },
          excerpt: [
            { text: 'Planejamento do ', matched: false },
            { text: 'trimestre', matched: true }
          ]
        }
      ])
      expect(t.engine.getMeeting(meeting.id)?.title).toBe('Planejamento do trimestre')
    })

    test('keeps the index in step when the title changes', async () => {
      t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
      const meeting = await importReady(t)

      t.engine.renameMeeting(meeting.id, 'Planejamento do trimestre')
      t.engine.renameMeeting(meeting.id, 'Retrospectiva')

      expect(t.engine.searchMeetings('planejamento')).toEqual([])
      expect(t.engine.searchMeetings('retrospectiva')).toHaveLength(1)
    })

    test('lists title matches before transcript matches', async () => {
      t = await startWithTranscripts(
        [{ start: 0, end: 3, text: 'Orçamento, orçamento e mais orçamento.' }],
        [{ start: 0, end: 3, text: 'Bom dia a todos.' }]
      )
      const saidIt = await importReady(t)
      const titled = await importReady(t)
      t.engine.renameMeeting(titled.id, 'Revisão do orçamento anual de marketing e vendas')

      const hits = t.engine.searchMeetings('orçamento')

      expect(hits.map((hit) => [hit.meetingId, hit.match.source])).toEqual([
        [titled.id, 'title'],
        [saidIt.id, 'segment']
      ])
      expect(hits[1].meetingTitle).toBe(t.engine.getMeeting(saidIt.id)!.title)
    })

    test('trims the title and refuses a blank one', async () => {
      t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
      const meeting = await importReady(t)

      t.engine.renameMeeting(meeting.id, '  Retrospectiva  ')
      expect(() => t!.engine.renameMeeting(meeting.id, '   ')).toThrow(/title cannot be blank/)

      expect(t.engine.getMeeting(meeting.id)?.title).toBe('Retrospectiva')
    })

    test('refuses to rename a Meeting that does not exist', async () => {
      t = await startWithTranscripts([])

      expect(() => t!.engine.renameMeeting('no-such-meeting', 'Planning')).toThrow(/not found/)
    })
  })

  test('finds Meetings saved before search existed', async () => {
    // A deliberate exception to "only the public interface": an upgrade can only be tested
    // from a database an older version left behind, so this writes schema version 1 by hand.
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    const db = new DatabaseSync(join(dataDir, 'meeting-copilot.sqlite'))
    db.exec(`
      CREATE TABLE meetings (
        id TEXT PRIMARY KEY, source TEXT NOT NULL, stage TEXT NOT NULL, failure_reason TEXT,
        title TEXT, created_at TEXT NOT NULL, duration_ms INTEGER, main_language TEXT
      );
      CREATE TABLE segments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, channel TEXT, speaker TEXT,
        start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, text TEXT NOT NULL
      );
      INSERT INTO meetings VALUES
        ('old', 'imported', 'ready', NULL, 'Kickoff do projeto', '2026-01-01T10:00:00.000Z', 5000, 'portuguese');
      INSERT INTO segments (meeting_id, kind, start_ms, end_ms, text) VALUES
        ('old', 'final', 1000, 4000, 'Vamos definir o escopo.'),
        ('old', 'provisional', 1000, 4000, 'Vamos definir o esco');
      PRAGMA user_version = 1;
    `)
    db.close()
    try {
      t = await startTestEngine({ dataDir, ownsDataDir: true })

      expect(t.engine.searchMeetings('kickoff')).toMatchObject([
        { meetingId: 'old', match: { source: 'title' } }
      ])
      expect(t.engine.searchMeetings('escopo')).toMatchObject([
        { meetingId: 'old', match: { source: 'segment', startMs: 1000 } }
      ])
      // Provisional Segments are replaced by the Final Transcript, so they are not searched.
      expect(t.engine.searchMeetings('esco')).toHaveLength(1)
    } catch (error) {
      await rm(dataDir, { recursive: true, force: true })
      throw error
    }
  })
})
