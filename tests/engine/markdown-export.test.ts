import { describe, expect, test } from 'vitest'
import {
  renderCopyableText,
  renderMeetingMarkdown,
  type MeetingDetail,
  type Segment,
  type Summary
} from '../../src/engine'

// The Markdown is a pure function of a Meeting, so these cases build Meetings by hand.

const segment = (id: number, startMs: number, speaker: string | null, text: string): Segment => ({
  id,
  channel: speaker === 'Me' ? 'microphone' : 'system',
  speaker,
  startMs,
  endMs: startMs + 3_000,
  text
})

const aMeeting = (overrides: Partial<MeetingDetail> = {}): MeetingDetail => ({
  id: 'm1',
  source: 'live',
  stage: 'ready',
  failureReason: null,
  title: 'Weekly sync',
  createdAt: new Date(2026, 0, 5, 9, 7).toISOString(),
  durationMs: 3_723_000,
  mainLanguage: 'english',
  summaryFailureReason: null,
  audioKeptAt: null,
  folder: null,
  finalTranscript: [],
  speakers: [],
  summary: null,
  userNotes: '',
  summaryTemplate: null,
  participants: [],
  nameSuggestions: [],
  ...overrides
})

/** A timestamp as the export writes it: a link that opens Meeting m1 at that moment. */
const at = (time: string, seconds: number): string =>
  `[${time}](meetingcopilot://meeting/m1?t=${seconds})`

const aSummary = (overrides: Partial<Summary> = {}): Summary => ({
  decisions: [],
  actionItems: [],
  openQuestions: [],
  provider: 'openrouter',
  model: 'x/y',
  createdAt: '2026-01-05T10:00:00.000Z',
  template: 'default',
  stale: false,
  ...overrides
})

describe('the Markdown of a Meeting', () => {
  test('starts with front matter, then the title and a turn per Speaker', () => {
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
        '---',
        'title: "Weekly sync"',
        'date: 2026-01-05T09:07',
        'duration: "1:02:03"',
        'speakers: ["Me", "Ana"]',
        'source: live',
        'language: english',
        'id: "m1"',
        'link: "meetingcopilot://meeting/m1"',
        '---',
        '',
        '# Weekly sync',
        '',
        '_"Me" is the User, who recorded the Meeting._',
        '',
        '## Final Transcript',
        '',
        `${at('0:00', 0)} Me: Good morning.`,
        '',
        `${at('0:03', 3)} Ana: Morning!`,
        '',
        `${at('1:00:05', 3605)} Me: Wrapping up.`,
        '',
        `${at('1:01:40', 3700)} Bye.`,
        ''
      ].join('\n')
    )
  })

  test('merges consecutive Segments of one Speaker into a turn of up to a minute', () => {
    const { markdown } = renderMeetingMarkdown(
      aMeeting({
        source: 'imported',
        finalTranscript: [
          segment(1, 0, 'Ana', 'First.'),
          segment(2, 3_000, 'Ana', 'Second.'),
          segment(3, 59_000, 'Ana', 'Still the first minute.'),
          segment(4, 60_000, 'Ana', 'A new paragraph.'),
          segment(5, 64_000, 'Bruno', 'My turn.'),
          segment(6, 70_000, null, 'Unknown voice.'),
          segment(7, 72_000, null, 'Same unknown voice.')
        ]
      })
    )

    expect(markdown).toContain(
      [
        '## Final Transcript',
        '',
        `${at('0:00', 0)} Ana: First. Second. Still the first minute.`,
        '',
        `${at('1:00', 60)} Ana: A new paragraph.`,
        '',
        `${at('1:04', 64)} Bruno: My turn.`,
        '',
        `${at('1:10', 70)} Unknown voice. Same unknown voice.`,
        ''
      ].join('\n')
    )
    expect(markdown).toContain('source: imported\n')
    expect(markdown).not.toContain('"Me" is the User')
  })

  test('puts the Summary first, citing evidence with the timestamps the transcript shows', () => {
    const { markdown } = renderMeetingMarkdown(
      aMeeting({
        userNotes: '  Ask Ana about the budget.\nCheck the deadline.  ',
        finalTranscript: [
          segment(1, 0, 'Ana', 'We ship on Friday.'),
          segment(2, 4_000, 'Ana', 'I will write the notes.'),
          segment(3, 9_000, 'Me', 'Is support ready?')
        ],
        summary: aSummary({
          decisions: [{ text: 'Ship on Friday', evidenceSegmentIds: [1] }],
          actionItems: [
            {
              text: 'Write the notes',
              owner: 'Ana',
              dueDate: 'Thursday',
              evidenceSegmentIds: [2],
              done: true
            },
            {
              text: 'Tell support',
              owner: null,
              dueDate: null,
              evidenceSegmentIds: [3, 1, 3],
              done: false
            }
          ],
          openQuestions: [{ text: 'Is support\nready?', evidenceSegmentIds: [3] }]
        })
      })
    )

    expect(markdown).toContain(
      [
        '# Weekly sync',
        '',
        '_"Me" is the User, who recorded the Meeting._',
        '',
        '## Summary',
        '',
        '### Decisions',
        '',
        `- Ship on Friday ${at('0:00', 0)}`,
        '',
        '### Action Items',
        '',
        `- [x] Write the notes (owner: Ana; due: Thursday) ${at('0:04', 4)}`,
        `- [ ] Tell support ${at('0:00', 0)} ${at('0:09', 9)}`,
        '',
        '### Open Questions',
        '',
        `- Is support ready? ${at('0:09', 9)}`,
        '',
        '## User Notes',
        '',
        '_Typed by the User; not said in the Meeting._',
        '',
        'Ask Ana about the budget.\nCheck the deadline.',
        '',
        '## Final Transcript',
        '',
        // The turn starts at 0:00; the evidence Segment inside it gets its own timestamp, plain.
        `${at('0:00', 0)} Ana: We ship on Friday. [0:04] I will write the notes.`,
        '',
        `${at('0:09', 9)} Me: Is support ready?`,
        ''
      ].join('\n')
    )
  })

  test('says so when the Summary has nothing in a section', () => {
    const { markdown } = renderMeetingMarkdown(
      aMeeting({ finalTranscript: [segment(1, 0, 'Me', 'Hi.')], summary: aSummary() })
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
        ''
      ].join('\n')
    )
  })

  test('writes nothing for blank User Notes, an unknown duration or an empty transcript', () => {
    const { markdown } = renderMeetingMarkdown(
      aMeeting({
        userNotes: '   ',
        durationMs: null,
        mainLanguage: null,
        stage: 'transcribing'
      })
    )

    expect(markdown).toBe(
      [
        '---',
        'title: "Weekly sync"',
        'date: 2026-01-05T09:07',
        'source: live',
        'id: "m1"',
        'link: "meetingcopilot://meeting/m1"',
        '---',
        '',
        '# Weekly sync',
        ''
      ].join('\n')
    )
  })

  test('keeps plain timestamps and no link for an ID a link could not carry', () => {
    const { markdown } = renderMeetingMarkdown(
      aMeeting({ id: 'not/a link', finalTranscript: [segment(1, 1_000, 'Ana', 'Olá.')] })
    )

    expect(markdown).toContain('id: "not/a link"\n---')
    expect(markdown).not.toContain('meetingcopilot://')
    expect(markdown).toContain('[0:01] Ana: Olá.')
  })

  test('names the Folder the Meeting is in', () => {
    const { markdown } = renderMeetingMarkdown(aMeeting({ folder: { id: 'f1', name: 'Product' } }))

    expect(markdown).toContain('duration: "1:02:03"\nfolder: "Product"\nsource: live\n')
  })

  test('quotes front matter values so any title stays valid YAML', () => {
    const { markdown } = renderMeetingMarkdown(aMeeting({ title: 'Q1: "plan" \\ review\n' }))

    expect(markdown).toContain('title: "Q1: \\"plan\\" \\\\ review"\n')
    expect(markdown).toContain('# Q1: "plan" \\ review\n')
  })

  test('keeps a multi-line title on one line', () => {
    const { markdown, fileName } = renderMeetingMarkdown(aMeeting({ title: 'Weekly\n  sync ' }))

    expect(markdown).toContain('\n# Weekly sync\n')
    expect(fileName).toBe('2026-01-05 0907 Weekly sync.md')
  })

  test('cites a Summary item without timestamps when its evidence is not in the transcript', () => {
    const { markdown } = renderMeetingMarkdown(
      aMeeting({
        finalTranscript: [segment(1, 0, 'Me', 'Hi.')],
        summary: aSummary({
          decisions: [{ text: 'Ship it', evidenceSegmentIds: [99] }],
          actionItems: [
            {
              text: 'Write the notes',
              owner: null,
              dueDate: 'Friday',
              evidenceSegmentIds: [1],
              done: false
            }
          ]
        })
      })
    )

    expect(markdown).toContain('- Ship it\n')
    expect(markdown).toContain(`- [ ] Write the notes (due: Friday) ${at('0:00', 0)}\n`)
  })
})

describe('the file name of an export', () => {
  test.each([
    [
      'a title with slashes and colons',
      'Q1: plan / review',
      '2026-01-05 0907 Q1- plan - review.md'
    ],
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

    expect(text).toBe('[0:01] Speaker 1: Olá.\n')
  })

  test('has plain timestamps, unless asked for links (for the MCP server)', () => {
    const meeting = aMeeting({
      finalTranscript: [segment(1, 1_000, 'Ana', 'Olá.')],
      summary: aSummary({ decisions: [{ text: 'Ship', evidenceSegmentIds: [1] }] })
    })

    expect(renderCopyableText(meeting, 'summary')).toContain('- Ship [0:01]\n')
    expect(renderCopyableText(meeting, 'summary', { links: true })).toContain(
      `- Ship ${at('0:01', 1)}\n`
    )
    expect(renderCopyableText(meeting, 'transcript', { links: true })).toBe(
      `${at('0:01', 1)} Ana: Olá.\n`
    )
  })
})
