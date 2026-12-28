import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { MeetingDetail, Segment } from '../../src/engine'
import { chatCompletion, type SummaryContent } from '../support/fake-llm-server'
import {
  fixturePath,
  startTestEngine,
  type FakeTranscript,
  type TestEngine
} from '../support/engine'

// The fake whisper-server "transcribes" the fixture (8 s of audio) to this.
const planningTranscript: FakeTranscript = {
  language: 'portuguese',
  segments: [
    { start: 0, end: 2, text: 'Bom dia, vamos falar do lançamento.' },
    { start: 2, end: 4, text: 'Decidimos lançar a versão nova na sexta.' },
    { start: 4, end: 6, text: 'A Ana prepara o release notes até quinta.' },
    { start: 6, end: 8, text: 'Ainda não sabemos se o suporte estará pronto.' }
  ]
}

const planningSummary = (s: Segment[]): SummaryContent => ({
  title: 'Lançamento da versão nova',
  mainLanguage: 'portuguese',
  decisions: [{ text: 'Lançar a versão nova na sexta', evidenceSegmentIds: [s[1].id] }],
  actionItems: [
    {
      text: 'Preparar o release notes',
      owner: 'Ana',
      dueDate: 'quinta',
      evidenceSegmentIds: [s[2].id]
    },
    { text: 'Avisar o suporte', owner: null, dueDate: null, evidenceSegmentIds: [s[3].id] }
  ],
  openQuestions: [{ text: 'O suporte estará pronto?', evidenceSegmentIds: [s[3].id, s[1].id] }]
})

/** 20 Dec 2026, 15:30 on this Mac's clock, whatever its time zone. */
const meetingTime = new Date(2026, 11, 20, 15, 30, 5)

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

async function startSummarizing(
  build: (segments: Segment[]) => SummaryContent = planningSummary
): Promise<TestEngine> {
  const engine = await startTestEngine({
    fakeTranscript: planningTranscript,
    clock: () => meetingTime
  })
  engine.llm.answerWith(() => {
    const [meeting] = engine.engine.listMeetings()
    const segments = engine.engine.getMeeting(meeting.id)!.finalTranscript
    return { body: chatCompletion(build(segments)) }
  })
  return engine
}

async function importUntilReady(engine: TestEngine): Promise<MeetingDetail> {
  const meeting = await engine.engine.importFile(fixturePath('planning-pt-br.m4a'))
  await engine.waitForStage(meeting.id, 'ready')
  return engine.engine.getMeeting(meeting.id)!
}

describe('exporting a Meeting to Markdown', () => {
  test('writes title, date, duration, Summary with timestamps and the Final Transcript', async () => {
    t = await startSummarizing()
    const meeting = await importUntilReady(t)
    // Each timestamp is a link that opens the Meeting at that moment in the app.
    const at = (time: string, seconds: number): string =>
      `[${time}](meetingcopilot://meeting/${meeting.id}?t=${seconds})`

    const exported = t.engine.exportMarkdown(meeting.id)

    expect(exported.fileName).toBe('2026-12-20 1530 Lançamento da versão nova.md')
    expect(exported.markdown).toBe(
      [
        '---',
        'title: "Lançamento da versão nova"',
        'date: 2026-12-20T15:30',
        'duration: "0:08"',
        'source: imported',
        'language: portuguese',
        `id: "${meeting.id}"`,
        `link: "meetingcopilot://meeting/${meeting.id}"`,
        '---',
        '',
        '# Lançamento da versão nova',
        '',
        '## Summary',
        '',
        '### Decisions',
        '',
        `- Lançar a versão nova na sexta ${at('0:02', 2)}`,
        '',
        '### Action Items',
        '',
        `- [ ] Preparar o release notes (owner: Ana; due: quinta) ${at('0:04', 4)}`,
        `- [ ] Avisar o suporte ${at('0:06', 6)}`,
        '',
        '### Open Questions',
        '',
        `- O suporte estará pronto? ${at('0:02', 2)} ${at('0:06', 6)}`,
        '',
        '## Final Transcript',
        '',
        // No Speakers: one turn, with the (plain) timestamp of each Segment the Summary cites.
        `${at('0:00', 0)}` +
          ' Bom dia, vamos falar do lançamento. [0:02] Decidimos lançar a versão nova na sexta. [0:04] A Ana prepara o release notes até quinta. [0:06] Ainda não sabemos se o suporte estará pronto.',
        ''
      ].join('\n')
    )
  })

  test('leaves out the Summary of a Meeting that has none and calls it untitled', async () => {
    t = await startSummarizing()
    t.llm.answerWith(() => ({ status: 500, body: { error: { message: 'Provider down' } } }))
    const meeting = await importUntilReady(t)

    const exported = t.engine.exportMarkdown(meeting.id)

    expect(exported.fileName).toBe('2026-12-20 1530 Untitled Meeting.md')
    expect(exported.markdown).toMatch(/^---\ntitle: "Untitled Meeting"\ndate: 2026-12-20T15:30\n/)
    expect(exported.markdown).toContain('\n# Untitled Meeting\n')
    expect(exported.markdown).not.toContain('## Summary')
    expect(exported.markdown).toContain('## Final Transcript')
  })

  test('uses the title the User chose', async () => {
    t = await startSummarizing()
    const meeting = await importUntilReady(t)
    t.engine.renameMeeting(meeting.id, 'Release: v2 / sexta')

    const exported = t.engine.exportMarkdown(meeting.id)

    expect(exported.fileName).toBe('2026-12-20 1530 Release- v2 - sexta.md')
    expect(exported.markdown).toContain('title: "Release: v2 / sexta"\n')
    expect(exported.markdown).toContain('\n# Release: v2 / sexta\n')
  })

  test('writes the Markdown to the file the User picked', async () => {
    t = await startSummarizing()
    const meeting = await importUntilReady(t)
    const folder = await mkdtemp(join(tmpdir(), 'meeting-copilot-export-'))
    try {
      const filePath = join(folder, 'Planning.md')

      await t.engine.exportMeeting(meeting.id, filePath)

      expect(await readFile(filePath, 'utf8')).toBe(t.engine.exportMarkdown(meeting.id).markdown)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })

  test('refuses an unknown Meeting', async () => {
    t = await startSummarizing()

    expect(() => t!.engine.exportMarkdown('nope')).toThrow('Meeting not found: nope')
    await expect(t.engine.exportMeeting('nope', join(tmpdir(), 'x.md'))).rejects.toThrow(
      'Meeting not found: nope'
    )
  })
})

describe('copying a Meeting', () => {
  test('gives the Summary as Markdown, with the timestamps of its evidence', async () => {
    t = await startSummarizing()
    const meeting = await importUntilReady(t)

    expect(t.engine.meetingText(meeting.id, 'summary')).toBe(
      [
        '## Decisions',
        '',
        '- Lançar a versão nova na sexta [0:02]',
        '',
        '## Action Items',
        '',
        '- [ ] Preparar o release notes (owner: Ana; due: quinta) [0:04]',
        '- [ ] Avisar o suporte [0:06]',
        '',
        '## Open Questions',
        '',
        '- O suporte estará pronto? [0:02] [0:06]',
        ''
      ].join('\n')
    )
  })

  test('gives the Final Transcript with timestamps', async () => {
    t = await startSummarizing()
    const meeting = await importUntilReady(t)

    expect(t.engine.meetingText(meeting.id, 'transcript')).toBe(
      '[0:00] Bom dia, vamos falar do lançamento. [0:02] Decidimos lançar a versão nova na sexta. [0:04] A Ana prepara o release notes até quinta. [0:06] Ainda não sabemos se o suporte estará pronto.\n'
    )
  })

  test('refuses to copy what the Meeting does not have', async () => {
    t = await startSummarizing()
    t.llm.answerWith(() => ({ status: 500, body: { error: { message: 'Provider down' } } }))
    const meeting = await importUntilReady(t)

    expect(() => t!.engine.meetingText(meeting.id, 'summary')).toThrow(
      'This Meeting has no Summary to copy'
    )
    expect(() => t!.engine.meetingText('nope', 'transcript')).toThrow('Meeting not found: nope')
  })
})

describe('copying Meetings as context', () => {
  test('gives the Meetings as one document within the token budget in Settings', async () => {
    t = await startSummarizing()
    const meeting = await importUntilReady(t)
    expect(t.engine.getSettings().contextTokenBudget).toBe(150_000)

    const one = t.engine.contextExport([meeting.id])

    expect(one.markdown).toBe(t.engine.exportMarkdown(meeting.id).markdown)
    expect(one).toMatchObject({ meetingCount: 1, trimmedMeetings: 0, tokenBudget: 150_000 })
    expect(one.tokenEstimate).toBeGreaterThan(100)

    t.engine.updateSettings({ contextTokenBudget: 1_000 })
    const second = await importUntilReady(t)
    const both = t.engine.contextExport([second.id, meeting.id, meeting.id])

    expect(both.meetingCount).toBe(2)
    expect(both.tokenBudget).toBe(1_000)
    expect(both.markdown).toMatch(/^---\nmeetings: 2\n/)
    expect(both.tokenEstimate).toBeLessThanOrEqual(1_000)
  })

  test('refuses an unknown Meeting or none', async () => {
    t = await startSummarizing()

    expect(() => t!.engine.contextExport(['nope'])).toThrow('Meeting not found: nope')
    expect(() => t!.engine.contextExport([])).toThrow('Pick at least one Meeting to copy')
  })
})
