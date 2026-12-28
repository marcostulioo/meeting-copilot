import { afterEach, describe, expect, test } from 'vitest'
import type { MeetingDetail, Segment } from '../../src/engine'
import { chatCompletion, type SummaryContent } from '../support/fake-llm-server'
import {
  fixturePath,
  startTestEngine,
  type FakeTranscript,
  type TestEngine
} from '../support/engine'

// The fake whisper-server "transcribes" the fixture to this.
const planningTranscript: FakeTranscript = {
  language: 'portuguese',
  segments: [
    { start: 0, end: 2, text: 'Bom dia, vamos falar do lançamento.' },
    { start: 2, end: 4, text: 'A Ana prepara o release notes até quinta.' },
    { start: 4, end: 6, text: 'O Bruno avisa o suporte.' },
    { start: 6, end: 8, text: 'E alguém revisa a página de preços.' }
  ]
}

interface ActionItemContent {
  text: string
  owner: string | null
  dueDate: string | null
  evidenceSegmentIds: number[]
}

const item = (text: string, segment: Segment, owner: string | null = null): ActionItemContent => ({
  text,
  owner,
  dueDate: null,
  evidenceSegmentIds: [segment.id]
})

const summaryWith = (actionItems: ActionItemContent[]): SummaryContent => ({
  title: 'Lançamento',
  mainLanguage: 'portuguese',
  decisions: [],
  actionItems,
  openQuestions: []
})

const firstSummary = (s: Segment[]): SummaryContent =>
  summaryWith([
    item('Preparar o release notes', s[1], 'Ana'),
    item('Avisar o suporte', s[2], 'Bruno'),
    item('Revisar a página de preços', s[3])
  ])

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

/** Has the fake provider answer with `build`'s Summary of the Meeting's Final Transcript. */
function summarizeAs(engine: TestEngine, build: (segments: Segment[]) => SummaryContent): void {
  engine.llm.answerWith(() => {
    const [meeting] = engine.engine.listMeetings()
    const segments = engine.engine.getMeeting(meeting.id)!.finalTranscript
    return { body: chatCompletion(build(segments)) }
  })
}

async function readyMeeting(): Promise<{ t: TestEngine; meeting: MeetingDetail }> {
  const engine = await startTestEngine({ fakeTranscript: planningTranscript })
  summarizeAs(engine, firstSummary)
  const { id } = await engine.engine.importFile(fixturePath('planning-pt-br.m4a'))
  await engine.waitForStage(id, 'ready')
  return { t: engine, meeting: engine.engine.getMeeting(id)! }
}

const readyCount = (engine: TestEngine, meetingId: string): number =>
  engine.events.filter(
    (e) => e.type === 'meeting-stage-changed' && e.meetingId === meetingId && e.stage === 'ready'
  ).length

/** Regenerates the Summary with `build`'s answer and waits until the Meeting is ready again. */
async function regenerateAs(
  engine: TestEngine,
  meetingId: string,
  build: (segments: Segment[]) => SummaryContent
): Promise<MeetingDetail> {
  summarizeAs(engine, build)
  const before = readyCount(engine, meetingId)
  await engine.engine.regenerateSummary(meetingId)
  await expect.poll(() => readyCount(engine, meetingId), { timeout: 30_000 }).toBe(before + 1)
  return engine.engine.getMeeting(meetingId)!
}

const doneOf = (meeting: MeetingDetail): [string, boolean][] =>
  meeting.summary!.actionItems.map((a) => [a.text, a.done])

describe('checking off Action Items', () => {
  test('a new Summary has every Action Item open', async () => {
    ;({ t } = await readyMeeting())
    const [meeting] = t.engine.listMeetings()

    expect(doneOf(t.engine.getMeeting(meeting.id)!)).toEqual([
      ['Preparar o release notes', false],
      ['Avisar o suporte', false],
      ['Revisar a página de preços', false]
    ])
  })

  test('checks one off and opens it again, saved in the Meeting', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())

    t.engine.setActionItemDone(meeting.id, 'Avisar o suporte', true)
    expect(doneOf(t.engine.getMeeting(meeting.id)!)).toEqual([
      ['Preparar o release notes', false],
      ['Avisar o suporte', true],
      ['Revisar a página de preços', false]
    ])

    t.engine.setActionItemDone(meeting.id, 'Avisar o suporte', false)
    expect(doneOf(t.engine.getMeeting(meeting.id)!).every(([, done]) => !done)).toBe(true)
  })

  test('checking twice keeps it checked; opening an open one keeps it open', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())

    t.engine.setActionItemDone(meeting.id, 'Avisar o suporte', true)
    t.engine.setActionItemDone(meeting.id, 'Avisar o suporte', true)
    t.engine.setActionItemDone(meeting.id, 'Preparar o release notes', false)

    expect(doneOf(t.engine.getMeeting(meeting.id)!)).toEqual([
      ['Preparar o release notes', false],
      ['Avisar o suporte', true],
      ['Revisar a página de preços', false]
    ])
  })

  test('the done state survives closing and reopening the app', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())
    t.engine.setActionItemDone(meeting.id, 'Preparar o release notes', true)

    const { dataDir } = t
    await t.engine.close()

    const reopened = await startTestEngine({ dataDir })
    try {
      expect(doneOf(reopened.engine.getMeeting(meeting.id)!)[0]).toEqual([
        'Preparar o release notes',
        true
      ])
    } finally {
      await reopened.dispose()
    }
  })

  test('is refused for an unknown Meeting or an item the Summary does not have', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())

    expect(() => t!.engine.setActionItemDone('nope', 'Avisar o suporte', true)).toThrow(
      'Meeting not found: nope'
    )
    expect(() => t!.engine.setActionItemDone(meeting.id, 'Comprar pão', true)).toThrow(
      'This Action Item is no longer in the Summary: regenerated meanwhile?'
    )
  })

  test('is refused for a Meeting with no Summary', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.llm.answerWith(() => ({ status: 500, body: { error: { message: 'down' } } }))
    const { id } = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(id, 'ready')

    expect(() => t!.engine.setActionItemDone(id, 'Avisar o suporte', true)).toThrow(
      'This Meeting has no Summary'
    )
  })

  test('is refused for a Meeting in the Trash', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())
    t.engine.trashMeeting(meeting.id)

    expect(() => t!.engine.setActionItemDone(meeting.id, 'Avisar o suporte', true)).toThrow(
      `Meeting not found: ${meeting.id}`
    )
  })

  test('restoring a Meeting from the Trash brings its checked items back', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())
    t.engine.setActionItemDone(meeting.id, 'Avisar o suporte', true)

    t.engine.trashMeeting(meeting.id)
    t.engine.restoreMeeting(meeting.id)

    expect(doneOf(t.engine.getMeeting(meeting.id)!)[1]).toEqual(['Avisar o suporte', true])
  })
})

describe('a regenerated Summary', () => {
  test('keeps an item checked when the same item survives, matched by its text ignoring case, accents, punctuation and spacing', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())
    t.engine.setActionItemDone(meeting.id, 'Preparar o release notes', true)
    t.engine.setActionItemDone(meeting.id, 'Revisar a página de preços', true)

    const again = await regenerateAs(t, meeting.id, (s) =>
      summaryWith([
        // Same item, reworded only in case, accents, punctuation and spacing; new owner.
        item('preparar  o Release Notes.', s[1], 'Bruno'),
        item('Avisar o suporte', s[2], 'Bruno'),
        // A different item: the text changed.
        item('Revisar os preços do site', s[3])
      ])
    )

    expect(doneOf(again)).toEqual([
      ['preparar  o Release Notes.', true],
      ['Avisar o suporte', false],
      ['Revisar os preços do site', false]
    ])
  })

  test('forgets the done state of items it dropped, so they come back open', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())
    t.engine.setActionItemDone(meeting.id, 'Avisar o suporte', true)

    await regenerateAs(t, meeting.id, (s) => summaryWith([item('Preparar o release notes', s[1])]))
    const back = await regenerateAs(t, meeting.id, firstSummary)

    expect(doneOf(back).every(([, done]) => !done)).toBe(true)
  })

  test('two items with the same text share one done state', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())

    const twice = await regenerateAs(t, meeting.id, (s) =>
      summaryWith([item('Avisar o suporte', s[2], 'Bruno'), item('Avisar o Suporte!', s[3])])
    )
    t.engine.setActionItemDone(twice.id, 'Avisar o suporte', true)

    expect(doneOf(t.engine.getMeeting(meeting.id)!)).toEqual([
      ['Avisar o suporte', true],
      ['Avisar o Suporte!', true]
    ])
  })

  test('an item with no letter or digit is matched by its text as written', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())
    const odd = (s: Segment[]): SummaryContent =>
      summaryWith([item('???', s[1]), item('!!!', s[2])])

    await regenerateAs(t, meeting.id, odd)
    t.engine.setActionItemDone(meeting.id, '???', true)
    const again = await regenerateAs(t, meeting.id, odd)

    expect(doneOf(again)).toEqual([
      ['???', true],
      ['!!!', false]
    ])
  })
})

describe('the done state in exports', () => {
  test('the Markdown export, the copied Summary and the Context export write [x] and [ ]', async () => {
    let meeting: MeetingDetail
    ;({ t, meeting } = await readyMeeting())
    t.engine.setActionItemDone(meeting.id, 'Avisar o suporte', true)

    const { markdown } = t.engine.exportMarkdown(meeting.id)
    expect(markdown).toContain('- [ ] Preparar o release notes (owner: Ana) [0:02]')
    expect(markdown).toContain('- [x] Avisar o suporte (owner: Bruno) [0:04]')
    expect(markdown).toContain('- [ ] Revisar a página de preços [0:06]')

    const copied = t.engine.meetingText(meeting.id, 'summary')
    expect(copied).toContain('- [x] Avisar o suporte')
    expect(copied).toContain('- [ ] Preparar o release notes')

    const context = t.engine.contextExport([meeting.id]).markdown
    expect(context).toContain('- [x] Avisar o suporte')
    expect(context).toContain('- [ ] Revisar a página de preços')
  })
})
