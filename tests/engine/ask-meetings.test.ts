import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent, Meeting } from '../../src/engine'
import { type FakeEmbedding, type FakeSegment, type TestEngine } from '../support/engine'
import {
  chatCompletion,
  emptySummary,
  type FakeAnswer,
  type RecordedRequest
} from '../support/fake-llm-server'
import {
  type FakeInferenceAnswer,
  importReady,
  startWithFakeWhisperServer,
  transcriptAnswer
} from '../support/fake-whisper'
import { fixturePath } from '../support/engine'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

/** Concepts the fake embedding process knows: words of one concept get close vectors. */
const concepts = [
  ['orçamento', 'verba', 'dinheiro', 'custo', 'gasto'],
  ['prazo', 'entrega', 'atras', 'cronograma'],
  ['login', 'autentica', 'senha', 'acesso']
]

const budgetMeeting: FakeSegment[] = [
  { start: 0, end: 3, text: 'Bom dia a todos.' },
  { start: 3, end: 7, text: 'Precisamos fechar o orçamento do trimestre.' },
  { start: 7, end: 11, text: 'A entrega do aplicativo atrasou duas semanas.' }
]

/** An engine that answers Questions; each import says `transcripts[n]` (or answers it so). */
async function startAsking(
  transcripts: (FakeSegment[] | FakeInferenceAnswer)[],
  options: {
    fakeEmbedding?: FakeEmbedding
    clock?: () => Date
    /** Search by meaning off (its model not downloaded): Questions find Segments by words. */
    withoutEmbedding?: boolean
    /** How close a Segment found by meaning alone must be to a Question (default: as search). */
    questionMinSimilarity?: number
    /** How long a Question waits for its vector (default: 5 s). */
    searchTimeoutMs?: number
    /** How long whisper-server stays up with no work (default: 100 ms). */
    whisperIdleTimeoutMs?: number
    environmentApiKey?: string
    environmentGroqApiKey?: string
  } = {}
): Promise<TestEngine> {
  return startWithFakeWhisperServer(
    {
      inference: transcripts.map((answer) =>
        Array.isArray(answer) ? transcriptAnswer(answer) : answer
      )
    },
    {
      // whisper-server stops soon after its work, which is when indexing may start.
      whisperIdleTimeoutMs: options.whisperIdleTimeoutMs ?? 100,
      ...(!options.withoutEmbedding && {
        fakeEmbedding: options.fakeEmbedding ?? { concepts },
        embedding: {
          contextSegments: 0,
          ...(options.searchTimeoutMs !== undefined && {
            searchTimeoutMs: options.searchTimeoutMs
          }),
          ...(options.questionMinSimilarity !== undefined && {
            questionMinSimilarity: options.questionMinSimilarity
          })
        }
      }),
      summary: {
        ...(options.environmentApiKey !== undefined && {
          environmentApiKey: options.environmentApiKey
        }),
        ...(options.environmentGroqApiKey !== undefined && {
          environmentGroqApiKey: options.environmentGroqApiKey
        })
      },
      clock: options.clock
    }
  )
}

const indexed =
  (meetingId: string) =>
  (event: EngineEvent): boolean =>
    event.type === 'meeting-indexed' && event.meetingId === meetingId

async function importIndexed(engine: TestEngine): Promise<Meeting> {
  const meeting = await importReady(engine)
  await engine.waitForEvent(indexed(meeting.id))
  return meeting
}

const isQuestion = (request: RecordedRequest): boolean =>
  request.body.response_format?.json_schema?.name === 'meeting_answer'

/** What the model answers to every Question (Summaries still get an empty Summary). */
function answerQuestionsWith(
  engine: TestEngine,
  answer: (request: RecordedRequest) => FakeAnswer
): void {
  for (const llm of [engine.llm, engine.ollama, engine.groq]) {
    llm.answerWith((request) =>
      isQuestion(request) ? answer(request) : { body: chatCompletion(emptySummary()) }
    )
  }
}

/** A model's answer: these claims, each with the Segment IDs it cites. */
const claims = (...list: { text: string; citedSegmentIds: unknown }[]): FakeAnswer => ({
  body: chatCompletion(JSON.stringify({ claims: list }))
})

const questionsSent = (engine: TestEngine): RecordedRequest[] =>
  [...engine.llm.requests, ...engine.ollama.requests, ...engine.groq.requests].filter(isQuestion)

describe('asking a Question about recent Meetings', () => {
  test('answers with claims whose Citations point at the Segments that support them', async () => {
    t = await startAsking([budgetMeeting])
    const meeting = await importIndexed(t)
    const budget = t.engine.getMeeting(meeting.id)!.finalTranscript[1]
    answerQuestionsWith(t, () =>
      claims({
        text: 'Vocês precisam fechar o orçamento do trimestre.',
        citedSegmentIds: [budget.id]
      })
    )

    const answer = await t.engine.askMeetings('quanto dinheiro vamos gastar?')

    expect(answer).toEqual({
      kind: 'answered',
      claims: [
        {
          text: 'Vocês precisam fechar o orçamento do trimestre.',
          citations: [
            {
              meetingId: meeting.id,
              meetingTitle: 'Weekly sync',
              meetingCreatedAt: meeting.createdAt,
              segmentId: budget.id,
              startMs: 3_000,
              speaker: null,
              text: 'Precisamos fechar o orçamento do trimestre.'
            }
          ]
        }
      ],
      windowDays: 30,
      provider: 'openrouter',
      model: 'fake/model-1'
    })
  })

  test('sends only the Segments it found, each with its neighbors, the Meeting title and date, and the Question apart', async () => {
    const day = new Date(2026, 11, 20, 15, 0)
    t = await startAsking(
      [
        [
          { start: 0, end: 3, text: 'Bom dia a todos.' },
          { start: 3, end: 6, text: 'Vamos começar pela pauta.' },
          { start: 6, end: 9, text: 'Precisamos fechar o orçamento do trimestre.' },
          { start: 9, end: 12, text: 'Concordo com a proposta.' },
          { start: 12, end: 15, text: 'Próximo assunto.' },
          { start: 15, end: 18, text: 'O cliente mudou a cor do logotipo.' },
          { start: 18, end: 21, text: 'Ficou mais bonito.' },
          { start: 21, end: 24, text: 'Também cortamos o gasto com viagens.' }
        ]
      ],
      { clock: () => day }
    )
    const meeting = await importIndexed(t)
    const s = t.engine.getMeeting(meeting.id)!.finalTranscript.map((segment) => segment.id)
    answerQuestionsWith(t, () => claims())

    await t.engine.askMeetings('  quanto dinheiro vamos gastar?  ')

    const [request] = questionsSent(t)
    expect(request.body.messages.slice(1)).toEqual([
      {
        role: 'user',
        content: [
          'Excerpts:',
          'Meeting "Weekly sync", 2026-12-20:',
          `#${s[1]} [00:00:03] Unknown speaker: Vamos começar pela pauta.`,
          `#${s[2]} [00:00:06] Unknown speaker: Precisamos fechar o orçamento do trimestre.`,
          `#${s[3]} [00:00:09] Unknown speaker: Concordo com a proposta.`,
          '…',
          `#${s[6]} [00:00:18] Unknown speaker: Ficou mais bonito.`,
          `#${s[7]} [00:00:21] Unknown speaker: Também cortamos o gasto com viagens.`
        ].join('\n')
      },
      { role: 'user', content: 'Question: quanto dinheiro vamos gastar?' }
    ])
    expect(request.body.provider).toEqual({
      data_collection: 'deny',
      zdr: true,
      require_parameters: true
    })
    expect(request.body.response_format).toMatchObject({
      type: 'json_schema',
      json_schema: { name: 'meeting_answer', strict: true }
    })
    expect(request.headers.authorization).toBe('Bearer test-key')
  })

  test('keeps only the Citations of Segments it sent, and drops a claim left with none', async () => {
    t = await startAsking([
      [
        ...budgetMeeting,
        { start: 11, end: 14, text: 'Alguém viu o jogo de ontem?' },
        { start: 14, end: 17, text: 'Foi ótimo.' }
      ]
    ])
    const meeting = await importIndexed(t)
    const [, budget, delivery, , unsent] = t.engine.getMeeting(meeting.id)!.finalTranscript
    answerQuestionsWith(t, () =>
      claims(
        {
          text: 'O orçamento do trimestre precisa ser fechado.',
          citedSegmentIds: [budget.id, 99_999, unsent.id]
        },
        { text: 'O jogo foi ótimo.', citedSegmentIds: [unsent.id] },
        { text: 'Sem citação.', citedSegmentIds: [] },
        { text: '   ', citedSegmentIds: [budget.id] },
        { text: 'A entrega atrasou.', citedSegmentIds: [delivery.id, delivery.id] }
      )
    )

    const answer = await t.engine.askMeetings('quanto dinheiro vamos gastar?')

    expect(answer.kind).toBe('answered')
    if (answer.kind !== 'answered') return
    expect(
      answer.claims.map((claim) => [claim.text, claim.citations.map((c) => c.segmentId)])
    ).toEqual([
      ['O orçamento do trimestre precisa ser fechado.', [budget.id]],
      ['A entrega atrasou.', [delivery.id]]
    ])
  })

  test('says it did not find it when the provider finds no answer in the Segments, or cites none of them', async () => {
    t = await startAsking([budgetMeeting])
    await importIndexed(t)

    answerQuestionsWith(t, () => claims())
    expect(await t.engine.askMeetings('quanto dinheiro vamos gastar?')).toEqual({
      kind: 'not-found',
      reason: 'unsupported',
      windowDays: 30
    })

    answerQuestionsWith(t, () =>
      claims({ text: 'Não encontrei isso nas reuniões.', citedSegmentIds: [] })
    )
    expect(await t.engine.askMeetings('quanto dinheiro vamos gastar?')).toEqual({
      kind: 'not-found',
      reason: 'unsupported',
      windowDays: 30
    })
  })

  test('says it did not find it, sending nothing, when no Segment is close to the Question', async () => {
    t = await startAsking([budgetMeeting])
    await importIndexed(t)

    const answer = await t.engine.askMeetings('quem ganhou o campeonato de futebol?')

    expect(answer).toEqual({ kind: 'not-found', reason: 'nothing-relevant', windowDays: 30 })
    expect(questionsSent(t)).toEqual([])
  })

  test('covers only the Meetings inside the vector retention window', async () => {
    let today = new Date('2026-12-01T12:00:00Z')
    t = await startAsking([budgetMeeting, budgetMeeting], { clock: () => today })
    const old = await importIndexed(t)
    today = new Date('2026-12-20T12:00:00Z')
    const recent = await importIndexed(t)
    answerQuestionsWith(t, () => claims())

    // 30 days: both Meetings.
    await t.engine.askMeetings('quanto dinheiro vamos gastar com o orçamento?')
    // 14 days: the first one is 19 days old, so neither its meaning nor its words are sent.
    t.engine.updateSettings({ vectorRetentionDays: 14 })
    expect(await t.engine.askMeetings('quanto dinheiro vamos gastar com o orçamento?')).toEqual({
      kind: 'not-found',
      reason: 'unsupported',
      windowDays: 14
    })

    const segmentsOf = (id: string): number[] =>
      t!.engine.getMeeting(id)!.finalTranscript.map((segment) => segment.id)
    const sent = questionsSent(t).map((request) => request.body.messages[1].content)
    expect(segmentsOf(old.id).some((id) => sent[0].includes(`#${id} `))).toBe(true)
    expect(segmentsOf(old.id).some((id) => sent[1].includes(`#${id} `))).toBe(false)
    expect(segmentsOf(recent.id).some((id) => sent[1].includes(`#${id} `))).toBe(true)

    // 7 days, then later: no Meeting is left in the window.
    t.engine.updateSettings({ vectorRetentionDays: 7 })
    today = new Date('2026-12-28T12:00:00Z')
    expect(await t.engine.askMeetings('quanto dinheiro vamos gastar?')).toEqual({
      kind: 'not-found',
      reason: 'no-recent-meetings',
      windowDays: 7
    })
    expect(questionsSent(t)).toHaveLength(2)
  })

  test('asks only about the Meetings of the Folder shown, or of none', async () => {
    t = await startAsking([budgetMeeting, budgetMeeting])
    const inFolder = await importIndexed(t)
    const outside = await importIndexed(t)
    const folder = t.engine.createFolder('Financeiro')
    t.engine.moveMeeting(inFolder.id, folder.id)
    answerQuestionsWith(t, (request) => {
      const ids = [...request.body.messages[1].content.matchAll(/^#(\d+) /gm)].map((m) =>
        Number(m[1])
      )
      return claims({ text: 'Fechar o orçamento.', citedSegmentIds: ids })
    })
    const meetingsCited = async (scope: { folderId: string | null }): Promise<string[]> => {
      const answer = await t!.engine.askMeetings('quanto dinheiro vamos gastar?', scope)
      return answer.kind === 'answered'
        ? [...new Set(answer.claims.flatMap((claim) => claim.citations.map((c) => c.meetingId)))]
        : []
    }

    expect(await meetingsCited({ folderId: folder.id })).toEqual([inFolder.id])
    expect(await meetingsCited({ folderId: null })).toEqual([outside.id])
    expect(await t.engine.askMeetings('quanto dinheiro?', { folderId: 'no-such-folder' })).toEqual({
      kind: 'not-found',
      reason: 'no-recent-meetings',
      windowDays: 30
    })
  })

  test('never asks about, finds by meaning or cites a Meeting in the Trash', async () => {
    t = await startAsking([budgetMeeting, budgetMeeting])
    const trashed = await importIndexed(t)
    const kept = await importIndexed(t)
    answerQuestionsWith(t, (request) => {
      const ids = [...request.body.messages[1].content.matchAll(/^#(\d+) /gm)].map((m) =>
        Number(m[1])
      )
      return claims({ text: 'Fechar o orçamento.', citedSegmentIds: ids })
    })
    const trashedSegments = t.engine.getMeeting(trashed.id)!.finalTranscript.map((s) => s.id)

    t.engine.trashMeeting(trashed.id)

    const answer = await t.engine.askMeetings('quanto dinheiro vamos gastar?')
    expect(answer.kind).toBe('answered')
    const cited = answer.kind === 'answered' ? answer.claims.flatMap((c) => c.citations) : []
    expect(new Set(cited.map((c) => c.meetingId))).toEqual(new Set([kept.id]))
    const sent = questionsSent(t)[0].body.messages[1].content
    expect(trashedSegments.some((id) => sent.includes(`#${id} `))).toBe(false)
    const byMeaning = await t.engine.hybridSearch('quanto dinheiro vamos gastar?')
    expect(byMeaning.length).toBeGreaterThan(0)
    expect(byMeaning.map((hit) => hit.meetingId)).not.toContain(trashed.id)

    // With only the trashed Meeting left in the window, there is nothing to ask about.
    t.engine.trashMeeting(kept.id)
    expect(await t.engine.askMeetings('quanto dinheiro vamos gastar?')).toMatchObject({
      kind: 'not-found',
      reason: 'no-recent-meetings'
    })
  })

  test('does not cite a Meeting the User moved to the Trash while the provider was answering', async () => {
    t = await startAsking([budgetMeeting])
    const meeting = await importIndexed(t)
    const budget = t.engine.getMeeting(meeting.id)!.finalTranscript[1]
    answerQuestionsWith(t, () => ({
      ...claims({ text: 'Fechar o orçamento.', citedSegmentIds: [budget.id] }),
      delayMs: 300
    }))

    const asking = t.engine.askMeetings('quanto dinheiro vamos gastar?')
    await new Promise((resolve) => setTimeout(resolve, 100))
    t.engine.trashMeeting(meeting.id)

    expect(await asking).toMatchObject({ kind: 'not-found', reason: 'unsupported' })
  })

  test('sends nothing when the Question only shares a word with a Segment about something else', async () => {
    t = await startAsking([budgetMeeting])
    await importIndexed(t)

    // "trimestre" is in the budget Segment, which is about something else.
    const answer = await t.engine.askMeetings('Quem ganhou o campeonato do trimestre?')

    expect(answer).toEqual({ kind: 'not-found', reason: 'nothing-relevant', windowDays: 30 })
    expect(questionsSent(t)).toEqual([])
  })

  test('sends a Segment found by meaning alone only when it is closer to the Question than search asks', async () => {
    t = await startAsking([budgetMeeting], { questionMinSimilarity: 0.75 })
    const meeting = await importIndexed(t)
    const budget = t.engine.getMeeting(meeting.id)!.finalTranscript[1]

    // Close enough for search to show it as "similar meaning"…
    const found = await t.engine.hybridSearch('quanto dinheiro vamos gastar?')
    expect(found.map((hit) => hit.match)).toContainEqual(
      expect.objectContaining({ segmentId: budget.id })
    )
    // …but not to send it with a Question.
    const answer = await t.engine.askMeetings('quanto dinheiro vamos gastar?')

    expect(answer).toEqual({ kind: 'not-found', reason: 'nothing-relevant', windowDays: 30 })
    expect(questionsSent(t)).toEqual([])
  })

  test('sends a Segment sharing a word with the Question when it is as close as search asks', async () => {
    t = await startAsking(
      [
        [
          { start: 0, end: 3, text: 'Bom dia a todos.' },
          { start: 3, end: 7, text: 'O Kubernetes vai substituir as máquinas virtuais.' },
          { start: 7, end: 11, text: 'Isso fica para o próximo trimestre.' },
          { start: 11, end: 14, text: 'Obrigado, pessoal.' },
          { start: 14, end: 17, text: 'Até amanhã.' }
        ]
      ],
      // Closer than meaning alone needs for a Question, so the shared word is what sends it.
      { questionMinSimilarity: 0.75 }
    )
    const meeting = await importIndexed(t)
    const [greeting, kubernetes, quarter, thanks] = t.engine.getMeeting(meeting.id)!.finalTranscript
    answerQuestionsWith(t, () =>
      claims({
        text: 'O Kubernetes vai substituir as máquinas virtuais.',
        citedSegmentIds: [kubernetes.id]
      })
    )

    const answer = await t.engine.askMeetings('Quanto custa o kubernetes?')

    expect(answer.kind).toBe('answered')
    const excerpts = questionsSent(t)[0].body.messages[1].content as string
    expect([...excerpts.matchAll(/^#(\d+) /gm)].map((m) => Number(m[1]))).toEqual([
      greeting.id,
      kubernetes.id,
      quarter.id
    ])
    expect(excerpts).not.toContain(`#${thanks.id} `)
  })

  test('matches a short word of the Question whole and skips English function words', async () => {
    // Meaning alone never sends a Segment here: only a word hit can.
    t = await startAsking([budgetMeeting], { questionMinSimilarity: 0.99 })
    const meeting = await importIndexed(t)
    const delivery = t.engine.getMeeting(meeting.id)!.finalTranscript[2]
    answerQuestionsWith(t, () => claims())

    // "ENT" as a prefix would match "entrega"; "will", "we" and "this" are no content.
    const answer = await t.engine.askMeetings('Will we see this ENT doctor about the cronograma?')

    expect(answer).toEqual({ kind: 'not-found', reason: 'nothing-relevant', windowDays: 30 })
    expect(questionsSent(t)).toEqual([])
    // The whole word does match, and its Segment is close enough to be sent.
    await t.engine.askMeetings('Will we see this entrega doctor about the cronograma?')
    expect(questionsSent(t)[0].body.messages[1].content).toContain(`#${delivery.id} `)
  })

  test('stops an idle whisper-server at once, instead of loading the embedding model beside it, and answers from the Meeting just processed', async () => {
    t = await startAsking([budgetMeeting], { whisperIdleTimeoutMs: 60_000 })
    const meeting = await importReady(t)
    const budget = t.engine.getMeeting(meeting.id)!.finalTranscript[1]
    answerQuestionsWith(t, () =>
      claims({ text: 'Fechar o orçamento do trimestre.', citedSegmentIds: [budget.id] })
    )
    expect(t.events.some((e) => e.type === 'embedder-started')).toBe(false)

    const answer = await t.engine.askMeetings('quanto dinheiro vamos gastar?')

    expect(answer.kind).toBe('answered')
    const stopped = t.events.findIndex((e) => e.type === 'transcriber-stopped')
    expect(t.events[stopped]).toEqual({ type: 'transcriber-stopped', reason: 'idle' })
    expect(t.events.findIndex((e) => e.type === 'embedder-started')).toBeGreaterThan(stopped)
  })

  test('answers through Ollama on this Mac, without OpenRouter’s routing or a key', async () => {
    t = await startAsking([budgetMeeting], { environmentApiKey: '' })
    const meeting = await importIndexed(t)
    const budget = t.engine.getMeeting(meeting.id)!.finalTranscript[1]
    t.useOllama('qwen3:8b')
    answerQuestionsWith(t, () =>
      claims({ text: 'Fechar o orçamento.', citedSegmentIds: [budget.id] })
    )

    const answer = await t.engine.askMeetings('quanto dinheiro vamos gastar?')

    expect(answer).toMatchObject({ kind: 'answered', provider: 'ollama', model: 'fake/model-1' })
    const [request] = questionsSent(t)
    expect(request.body.model).toBe('qwen3:8b')
    expect(request.body.provider).toBeUndefined()
    expect(request.headers.authorization).toBeUndefined()
    expect(t.llm.requests.filter(isQuestion)).toEqual([])
  })

  test('answers through Groq once Zero Data Retention is confirmed, with the Groq key and no OpenRouter routing', async () => {
    t = await startAsking([budgetMeeting])
    const meeting = await importIndexed(t)
    const budget = t.engine.getMeeting(meeting.id)!.finalTranscript[1]
    t.useGroq()
    answerQuestionsWith(t, () =>
      claims({ text: 'Fechar o orçamento.', citedSegmentIds: [budget.id] })
    )

    const answer = await t.engine.askMeetings('quanto dinheiro vamos gastar?')

    expect(answer).toMatchObject({ kind: 'answered', provider: 'groq' })
    const [request] = t.groq.requests.filter(isQuestion)
    expect(request.body.model).toBe('openai/gpt-oss-120b')
    expect(request.body.provider).toBeUndefined()
    expect(request.body.response_format?.json_schema?.strict).toBe(true)
    expect(request.headers.authorization).toBe('Bearer test-groq-key')
    expect(t.llm.requests.filter(isQuestion)).toEqual([])
  })
})

describe('when a Question cannot be answered', () => {
  test('refuses at once, sending nothing, while Groq’s Zero Data Retention is not confirmed', async () => {
    t = await startAsking([budgetMeeting])
    await importIndexed(t)
    t.useGroq({ zdrConfirmed: false })
    const embeddingRequestsBefore = (await t.embeddingRequests()).length

    await expect(t.engine.askMeetings('quanto dinheiro vamos gastar?')).rejects.toThrow(
      'Groq is not used until you confirm Zero Data Retention'
    )
    expect(questionsSent(t)).toEqual([])
    expect(await t.embeddingRequests()).toHaveLength(embeddingRequestsBefore)
  })

  test('refuses at once, pointing to Settings, when Groq has no API key', async () => {
    t = await startAsking([budgetMeeting], { environmentGroqApiKey: '' })
    await importIndexed(t)
    t.useGroq()

    await expect(t.engine.askMeetings('quanto dinheiro vamos gastar?')).rejects.toThrow(
      'No Groq API key: add it in Settings to ask questions, or answer them with Ollama'
    )
    expect(questionsSent(t)).toEqual([])
  })

  test('refuses at once, pointing to Settings, when OpenRouter has no API key', async () => {
    t = await startAsking([budgetMeeting], { environmentApiKey: '' })
    await importIndexed(t)
    const embeddingRequestsBefore = (await t.embeddingRequests()).length

    await expect(t.engine.askMeetings('quanto dinheiro vamos gastar?')).rejects.toThrow(
      'No OpenRouter API key: add it in Settings to ask questions, or answer them with Ollama'
    )
    expect(questionsSent(t)).toEqual([])
    expect(await t.embeddingRequests()).toHaveLength(embeddingRequestsBefore)
  })

  test('sends nothing, and says how to get it, when the search by meaning model is not downloaded', async () => {
    t = await startAsking([budgetMeeting], { withoutEmbedding: true })
    await importReady(t)
    answerQuestionsWith(t, () => claims())

    // "orçamento" and "trimestre" match the budget Segment word for word.
    const answer = await t.engine.askMeetings('Como está o orçamento do trimestre?')

    expect(answer).toEqual({ kind: 'unavailable', reason: 'model-missing' })
    expect(questionsSent(t)).toEqual([])
  })

  test('sends nothing while a Meeting is recorded, starting no embedding process beside it', async () => {
    t = await startAsking([budgetMeeting])
    await importIndexed(t)
    answerQuestionsWith(t, () => claims())
    await t.engine.startMeeting()
    const embeddingRequests = (await t.embeddingRequests()).length

    const answer = await t.engine.askMeetings('quanto dinheiro vamos gastar com o orçamento?')

    expect(answer).toEqual({ kind: 'unavailable', reason: 'meeting-in-progress' })
    expect(questionsSent(t)).toEqual([])
    expect(await t.embeddingRequests()).toHaveLength(embeddingRequests)
  })

  test('sends nothing while a Meeting is processed, and answers once it is ready', async () => {
    t = await startAsking([budgetMeeting, { ...transcriptAnswer(budgetMeeting), delayMs: 1_500 }])
    await importIndexed(t)
    answerQuestionsWith(t, () => claims())
    const processing = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(processing.id, 'transcribing')
    const embeddingRequests = (await t.embeddingRequests()).length

    const answer = await t.engine.askMeetings('quanto dinheiro vamos gastar com o orçamento?')

    expect(answer).toEqual({ kind: 'unavailable', reason: 'processing' })
    expect(questionsSent(t)).toEqual([])
    expect(await t.embeddingRequests()).toHaveLength(embeddingRequests)

    await t.waitForStage(processing.id, 'ready')
    const again = await t.engine.askMeetings('quanto dinheiro vamos gastar com o orçamento?')
    expect(again.kind).toBe('not-found')
    expect(questionsSent(t)).toHaveLength(1)
  })

  test('sends nothing while the Meeting just processed is still being indexed, and answers once it is', async () => {
    // A long Meeting: indexing it takes several requests, longer than a Question waits.
    const longMeeting: FakeSegment[] = Array.from({ length: 640 }, (_, i) => ({
      start: i,
      end: i + 1,
      text: i === 320 ? 'Precisamos fechar o orçamento do trimestre.' : `Item ${i} da pauta.`
    }))
    t = await startAsking([longMeeting], {
      whisperIdleTimeoutMs: 60_000,
      fakeEmbedding: { concepts, delayMs: 150 },
      searchTimeoutMs: 1_000
    })
    const meeting = await importReady(t)
    answerQuestionsWith(t, () => claims())

    const answer = await t.engine.askMeetings('quanto dinheiro vamos gastar?')

    expect(answer).toEqual({ kind: 'unavailable', reason: 'indexing' })
    expect(questionsSent(t)).toEqual([])
    await t.waitForEvent(indexed(meeting.id))
    expect((await t.engine.askMeetings('quanto dinheiro vamos gastar?')).kind).toBe('not-found')
    expect(questionsSent(t)).toHaveLength(1)
  })

  test('sends nothing when search by meaning fails, so the Question can be asked again', async () => {
    t = await startAsking([budgetMeeting], { fakeEmbedding: { fail: 'model file is corrupt' } })
    await importReady(t)
    answerQuestionsWith(t, () => claims())

    const answer = await t.engine.askMeetings('Como está o orçamento do trimestre?')

    expect(answer).toEqual({ kind: 'unavailable', reason: 'failed' })
    expect(questionsSent(t)).toEqual([])
  })

  test('sends nothing when search by meaning does not answer in time', async () => {
    t = await startAsking([budgetMeeting], { fakeEmbedding: { hang: true }, searchTimeoutMs: 200 })
    await importReady(t)
    answerQuestionsWith(t, () => claims())

    const answer = await t.engine.askMeetings('Como está o orçamento do trimestre?')

    expect(answer).toEqual({ kind: 'unavailable', reason: 'timed-out' })
    expect(questionsSent(t)).toEqual([])
  })

  test('refuses a blank Question and one too long to be a Question', async () => {
    t = await startAsking([])
    await expect(t.engine.askMeetings('   ')).rejects.toThrow('A Question cannot be blank')
    await expect(t.engine.askMeetings('a'.repeat(2_001))).rejects.toThrow(
      'A Question can be at most 2000 characters long'
    )
  })

  test('says why when the provider fails or answers something that is not an Answer', async () => {
    t = await startAsking([budgetMeeting])
    await importIndexed(t)

    answerQuestionsWith(t, () => ({
      status: 402,
      body: { error: { message: 'Insufficient credits' } }
    }))
    await expect(t.engine.askMeetings('quanto dinheiro vamos gastar?')).rejects.toThrow(
      'The provider answered HTTP 402: Insufficient credits'
    )

    answerQuestionsWith(t, () => ({ body: chatCompletion('not json') }))
    await expect(t.engine.askMeetings('quanto dinheiro vamos gastar?')).rejects.toThrow(
      'The provider returned invalid JSON: not json'
    )

    answerQuestionsWith(t, () => ({ body: chatCompletion('{"answer": "orçamento"}') }))
    await expect(t.engine.askMeetings('quanto dinheiro vamos gastar?')).rejects.toThrow(
      'The Answer does not match the expected shape: claims must be a list'
    )
  })

  test('does not cite a Meeting the User deleted while the provider was answering', async () => {
    t = await startAsking([budgetMeeting])
    const meeting = await importIndexed(t)
    const budget = t.engine.getMeeting(meeting.id)!.finalTranscript[1]
    answerQuestionsWith(t, () => ({
      ...claims({ text: 'Fechar o orçamento.', citedSegmentIds: [budget.id] }),
      delayMs: 300
    }))

    const asking = t.engine.askMeetings('quanto dinheiro vamos gastar?')
    await new Promise((resolve) => setTimeout(resolve, 100))
    await t.engine.deleteMeeting(meeting.id)

    expect(await asking).toMatchObject({ kind: 'not-found', reason: 'unsupported' })
  })
})
