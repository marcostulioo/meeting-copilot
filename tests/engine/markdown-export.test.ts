import { describe, expect, test } from 'vitest'
import {
  renderCopyableText,
  renderMeetingMarkdown,
  type ExportableMeeting,
  type Segment
} from '../../src/engine'

// The Markdown is a pure function of a Meeting, so these cases build Meetings by hand: Speakers
// and User Notes are not produced by the engine yet (tickets 12 and 06).

const segment = (id: number, startMs: number, speaker: string | null, text: string): Segment => ({
  id,
  channel: speaker === 'Me' ? 'microphone' : 'system',
  speaker,
  startMs,
  endMs: startMs + 3_000,
  text
})

const aMeeting = (overrides: Partial<ExportableMeeting> = {}): ExportableMeeting => ({
  id: 'm1',
  source: 'live',
  stage: 'ready',
  failureReason: null,
  title: 'Weekly sync',
  createdAt: new Date(2026, 0, 5, 9, 7).toISOString(),
  durationMs: 3_723_000,
  mainLanguage: 'english',
  summaryFailureReason: null,
  finalTranscript: [],
  speakers: [],
  summary: null,
  ...overrides
})

describe('the Markdown of a Meeting', () => {
  test('lists the Speakers in the order they first spoke and labels each Segment', () => {
    const { markdown } = renderMeetingMarkdown(
      aMeeting({
        finalTranscript: [
          segment(1, 0, 'Me', 'Good morning.'),
          segment(2, 3_000, 'Ana', 'Morning!'),
          segment(3, 3_605_000, 'Me', 'Wrapping up.'),
          segment(4, 3_700_000, null, 'Bye.')
        ]
      })
    )

    expect(markdown).toBe(
      [
        '# Weekly sync',
        '',
        '- **Date:** 2026-01-05 09:07',
        '- **Duration:** 1:02:03',
        '- **Speakers:** Me, Ana',
        '',
        '## Final Transcript',
        '',
        '**[0:00] Me:** Good morning.',
        '',
        '**[0:03] Ana:** Morning!',
        '',
        '**[1:00:05] Me:** Wrapping up.',
        '',
        '**[1:01:40]** Bye.',
        ''
      ].join('\n')
    )
  })

  test('puts the User Notes between the Summary and the Final Transcript', () => {
    const { markdown } = renderMeetingMarkdown(
      aMeeting({
        userNotes: '  Ask Ana about the budget.\nCheck the deadline.  ',
        finalTranscript: [segment(1, 0, 'Me', 'Hi.')],
        summary: {
          decisions: [],
          actionItems: [],
          openQuestions: [],
          provider: 'ollama',
          model: 'qwen3:8b',
          createdAt: '2026-01-05T10:00:00.000Z'
        }
      })
    )

    expect(markdown).toContain(
      [
        '### Decisions',
        '',
        '_No Decisions were made._',
        '',
        '### Action Items',
        '',
        '_No Action Items were taken on._',
        '',
        '### Open Questions',
        '',
        '_No Open Questions were left._',
        '',
        '## User Notes',
        '',
        'Ask Ana about the budget.\nCheck the deadline.',
        '',
        '## Final Transcript',
        ''
      ].join('\n')
    )
  })

  test('writes nothing for blank User Notes, an unknown duration or an empty transcript', () => {
    const { markdown } = renderMeetingMarkdown(
      aMeeting({ userNotes: '   ', durationMs: null, stage: 'transcribing' })
    )

    expect(markdown).toBe(['# Weekly sync', '', '- **Date:** 2026-01-05 09:07', ''].join('\n'))
  })

  test('keeps a multi-line title on one line', () => {
    const { markdown, fileName } = renderMeetingMarkdown(aMeeting({ title: 'Weekly\n  sync ' }))

    expect(markdown.split('\n')[0]).toBe('# Weekly sync')
    expect(fileName).toBe('2026-01-05 0907 Weekly sync.md')
  })

  test('cites a Summary item without timestamps when its evidence is not in the transcript', () => {
    const { markdown } = renderMeetingMarkdown(
      aMeeting({
        finalTranscript: [segment(1, 0, 'Me', 'Hi.')],
        summary: {
          decisions: [{ text: 'Ship it', evidenceSegmentIds: [99] }],
          actionItems: [
            { text: 'Write the notes', owner: null, dueDate: 'Friday', evidenceSegmentIds: [1] }
          ],
          openQuestions: [],
          provider: 'openrouter',
          model: 'x/y',
          createdAt: '2026-01-05T10:00:00.000Z'
        }
      })
    )

    expect(markdown).toContain('- Ship it\n')
    expect(markdown).toContain('- [ ] Write the notes (due: Friday) (0:00)\n')
  })
})

describe('the file name of an export', () => {
  test.each([
    ['a title with slashes and colons', 'Q1: plan / review', '2026-01-05 0907 Q1- plan - review.md'],
    ['a title starting with dots', '...hidden', '2026-01-05 0907 hidden.md'],
    ['a title with control characters', 'Tab\there', '2026-01-05 0907 Tab here.md'],
    ['a title made only of dots', '...', '2026-01-05 0907 Untitled Meeting.md'],
    ['no title', null, '2026-01-05 0907 Untitled Meeting.md']
  ])('is safe for macOS for %s', (_case, title, expected) => {
    expect(renderMeetingMarkdown(aMeeting({ title })).fileName).toBe(expected)
  })

  test.each([
    ['ASCII', 'a'.repeat(300)],
    ['Portuguese', 'ação '.repeat(100)],
    ['Chinese', '会议'.repeat(150)],
    ['emoji', '🎉'.repeat(150)]
  ])('stays within macOS 255-byte names for a long %s title', (_case, title) => {
    const { fileName } = renderMeetingMarkdown(aMeeting({ title }))

    expect(Buffer.byteLength(fileName, 'utf8')).toBeLessThanOrEqual(255)
    expect(fileName.startsWith(`2026-01-05 0907 ${title.slice(0, 10)}`)).toBe(true)
    expect(fileName).toMatch(/\.md$/)
    // No character is cut in half.
    expect(fileName).toBe(Buffer.from(fileName, 'utf8').toString('utf8'))
    expect(fileName.isWellFormed()).toBe(true)
  })
})

describe('the text the User copies', () => {
  test('refuses a transcript the Meeting does not have', () => {
    expect(() => renderCopyableText(aMeeting(), 'transcript')).toThrow(
      'This Meeting has no Final Transcript to copy'
    )
  })

  test('labels the Speakers in the copied transcript', () => {
    const text = renderCopyableText(
      aMeeting({ finalTranscript: [segment(1, 1_000, 'Speaker 1', 'Olá.')] }),
      'transcript'
    )

    expect(text).toBe('**[0:01] Speaker 1:** Olá.\n')
  })
})
