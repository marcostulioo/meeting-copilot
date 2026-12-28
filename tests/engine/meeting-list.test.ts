import { afterEach, describe, expect, test } from 'vitest'
import { startTestEngine, type TestEngine } from '../support/engine'
import { writeMeetings, type FixtureMeeting } from '../support/meeting-database'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

/** Starts the engine on a data folder holding these Meetings. */
async function startWith(meetings: FixtureMeeting[]): Promise<TestEngine> {
  return startTestEngine({ dataDir: await writeMeetings(meetings) })
}

const at = (day: number): Date => new Date(Date.UTC(2026, 11, day, 9))

describe('the Meeting list', () => {
  test('previews each Meeting by its first Decision', async () => {
    t = await startWith([
      {
        id: 'planning',
        title: 'Planning',
        createdAt: at(1),
        summary: {
          actionItems: [{ text: 'Ana corrige o login' }],
          decisions: [{ text: 'O bug do login é a prioridade' }, { text: 'Deploy na sexta' }]
        }
      }
    ])

    expect(t.engine.listMeetingItems()).toMatchObject([
      { id: 'planning', title: 'Planning', preview: 'O bug do login é a prioridade' }
    ])
  })

  test('without a Decision, previews the first item of the Summary; without one, nothing', async () => {
    t = await startWith([
      {
        id: 'actions',
        title: null,
        createdAt: at(3),
        summary: {
          actionItems: [{ text: 'Bruno envia a proposta\naté sexta' }],
          openQuestions: [{ text: 'Quem paga?' }]
        }
      },
      {
        id: 'questions',
        title: null,
        createdAt: at(2),
        summary: { openQuestions: [{ text: '  Quem paga?  ' }] }
      },
      { id: 'empty-summary', title: null, createdAt: at(1), summary: {} },
      { id: 'no-summary', title: null, createdAt: at(0) }
    ])

    expect(t.engine.listMeetingItems().map((m) => [m.id, m.preview])).toEqual([
      // One line: what follows the first line break is left out.
      ['actions', 'Bruno envia a proposta'],
      ['questions', 'Quem paga?'],
      ['empty-summary', null],
      ['no-summary', null]
    ])
  })

  test('carries each Speaker in order of first appearance, with the names the User gave them', async () => {
    t = await startWith([
      {
        id: 'call',
        title: 'Call',
        createdAt: at(1),
        segments: [
          { speaker: 'Speaker 2', startMs: 0, text: 'Bom dia.' },
          { speaker: 'Me', startMs: 2_000, text: 'Oi.' },
          { speaker: null, startMs: 4_000, text: '…' },
          { speaker: 'Speaker 1', startMs: 6_000, text: 'Tudo bem?' },
          { speaker: 'Speaker 2', startMs: 8_000, text: 'Sim.' }
        ],
        speakerNames: { 'Speaker 2': 'Ana' }
      },
      { id: 'silent', title: 'Silent', createdAt: at(0) }
    ])

    expect(t.engine.listMeetingItems().map((m) => m.speakers)).toEqual([
      [
        { label: 'Speaker 2', name: 'Ana' },
        { label: 'Me', name: 'Me' },
        { label: 'Speaker 1', name: 'Speaker 1' }
      ],
      []
    ])
  })

  test('lists the same Meetings as listMeetings, within a Folder when given a scope', async () => {
    t = await startWith([
      { id: 'kickoff', title: 'Kickoff', createdAt: at(2), folder: 'Clients' },
      { id: 'standup', title: 'Standup', createdAt: at(1) }
    ])
    const clients = t.engine.listFolders()[0]

    expect(t.engine.listMeetingItems().map((m) => m.id)).toEqual(
      t.engine.listMeetings().map((m) => m.id)
    )
    expect(t.engine.listMeetingItems({ folderId: clients.id })).toMatchObject([
      { id: 'kickoff', folder: { id: clients.id, name: 'Clients' } }
    ])
    expect(t.engine.listMeetingItems({ folderId: null }).map((m) => m.id)).toEqual(['standup'])
  })
})
