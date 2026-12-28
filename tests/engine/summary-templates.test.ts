import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, test } from 'vitest'
import type { Segment, SummaryTemplateId } from '../../src/engine'
import { startTestEngine, type FakeTranscript, type TestEngine } from '../support/engine'
import {
  chatCompletion,
  type ChatRequestBody,
  type SummaryContent
} from '../support/fake-llm-server'
import { importReady } from '../support/fake-whisper'

const planningTranscript: FakeTranscript = {
  language: 'portuguese',
  segments: [
    { start: 0, end: 4, text: 'Bom dia, vamos falar do lançamento.' },
    { start: 4, end: 9, text: 'Decidimos lançar a versão nova na sexta.' },
    { start: 9, end: 14, text: 'A Ana prepara o release notes até quinta.' }
  ]
}

const engines: TestEngine[] = []
const dataDirs: string[] = []
afterEach(async () => {
  // Every request, whatever the template: the same JSON Schema and the same privacy routing.
  for (const engine of engines) {
    for (const request of engine.llm.requests) {
      expect(request.body.response_format?.json_schema?.name).toBe('meeting_summary')
      expect(request.body.provider).toEqual({
        data_collection: 'deny',
        zdr: true,
        require_parameters: true
      })
    }
  }
  for (const engine of engines.reverse()) await engine.dispose()
  engines.length = 0
  for (const dir of dataDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function startEngine(dataDir?: string): Promise<TestEngine> {
  const engine = await startTestEngine({
    fakeTranscript: planningTranscript,
    summary: { environmentApiKey: 'sk-or-123' },
    ...(dataDir ? { dataDir } : {})
  })
  engines.push(engine)
  return engine
}

const systemPromptOf = (body: ChatRequestBody): string =>
  body.messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n')

const lastSystemPrompt = (t: TestEngine): string => systemPromptOf(t.llm.requests.at(-1)!.body)

/** Asks for the Summary again and waits for the provider's answer to be stored. */
async function regenerate(t: TestEngine, meetingId: string): Promise<void> {
  const before = t.llm.requests.length
  await t.engine.regenerateSummary(meetingId)
  await expect.poll(() => t.llm.requests.length, { timeout: 30_000 }).toBe(before + 1)
  await t.waitForStage(meetingId, 'ready')
  await expect.poll(() => t.engine.getMeeting(meetingId)?.stage).toBe('ready')
}

/** Has the fake provider answer with a Summary built from the Meeting's Final Transcript. */
function summarizeAs(t: TestEngine, build: (segments: Segment[]) => SummaryContent): void {
  t.llm.answerWith(() => {
    const [meeting] = t.engine.listMeetings()
    const segments = t.engine.getMeeting(meeting.id)!.finalTranscript
    return { body: chatCompletion(build(segments)) }
  })
}

describe('Summary templates', () => {
  test('are listed in Settings: built-in ones, then Custom', async () => {
    const t = await startEngine()

    const { summaryTemplates, defaultSummaryTemplate, customSummaryInstructions } =
      t.engine.getSettings()

    expect(summaryTemplates.map((template) => template.name)).toEqual([
      'Default',
      '1:1',
      'Stand-up',
      'Client call',
      'Interview',
      'Custom'
    ])
    expect(summaryTemplates.every((template) => template.description.length > 0)).toBe(true)
    expect(defaultSummaryTemplate).toBe('default')
    expect(customSummaryInstructions).toBe('')
  })

  test('the Default template keeps the prompt as it was, and a new Meeting takes it', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)

    const prompt = lastSystemPrompt(t)
    expect(prompt).not.toContain('Meeting type:')
    expect(prompt).not.toContain('<<<')
    expect(t.engine.getMeeting(meeting.id)).toMatchObject({
      summaryTemplate: 'default',
      summary: { template: 'default' }
    })
  })

  test.each<[SummaryTemplateId, string, RegExp]>([
    ['one-on-one', '1:1', /commitments/],
    ['stand-up', 'Stand-up', /blocks them/],
    ['client-call', 'Client call', /client/],
    ['interview', 'Interview', /never rate or judge/]
  ])(
    'regenerating with the %s template adds its instructions under the same rules',
    async (id, name, hint) => {
      const t = await startEngine()
      const meeting = await importReady(t)

      t.engine.setSummaryTemplate(meeting.id, id)
      expect(t.engine.getMeeting(meeting.id)).toMatchObject({
        summaryTemplate: id,
        // Until it is regenerated, the Summary is the one made with the Default template.
        summary: { template: 'default' }
      })
      await regenerate(t, meeting.id)

      const prompt = lastSystemPrompt(t)
      expect(prompt).toContain(`Meeting type: ${name}.`)
      expect(prompt).toMatch(hint)
      expect(prompt).toContain('every rule above still holds')
      // The base rules come first and stay.
      expect(prompt.indexOf('Extract only what the transcript supports')).toBeLessThan(
        prompt.indexOf('Meeting type:')
      )
      expect(t.engine.getMeeting(meeting.id)?.summary?.template).toBe(id)
    }
  )

  test('a Summary made with another template keeps the evidence it cites', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.setSummaryTemplate(meeting.id, 'stand-up')
    summarizeAs(t, (s) => ({
      title: 'Daily',
      mainLanguage: 'portuguese',
      decisions: [{ text: 'Lançar na sexta', evidenceSegmentIds: [s[1].id] }],
      actionItems: [
        { text: 'Release notes', owner: 'Ana', dueDate: null, evidenceSegmentIds: [s[2].id] }
      ],
      openQuestions: []
    }))

    await regenerate(t, meeting.id)

    const { summary, finalTranscript: s } = t.engine.getMeeting(meeting.id)!
    expect(summary).toMatchObject({
      template: 'stand-up',
      decisions: [{ text: 'Lançar na sexta', evidenceSegmentIds: [s[1].id] }],
      actionItems: [{ text: 'Release notes', owner: 'Ana', evidenceSegmentIds: [s[2].id] }]
    })
  })

  test('a Summary made with another template that cites Segments not in the Meeting is refused', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    const before = t.engine.getMeeting(meeting.id)!.summary
    t.engine.setSummaryTemplate(meeting.id, 'interview')
    summarizeAs(t, () => ({
      title: 'Entrevista',
      mainLanguage: 'portuguese',
      decisions: [{ text: 'Inventado', evidenceSegmentIds: [999_999] }],
      actionItems: [],
      openQuestions: []
    }))

    await regenerate(t, meeting.id)

    const after = t.engine.getMeeting(meeting.id)!
    expect(after.summaryFailureReason).toBe(
      'The Summary cites Segments that are not in this Meeting: 999999'
    )
    // The Summary it had stays, as after any failed regeneration.
    expect(after.summary).toEqual(before)
    // Its template stays picked for the next try.
    expect(after.summaryTemplate).toBe('interview')
  })

  test('the default template in Settings applies to Meetings not summarized yet', async () => {
    const t = await startEngine()
    t.engine.updateSettings({ defaultSummaryTemplate: 'client-call' })

    const meeting = await importReady(t)

    expect(lastSystemPrompt(t)).toContain('Meeting type: Client call.')
    expect(t.engine.getMeeting(meeting.id)).toMatchObject({
      summaryTemplate: 'client-call',
      summary: { template: 'client-call' }
    })
  })

  test('a summarized Meeting keeps its template when the default in Settings changes', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.updateSettings({ defaultSummaryTemplate: 'interview' })

    await regenerate(t, meeting.id)

    expect(lastSystemPrompt(t)).not.toContain('Meeting type:')
    expect(t.engine.getMeeting(meeting.id)?.summaryTemplate).toBe('default')
  })

  test('Custom sends the User’s instructions apart, framed as a request under the rules', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.updateSettings({ customSummaryInstructions: '  Foque em riscos de prazo.  ' })
    expect(t.engine.getSettings().customSummaryInstructions).toBe('Foque em riscos de prazo.')

    t.engine.setSummaryTemplate(meeting.id, 'custom')
    await regenerate(t, meeting.id)

    const prompt = lastSystemPrompt(t)
    expect(prompt).toContain('<<<\nFoque em riscos de prazo.\n>>>')
    expect(prompt).toMatch(/do not change the fields to return, the evidence rules/)
    expect(prompt).toMatch(/not evidence/)
    // Only in the instructions: never in a message that could pass for the transcript.
    const user = t.llm.requests.at(-1)!.body.messages.filter((m) => m.role === 'user')
    expect(user.map((m) => m.content).join('\n')).not.toContain('Foque em riscos')
    expect(t.engine.getMeeting(meeting.id)?.summary?.template).toBe('custom')
  })

  test('Custom cannot be picked while the custom instructions are blank', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)

    expect(() => t.engine.setSummaryTemplate(meeting.id, 'custom')).toThrow(
      'Write your custom instructions in Settings › Summary first'
    )
    expect(t.engine.getMeeting(meeting.id)?.summaryTemplate).toBe('default')
  })

  test('Custom whose instructions were cleared since adds nothing to the prompt', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)
    t.engine.updateSettings({ customSummaryInstructions: 'Só riscos.' })
    t.engine.setSummaryTemplate(meeting.id, 'custom')
    t.engine.updateSettings({ customSummaryInstructions: '' })

    await regenerate(t, meeting.id)

    expect(lastSystemPrompt(t)).not.toContain('<<<')
    expect(t.engine.getMeeting(meeting.id)?.summary?.template).toBe('custom')
  })

  test('refuses an unknown template, an unknown Meeting and a closed engine', async () => {
    const t = await startEngine()
    const meeting = await importReady(t)

    expect(() => t.engine.setSummaryTemplate(meeting.id, 'retro' as SummaryTemplateId)).toThrow(
      '"retro" is not a Summary template'
    )
    expect(() => t.engine.setSummaryTemplate('no-such-meeting', 'stand-up')).toThrow(
      'Meeting not found: no-such-meeting'
    )
    await t.engine.close()
    expect(() => t.engine.setSummaryTemplate(meeting.id, 'stand-up')).toThrow(/closed/)
  })

  test('the template Settings are checked like the others', async () => {
    const t = await startEngine()

    expect(() =>
      t.engine.updateSettings({ defaultSummaryTemplate: 'retro' as SummaryTemplateId })
    ).toThrow('"retro" is not a Summary template')
    expect(() =>
      t.engine.updateSettings({ customSummaryInstructions: 42 as unknown as string })
    ).toThrow('The custom instructions must be text')
    expect(() => t.engine.updateSettings({ customSummaryInstructions: 'x'.repeat(2_001) })).toThrow(
      'The custom instructions can be at most 2,000 characters long'
    )
    expect(t.engine.updateSettings({ customSummaryInstructions: 'x'.repeat(2_000) })).toMatchObject(
      { customSummaryInstructions: 'x'.repeat(2_000) }
    )
  })

  test('the picked template and the Settings are kept across a restart', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    dataDirs.push(dataDir)
    const first = await startEngine(dataDir)
    const meeting = await importReady(first)
    first.engine.updateSettings({
      defaultSummaryTemplate: 'stand-up',
      customSummaryInstructions: 'Riscos.'
    })
    first.engine.setSummaryTemplate(meeting.id, 'one-on-one')
    await first.engine.close()

    const next = await startEngine(dataDir)

    expect(next.engine.getMeeting(meeting.id)?.summaryTemplate).toBe('one-on-one')
    expect(next.engine.getSettings()).toMatchObject({
      defaultSummaryTemplate: 'stand-up',
      customSummaryInstructions: 'Riscos.'
    })
  })

  test('Summaries made before templates read as made with the Default template', async () => {
    // A deliberate exception to "only the public interface": an upgrade can only be tested from
    // a database an older version left behind, so this takes the template columns (migration 13)
    // and what later migrations added out of a new database, sets the schema version back to 12
    // and adds a Meeting with a Summary by hand.
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    dataDirs.push(dataDir)
    const first = await startEngine(dataDir)
    await first.engine.close()
    const db = new DatabaseSync(join(dataDir, 'meeting-copilot.sqlite'))
    db.exec(`
      DROP TABLE action_items_done;
      DROP TABLE participants;
      DROP TABLE dismissed_name_suggestions;
      ALTER TABLE meetings DROP COLUMN summary_template;
      ALTER TABLE summaries DROP COLUMN template;
      INSERT INTO meetings (id, source, stage, title, created_at) VALUES
        ('old', 'imported', 'ready', 'Kickoff', '2026-01-01T10:00:00.000Z'),
        ('unsummarized', 'imported', 'ready', 'Sem resumo', '2026-01-02T10:00:00.000Z');
      INSERT INTO summaries (meeting_id, provider, model, created_at, items) VALUES
        ('old', 'openrouter', 'x/y', '2026-01-01T11:00:00.000Z',
         '{"decisions":[],"actionItems":[],"openQuestions":[]}');
      PRAGMA user_version = 12;
    `)
    db.close()

    const next = await startEngine(dataDir)

    expect(next.engine.getMeeting('old')).toMatchObject({
      summaryTemplate: 'default',
      summary: { template: 'default' }
    })
    expect(next.engine.getMeeting('unsummarized')?.summaryTemplate).toBeNull()
  })

  test('a template no longer known reads as none, and its Summary as the Default one', async () => {
    // Same exception: only a hand-edited database (or a newer version) can store one.
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    dataDirs.push(dataDir)
    const first = await startEngine(dataDir)
    const meeting = await importReady(first)
    await first.engine.close()
    const db = new DatabaseSync(join(dataDir, 'meeting-copilot.sqlite'))
    db.prepare(`UPDATE meetings SET summary_template = 'retro' WHERE id = ?`).run(meeting.id)
    db.prepare(`UPDATE summaries SET template = 'retro' WHERE meeting_id = ?`).run(meeting.id)
    db.close()

    const next = await startEngine(dataDir)

    expect(next.engine.getMeeting(meeting.id)).toMatchObject({
      summaryTemplate: null,
      summary: { template: 'default' }
    })
  })
})
