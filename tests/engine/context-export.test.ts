import { describe, expect, test } from 'vitest'
import {
  estimateTokens,
  renderContext,
  renderMeetingMarkdown,
  type MeetingDetail,
  type Segment,
  type Summary
} from '../../src/engine'

// "Copy as context": several Meetings as one Markdown document within a token budget. Pure
// functions of the Meetings, so these cases build Meetings by hand.

const segment = (id: number, startMs: number, speaker: string | null, text: string): Segment => ({
  id,
  channel: speaker === 'Me' ? 'microphone' : 'system',
  speaker,
  startMs,
  endMs: startMs + 3_000,
  text
})

const aSummary = (text: string, evidence: number): Summary => ({
  decisions: [{ text, evidenceSegmentIds: [evidence] }],
  actionItems: [],
  openQuestions: [],
  provider: 'openrouter',
  model: 'x/y',
  createdAt: '2026-01-05T10:00:00.000Z',
  template: 'default',
  stale: false
})

const aMeeting = (overrides: Partial<MeetingDetail> = {}): MeetingDetail => ({
  id: 'm1',
  source: 'live',
  stage: 'ready',
  failureReason: null,
  title: 'Weekly sync',
  createdAt: new Date(2026, 0, 5, 9, 7).toISOString(),
  durationMs: 60_000,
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

/** A Meeting whose Final Transcript has `turns` turns of about 100 tokens each. */
const longMeeting = (id: string, day: number, turns: number): MeetingDetail =>
  aMeeting({
    id,
    title: `Sync ${id}`,
    createdAt: new Date(2026, 0, day, 10, 0).toISOString(),
    userNotes: `Notes of ${id}.`,
    summary: aSummary(`Decision of ${id}`, 1),
    finalTranscript: Array.from({ length: turns }, (_, i) =>
      segment(i + 1, i * 61_000, i % 2 === 0 ? 'Me' : 'Ana', `${id} says ${'word '.repeat(80)}`)
    )
  })

const BIG = 1_000_000

describe('the context of one Meeting', () => {
  test('is the exported Markdown when it fits', () => {
    const meeting = longMeeting('a', 5, 3)

    const context = renderContext([meeting], { tokenBudget: BIG })

    expect(context.markdown).toBe(renderMeetingMarkdown(meeting).markdown)
    expect(context.tokenEstimate).toBe(estimateTokens(context.markdown))
    expect(context.trimmedMeetings).toBe(0)
  })

  test('cuts the Final Transcript where the budget ends, and says where', () => {
    const meeting = longMeeting('a', 5, 10)
    const full = estimateTokens(renderMeetingMarkdown(meeting).markdown)

    const context = renderContext([meeting], { tokenBudget: full - 150 })

    expect(context.tokenEstimate).toBeLessThanOrEqual(full - 150)
    expect(context.trimmedMeetings).toBe(1)
    expect(context.markdown).toContain('## Summary')
    expect(context.markdown).toContain('Notes of a.')
    expect(context.markdown).toContain('[7:07](meetingcopilot://meeting/a?t=427) Ana: a says')
    expect(context.markdown).not.toContain('[8:08]')
    expect(context.markdown).toMatch(
      /\[7:07\]\(meetingcopilot:\/\/meeting\/a\?t=427\) Ana: a says[^\n]*\n\n_Final Transcript cut here, after \[7:07\], to fit the token budget\._\n$/
    )
  })
})

describe('the context of several Meetings', () => {
  test('lists them oldest first under a short preface, each with its details', () => {
    const newer = aMeeting({
      id: 'b',
      title: 'Retro',
      createdAt: new Date(2026, 0, 12, 14, 0).toISOString(),
      finalTranscript: [segment(1, 0, 'Ana', 'It went well.')]
    })
    const older = aMeeting({
      id: 'a',
      createdAt: new Date(2026, 0, 5, 9, 7).toISOString(),
      finalTranscript: [segment(1, 0, 'Me', 'Hi.')]
    })

    const { markdown, trimmedMeetings } = renderContext([newer, older], { tokenBudget: BIG })

    expect(trimmedMeetings).toBe(0)
    expect(markdown).toBe(
      [
        '---',
        'meetings: 2',
        'from: 2026-01-05',
        'to: 2026-01-12',
        '---',
        '',
        '# Meeting context',
        '',
        '2 Meetings, oldest first. [m:ss] are times in each Meeting; a Summary\'s point into the Final Transcript below it. Linked times (meetingcopilot://) open that moment in Meeting Copilot on this Mac. "Me" is the User, who recorded the Meetings.',
        '',
        '# Weekly sync',
        '',
        '```yaml',
        'title: "Weekly sync"',
        'date: 2026-01-05T09:07',
        'duration: "1:00"',
        'speakers: ["Me"]',
        'source: live',
        'language: english',
        'id: "a"',
        'link: "meetingcopilot://meeting/a"',
        '```',
        '',
        '## Final Transcript',
        '',
        '[0:00](meetingcopilot://meeting/a?t=0) Me: Hi.',
        '',
        '# Retro',
        '',
        '```yaml',
        'title: "Retro"',
        'date: 2026-01-12T14:00',
        'duration: "1:00"',
        'speakers: ["Ana"]',
        'source: live',
        'language: english',
        'id: "b"',
        'link: "meetingcopilot://meeting/b"',
        '```',
        '',
        '## Final Transcript',
        '',
        '[0:00](meetingcopilot://meeting/b?t=0) Ana: It went well.',
        ''
      ].join('\n')
    )
  })

  test('drops Final Transcripts first, oldest Meetings first, before User Notes and Summaries', () => {
    const meetings = [longMeeting('c', 7, 10), longMeeting('a', 5, 10), longMeeting('b', 6, 10)]
    const full = renderContext(meetings, { tokenBudget: BIG }).tokenEstimate

    // About one and a half transcripts too many.
    const context = renderContext(meetings, { tokenBudget: full - 1_500 })

    expect(context.tokenEstimate).toBeLessThanOrEqual(full - 1_500)
    expect(context.trimmedMeetings).toBe(2)
    const [, a, b, c] = context.markdown.split(/^# Sync /m)
    expect(a).toContain('## Final Transcript\n\n_Left out to fit the token budget._\n')
    expect(b).toContain('_Final Transcript cut here, after [')
    expect(c).toContain('[9:09](meetingcopilot://meeting/c?t=549) Ana: c says')
    for (const part of [a, b, c]) {
      expect(part).toContain('## Summary')
      expect(part).toContain('## User Notes')
    }
    expect(context.markdown).toContain(
      'Some Meetings were shortened to fit about ' +
        `${(full - 1_500).toLocaleString('en-US')} tokens; each says where.`
    )
  })

  test('then drops User Notes, then Summaries, still oldest first, whatever the budget', () => {
    const meetings = [longMeeting('a', 5, 4), longMeeting('b', 6, 4), longMeeting('c', 7, 4)]
    const full = renderContext(meetings, { tokenBudget: BIG }).tokenEstimate
    const left = 'Left out to fit the token budget.'

    for (let budget = full; budget >= 0; budget -= 25) {
      const context = renderContext(meetings, { tokenBudget: budget })
      const parts = context.markdown.split(/^# Sync /m).slice(1)
      const state = parts.map((part) => ({
        transcriptOut: part.includes(`## Final Transcript\n\n_${left}_`),
        transcriptWhole: !part.includes('Final Transcript cut here') && part.includes('says'),
        notesOut: part.includes(`## User Notes\n\n_${left}_`),
        summaryOut: part.includes(`## Summary\n\n_${left}_`)
      }))
      const all = (key: keyof (typeof state)[number]): boolean => state.every((s) => s[key])
      const at = `budget ${budget}`
      state.forEach((s, i) => {
        const older = state.slice(0, i)
        if (!s.transcriptWhole)
          expect(
            older.every((o) => o.transcriptOut),
            at
          ).toBe(true)
        if (s.notesOut)
          expect(all('transcriptOut') && older.every((o) => o.notesOut), at).toBe(true)
        if (s.summaryOut) expect(all('notesOut') && older.every((o) => o.summaryOut), at).toBe(true)
      })
      if (!all('summaryOut')) expect(context.tokenEstimate, at).toBeLessThanOrEqual(budget)
    }
  })

  test('keeps the details of every Meeting, even over the budget', () => {
    const meetings = [longMeeting('a', 5, 4), longMeeting('b', 6, 4)]

    const tiny = renderContext(meetings, { tokenBudget: 10 })

    expect(tiny.markdown).not.toContain('Notes of b.')
    expect(tiny.markdown).not.toContain('Decision of b')
    expect(tiny.markdown).toContain('## Summary\n\n_Left out to fit the token budget._\n')
    expect(tiny.markdown).toContain('id: "a"')
    expect(tiny.markdown).toContain('id: "b"')
    expect(tiny.trimmedMeetings).toBe(2)
    expect(tiny.tokenEstimate).toBeGreaterThan(10)
  })

  test('refuses an empty selection', () => {
    expect(() => renderContext([], { tokenBudget: BIG })).toThrow(
      'Pick at least one Meeting to copy'
    )
  })
})

describe('the token estimate', () => {
  test.each([
    ['nothing', '', 0],
    ['ASCII, a third of a token a character', 'abc'.repeat(25), 25],
    ['accented letters, a token each', 'ação', 3],
    ['an emoji, one token', '🎉', 1],
    ['Chinese, a token a character', '会议纪要', 4]
  ])('counts %s', (_case, text, tokens) => {
    expect(estimateTokens(text)).toBe(tokens)
  })
})
