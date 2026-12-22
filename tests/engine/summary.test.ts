import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { DEFAULT_SUMMARY_MODEL, type MeetingDetail, type Segment } from '../../src/engine'
import { chatCompletion, emptySummary, type SummaryContent } from '../support/fake-llm-server'
import {
  fixturePath,
  startTestEngine,
  type FakeTranscript,
  type TestEngine
} from '../support/engine'

// The fake whisper-server "transcribes" any audio to this, so these tests need no Whisper model.
const planningTranscript: FakeTranscript = {
  language: 'portuguese',
  segments: [
    { start: 0, end: 4, text: 'Bom dia, vamos falar do lançamento.' },
    { start: 4, end: 9, text: 'Decidimos lançar a versão nova na sexta.' },
    { start: 9, end: 14, text: 'A Ana prepara o release notes até quinta.' },
    { start: 14, end: 18, text: 'Ainda não sabemos se o suporte estará pronto.' }
  ]
}

let t: TestEngine | undefined
afterEach(async () => {
  // Every request the engine sent in the test, not only the ones it looked at.
  for (const request of t?.llm.requests ?? []) {
    expect(request.body.response_format?.type).toBe('json_schema')
    expect(request.body.provider).toEqual({
      data_collection: 'deny',
      zdr: true,
      require_parameters: true
    })
  }
  for (const request of t?.ollama.requests ?? []) {
    expect(request.body.response_format?.type).toBe('json_schema')
    expect(request.body.provider).toBeUndefined()
    expect(request.headers.authorization).toBeUndefined()
  }
  await t?.dispose()
  t = undefined
})

/** A localhost port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

const stagesOf = (engine: TestEngine, meetingId: string): string[] =>
  engine.events.flatMap((e) =>
    e.type === 'meeting-stage-changed' && e.meetingId === meetingId ? [e.stage] : []
  )

/** Imports the fixture and waits for the Meeting to be ready. */
async function importUntilReady(engine: TestEngine): Promise<MeetingDetail> {
  const meeting = await engine.engine.importFile(fixturePath('planning-pt-br.m4a'))
  await engine.waitForStage(meeting.id, 'ready')
  return engine.engine.getMeeting(meeting.id)!
}

/** Asks for the Summary again and waits until the Meeting is ready once more. */
async function summarizeAgain(engine: TestEngine, meetingId: string): Promise<MeetingDetail> {
  const readyCount = (): number =>
    stagesOf(engine, meetingId).filter((stage) => stage === 'ready').length
  const before = readyCount()
  await engine.engine.regenerateSummary(meetingId)
  await expect.poll(readyCount, { timeout: 30_000 }).toBe(before + 1)
  return engine.engine.getMeeting(meetingId)!
}

/** Has the fake provider answer with a Summary built from the Meeting's Final Transcript. */
function summarizeAs(engine: TestEngine, build: (segments: Segment[]) => SummaryContent): void {
  engine.llm.answerWith(() => {
    const [meeting] = engine.engine.listMeetings()
    const segments = engine.engine.getMeeting(meeting.id)!.finalTranscript
    return { body: chatCompletion(build(segments), { model: 'fake/model-1-20261201' }) }
  })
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
    }
  ],
  openQuestions: [{ text: 'O suporte estará pronto?', evidenceSegmentIds: [s[3].id] }]
})

describe('summarizing a Meeting', () => {
  test('moves to summarizing after the Final Transcript and stores the Summary linked to its evidence', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    summarizeAs(t, planningSummary)

    const meeting = await importUntilReady(t)

    expect(stagesOf(t, meeting.id)).toEqual(['transcribing', 'summarizing', 'ready'])
    const s = meeting.finalTranscript
    expect(meeting.title).toBe('Lançamento da versão nova')
    expect(meeting.mainLanguage).toBe('portuguese')
    expect(meeting.summaryFailureReason).toBeNull()
    expect(meeting.summary).toMatchObject({
      decisions: [{ text: 'Lançar a versão nova na sexta', evidenceSegmentIds: [s[1].id] }],
      actionItems: [
        {
          text: 'Preparar o release notes',
          owner: 'Ana',
          dueDate: 'quinta',
          evidenceSegmentIds: [s[2].id]
        }
      ],
      openQuestions: [{ text: 'O suporte estará pronto?', evidenceSegmentIds: [s[3].id] }],
      provider: 'openrouter',
      model: 'fake/model-1-20261201'
    })
    const createdAt = Date.parse(meeting.summary!.createdAt)
    expect(Date.now() - createdAt).toBeLessThan(60_000)
  })
})

describe('what the engine sends to the summary provider', () => {
  test('asks OpenRouter for a JSON Schema Summary, only from zero-data-retention endpoints', async () => {
    t = await startTestEngine({
      fakeTranscript: planningTranscript,
      summary: { environmentApiKey: 'sk-or-123' }
    })
    t.engine.updateSettings({ openRouterModel: 'qwen/qwen3-32b' })

    const meeting = await importUntilReady(t)

    expect(t.llm.requests).toHaveLength(1)
    const [request] = t.llm.requests
    expect(request.method).toBe('POST')
    expect(request.path).toBe('/api/v1/chat/completions')
    expect(request.headers.authorization).toBe('Bearer sk-or-123')
    expect(request.body.model).toBe('qwen/qwen3-32b')
    expect(request.body.provider).toEqual({
      data_collection: 'deny',
      zdr: true,
      require_parameters: true
    })
    expect(request.body.response_format?.type).toBe('json_schema')
    expect(request.body.response_format?.json_schema?.strict).toBe(true)
    const schema = request.body.response_format?.json_schema?.schema as {
      required: string[]
      properties: Record<string, { items?: { required: string[] } }>
    }
    expect(schema.required).toEqual(
      expect.arrayContaining(['title', 'mainLanguage', 'decisions', 'actionItems', 'openQuestions'])
    )
    expect(schema.properties.decisions.items?.required).toContain('evidenceSegmentIds')
    expect(schema.properties.actionItems.items?.required).toEqual(
      expect.arrayContaining(['owner', 'dueDate', 'evidenceSegmentIds'])
    )

    // The prompt carries every Segment with its ID and timestamp, so the model can cite them.
    const prompt = request.body.messages.map((m) => m.content).join('\n')
    for (const segment of meeting.finalTranscript) {
      expect(prompt).toContain(`#${segment.id} [`)
      expect(prompt).toContain(segment.text)
    }
    expect(prompt).toContain('[00:00:09]')
  })

  test('talks to Ollama, when Settings say so, without OpenRouter-only fields or the API key', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.useOllama('llama3.3:70b')
    t.ollama.answerWith(() => ({ body: chatCompletion(emptySummary(), { model: 'llama3.3:70b' }) }))

    const meeting = await importUntilReady(t)

    expect(t.llm.requests).toHaveLength(0)
    const [request] = t.ollama.requests
    expect(request.path).toBe('/api/v1/chat/completions')
    expect(request.body.provider).toBeUndefined()
    expect(request.headers.authorization).toBeUndefined()
    expect(request.body.model).toBe('llama3.3:70b')
    expect(request.body.response_format?.type).toBe('json_schema')
    expect(meeting.summary).toMatchObject({ provider: 'ollama', model: 'llama3.3:70b' })
  })

  test('a provider switched in Settings applies to the next Summary, with no restart', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    const meeting = await importUntilReady(t)
    expect(meeting.summary?.provider).toBe('openrouter')

    t.useOllama()
    const viaOllama = await summarizeAgain(t, meeting.id)
    t.engine.updateSettings({ summaryProvider: 'openrouter', openRouterModel: 'z-ai/glm-5' })
    const backOnOpenRouter = await summarizeAgain(t, meeting.id)

    expect(viaOllama.summary).toMatchObject({ provider: 'ollama', model: 'fake/model-1' })
    expect(t.ollama.requests.map((r) => r.body.model)).toEqual(['qwen3:8b'])
    expect(t.llm.requests.map((r) => r.body.model)).toEqual([DEFAULT_SUMMARY_MODEL, 'z-ai/glm-5'])
    expect(backOnOpenRouter.summary?.provider).toBe('openrouter')
  })

  test('records the configured model when the provider does not name one', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.llm.answerWith(() => {
      const body = chatCompletion(emptySummary())
      delete body.model
      return { body }
    })

    const meeting = await importUntilReady(t)

    expect(meeting.summary?.model).toBe(DEFAULT_SUMMARY_MODEL)
  })
})

describe('the summary language', () => {
  const instructions = (engine: TestEngine): string =>
    engine.llm.requests
      .at(-1)!
      .body.messages.map((m) => m.content)
      .join('\n')

  test("by default the Summary is written in the Meeting's main language", async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })

    await importUntilReady(t)

    expect(instructions(t)).toContain(
      "Write the title and every item in the meeting's main language."
    )
  })

  test('a fixed language in Settings is asked for whatever the Meeting language', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.engine.updateSettings({ summaryLanguage: 'English' })
    t.llm.answerWith(() => ({
      body: chatCompletion({ ...emptySummary(), title: 'Release planning' })
    }))

    const meeting = await importUntilReady(t)

    expect(instructions(t)).toContain(
      'Write the title and every item in english, whatever language the meeting was held in.'
    )
    expect(instructions(t)).not.toContain("in the meeting's main language")
    // The main language is still the one spoken in the Meeting.
    expect(meeting).toMatchObject({ title: 'Release planning', mainLanguage: 'portuguese' })
  })

  test('going back to the Meeting language applies to the next Summary', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.engine.updateSettings({ summaryLanguage: 'english' })
    const meeting = await importUntilReady(t)

    t.engine.updateSettings({ summaryLanguage: null })
    await summarizeAgain(t, meeting.id)

    expect(instructions(t)).toContain("in the meeting's main language")
  })
})

describe('when the Summary cannot be generated', () => {
  /** Imports the fixture and returns the ready Meeting, checking it kept its Final Transcript. */
  async function importExpectingSummaryFailure(engine: TestEngine): Promise<MeetingDetail> {
    const meeting = await importUntilReady(engine)
    expect(stagesOf(engine, meeting.id)).toEqual(['transcribing', 'summarizing', 'ready'])
    expect(meeting.stage).toBe('ready')
    expect(meeting.finalTranscript).toHaveLength(planningTranscript.segments.length)
    expect(meeting.summary).toBeNull()
    expect(meeting.title).toBeNull()
    return meeting
  }

  test('the Meeting is ready with the HTTP error the provider reported', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.llm.answerWith(() => ({ status: 402, body: { error: { message: 'Insufficient credits' } } }))

    const meeting = await importExpectingSummaryFailure(t)

    expect(meeting.summaryFailureReason).toBe(
      'The summary provider answered HTTP 402: Insufficient credits'
    )
  })

  test('the reason shows the raw body of an HTTP error that is not JSON', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.llm.answerWith(() => ({ status: 502, body: 'Bad gateway' }))

    const meeting = await importExpectingSummaryFailure(t)

    expect(meeting.summaryFailureReason).toBe('The summary provider answered HTTP 502: Bad gateway')
  })

  test('the reason says when the answer carries no message', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.llm.answerWith(() => ({ body: { choices: [] } }))

    const meeting = await importExpectingSummaryFailure(t)

    expect(meeting.summaryFailureReason).toBe(
      'The summary provider returned no message: {"choices":[]}'
    )
  })

  test('the reason says when the model answers something that is not JSON', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.llm.answerWith(() => ({ body: chatCompletion('Here is your summary: decisions…') }))

    const meeting = await importExpectingSummaryFailure(t)

    expect(meeting.summaryFailureReason).toBe(
      'The summary provider returned invalid JSON: Here is your summary: decisions…'
    )
  })

  test.each([
    ['the answer is not an object', () => [], 'the answer must be an object'],
    [
      'the title is missing',
      () => ({ ...emptySummary(), title: undefined }),
      'title must be a non-empty string'
    ],
    [
      'a list is missing',
      () => ({ ...emptySummary(), actionItems: undefined }),
      'actionItems must be a list'
    ],
    [
      'an item is not an object',
      () => ({ ...emptySummary(), decisions: ['Ship on Friday'] }),
      'decisions[0] must be an object'
    ],
    [
      'a Decision has no evidence',
      () => ({ ...emptySummary(), decisions: [{ text: 'Ship', evidenceSegmentIds: [] }] }),
      'decisions[0].evidenceSegmentIds must be a non-empty list of Segment IDs'
    ],
    [
      'an evidence ID is not an integer',
      () => ({ ...emptySummary(), openQuestions: [{ text: 'Q?', evidenceSegmentIds: ['1'] }] }),
      'openQuestions[0].evidenceSegmentIds must be a non-empty list of Segment IDs'
    ],
    [
      'an owner is not text',
      () => ({
        ...emptySummary(),
        actionItems: [{ text: 'Do it', owner: 7, dueDate: null, evidenceSegmentIds: [1] }]
      }),
      'actionItems[0].owner must be a string or null'
    ]
  ])('the reason says what is wrong when %s', async (_case, content, problem) => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.llm.answerWith(() => ({ body: chatCompletion(JSON.stringify(content())) }))

    const meeting = await importExpectingSummaryFailure(t)

    expect(meeting.summaryFailureReason).toBe(
      `The Summary does not match the expected shape: ${problem}`
    )
  })

  test('the reason lists evidence Segment IDs that are not in the Meeting', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    summarizeAs(t, (s) => ({
      ...planningSummary(s),
      openQuestions: [{ text: 'Quem paga?', evidenceSegmentIds: [s[3].id, 9_001, 9_002] }]
    }))

    const meeting = await importExpectingSummaryFailure(t)

    expect(meeting.summaryFailureReason).toBe(
      'The Summary cites Segments that are not in this Meeting: 9001, 9002'
    )
  })

  test('the reason says the provider did not answer in time', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript, summary: { timeoutMs: 200 } })
    t.llm.answerWith(() => ({ body: chatCompletion(emptySummary()), delayMs: 2_000 }))

    const meeting = await importExpectingSummaryFailure(t)

    expect(meeting.summaryFailureReason).toBe('The summary provider did not answer within 0.2 s')
  })

  test('the reason says the provider could not be reached', async () => {
    t = await startTestEngine({
      fakeTranscript: planningTranscript,
      summary: { openRouterBaseUrl: `http://127.0.0.1:${await closedPort()}/v1` }
    })

    const meeting = await importExpectingSummaryFailure(t)

    expect(meeting.summaryFailureReason).toMatch(
      /^Could not reach the summary provider: .*ECONNREFUSED/
    )
  })

  test('transcript text is never sent to a remote server that is not OpenRouter', async () => {
    t = await startTestEngine({
      fakeTranscript: planningTranscript,
      summary: { openRouterBaseUrl: 'https://llm.example.com/v1' }
    })

    const meeting = await importExpectingSummaryFailure(t)

    expect(meeting.summaryFailureReason).toBe(
      'Summaries go only to OpenRouter or to a server on this Mac; llm.example.com is neither'
    )
  })

  test('OpenRouter is not called without an API key', async () => {
    t = await startTestEngine({
      fakeTranscript: planningTranscript,
      summary: { environmentApiKey: undefined }
    })

    const meeting = await importExpectingSummaryFailure(t)

    expect(t.llm.requests).toHaveLength(0)
    expect(meeting.summaryFailureReason).toBe(
      'No OpenRouter API key: add it in Settings and generate the Summary again'
    )
  })
})

describe('generating the Summary again', () => {
  test('a retry after a failure goes through summarizing and stores the Summary', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    t.llm.answerWith(() => ({ status: 503, body: 'Service unavailable' }))
    const failed = await importUntilReady(t)
    expect(failed.summaryFailureReason).not.toBeNull()
    summarizeAs(t, planningSummary)

    const retried = await summarizeAgain(t, failed.id)

    expect(stagesOf(t, failed.id).slice(-2)).toEqual(['summarizing', 'ready'])
    expect(retried.summaryFailureReason).toBeNull()
    expect(retried.summary?.decisions).toHaveLength(1)
    expect(retried.title).toBe('Lançamento da versão nova')
    expect(t.llm.requests).toHaveLength(2)
  })

  test('a new Summary replaces the previous one', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    summarizeAs(t, planningSummary)
    const meeting = await importUntilReady(t)
    summarizeAs(t, (s) => ({ ...planningSummary(s), decisions: [], title: 'Outro título' }))

    const again = await summarizeAgain(t, meeting.id)

    expect(again.summary?.decisions).toEqual([])
    expect(again.summary?.actionItems).toHaveLength(1)
    expect(again.title).toBe('Outro título')
  })

  test('a failed retry keeps the previous Summary and says why the new one failed', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    summarizeAs(t, planningSummary)
    const meeting = await importUntilReady(t)
    t.llm.answerWith(() => ({ status: 503, body: 'Service unavailable' }))

    const again = await summarizeAgain(t, meeting.id)

    expect(again.summary).toEqual(meeting.summary)
    expect(again.title).toBe(meeting.title)
    expect(again.summaryFailureReason).toBe(
      'The summary provider answered HTTP 503: Service unavailable'
    )
  })

  test('is refused for an unknown Meeting', async () => {
    t = await startTestEngine()

    await expect(t.engine.regenerateSummary('no-such-meeting')).rejects.toThrow(
      'No Meeting with id no-such-meeting'
    )
  })

  test('is refused while the Meeting is not ready yet', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))

    await expect(t.engine.regenerateSummary(meeting.id)).rejects.toThrow(
      'Only a ready Meeting can be summarized (this one is transcribing)'
    )
    await t.waitForStage(meeting.id, 'ready')
  })

  test('is refused for a Meeting with no speech', async () => {
    t = await startTestEngine({ fakeTranscript: { language: 'portuguese', segments: [] } })
    const meeting = await importUntilReady(t)

    await expect(t.engine.regenerateSummary(meeting.id)).rejects.toThrow(
      'This Meeting has no Final Transcript to summarize'
    )
  })

  test('is refused once the engine is closed', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    const meeting = await importUntilReady(t)
    await t.engine.close()

    await expect(t.engine.regenerateSummary(meeting.id)).rejects.toThrow(
      'The Meeting engine has been closed'
    )
  })
})

describe('a Meeting with no speech', () => {
  test('is ready without a Summary and without calling the provider', async () => {
    t = await startTestEngine({ fakeTranscript: { language: 'portuguese', segments: [] } })

    const meeting = await importUntilReady(t)

    expect(stagesOf(t, meeting.id)).toEqual(['transcribing', 'ready'])
    expect(meeting.summary).toBeNull()
    expect(meeting.summaryFailureReason).toBeNull()
    expect(t.llm.requests).toHaveLength(0)
  })
})

describe('the title', () => {
  test('a title the User set is kept when the Summary is generated again', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    summarizeAs(t, planningSummary)
    const meeting = await importUntilReady(t)

    t.engine.renameMeeting(meeting.id, '  Release da sexta  ')

    expect(t.engine.listMeetings()[0].title).toBe('Release da sexta')
    const again = await summarizeAgain(t, meeting.id)
    expect(again.title).toBe('Release da sexta')
  })

  test('the generated title can be searched', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    summarizeAs(t, (s) => ({ ...planningSummary(s), title: 'Retrospectiva do trimestre' }))
    const meeting = await importUntilReady(t)

    const hits = t.engine.searchMeetings('retrospectiva')

    expect(hits).toMatchObject([{ meetingId: meeting.id, match: { source: 'title' } }])
  })
})

describe('deleting a summarized Meeting', () => {
  test('leaves no Summary behind', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    summarizeAs(t, planningSummary)
    const meeting = await importUntilReady(t)

    await t.engine.deleteMeeting(meeting.id)

    expect(t.engine.getMeeting(meeting.id)).toBeUndefined()
    // Only the database can show an orphaned Summary row: nothing in the interface reads one.
    await t.engine.close()
    const db = new DatabaseSync(join(t.dataDir, 'meeting-copilot.sqlite'), { readOnly: true })
    try {
      expect(db.prepare('SELECT count(*) AS n FROM summaries').get()).toEqual({ n: 0 })
    } finally {
      db.close()
    }
  })

  test('while it is summarizing drops the answer and reports nothing more for it', async () => {
    t = await startTestEngine({ fakeTranscript: planningTranscript })
    let answer: () => void = () => {}
    const answered = new Promise<void>((resolve) => (answer = resolve))
    t.llm.answerWith(async () => {
      await answered
      return { body: chatCompletion(emptySummary()) }
    })
    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(meeting.id, 'summarizing')

    await t.engine.deleteMeeting(meeting.id)
    const eventsAfterDelete = t.events.length
    answer()
    await expect.poll(() => t!.llm.requests.length).toBe(1)
    // Let the engine handle the answer before looking.
    await new Promise((resolve) => setTimeout(resolve, 200))

    expect(t.events.slice(eventsAfterDelete)).toEqual([])
    expect(t.engine.getMeeting(meeting.id)).toBeUndefined()
    expect(t.engine.listMeetings()).toEqual([])
  })
})

describe('persistence', () => {
  test('the Summary, title and a failure survive a restart', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await startTestEngine({ dataDir, fakeTranscript: planningTranscript })
      summarizeAs(before, planningSummary)
      const summarized = await importUntilReady(before)
      before.llm.answerWith(() => ({ status: 500, body: 'boom' }))
      const failed = await importUntilReady(before)
      before.engine.renameMeeting(failed.id, 'Sem resumo')
      await before.dispose()

      t = await startTestEngine({ dataDir })
      expect(t.engine.getMeeting(summarized.id)).toEqual(summarized)
      expect(t.engine.getMeeting(failed.id)).toMatchObject({
        title: 'Sem resumo',
        summary: null,
        summaryFailureReason: 'The summary provider answered HTTP 500: boom'
      })
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })
})

describe('closing the engine while summarizing', () => {
  test('does not wait for the provider and leaves the Meeting ready to summarize again', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await startTestEngine({ dataDir, fakeTranscript: planningTranscript })
      before.llm.answerWith(() => ({ body: chatCompletion(emptySummary()), delayMs: 30_000 }))
      const meeting = await before.engine.importFile(fixturePath('planning-pt-br.m4a'))
      await before.waitForStage(meeting.id, 'summarizing')

      const startedClosing = Date.now()
      await before.dispose()
      expect(Date.now() - startedClosing).toBeLessThan(5_000)

      t = await startTestEngine({ dataDir })
      expect(t.engine.getMeeting(meeting.id)).toMatchObject({
        stage: 'ready',
        summary: null,
        summaryFailureReason: 'Meeting Copilot was closed before the Summary finished'
      })
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })
})
