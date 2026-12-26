import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent, Meeting } from '../../src/engine'
import {
  embeddingModels,
  missingEmbeddingModelMessage,
  type FakeEmbedding,
  type FakeSegment,
  type TestEngine
} from '../support/engine'
import { importReady, startWithFakeWhisperServer, transcriptAnswer } from '../support/fake-whisper'
import { tone } from '../support/pcm'

let t: (TestEngine & { whisperRequests(): Promise<unknown[]> }) | undefined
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

/** An engine that searches by meaning with the fake embedding process; each import says `transcripts[n]`. */
async function startSearchingByMeaning(
  transcripts: FakeSegment[][],
  options: {
    fakeEmbedding?: FakeEmbedding
    clock?: () => Date
    contextSegments?: number
    whisperIdleTimeoutMs?: number
    embeddingIdleTimeoutMs?: number
    searchTimeoutMs?: number
    requestTimeoutMs?: number
    housekeepingIntervalMs?: number
    dataDir?: string
    /** Search by meaning off, as in an engine before ticket 26. */
    withoutEmbedding?: boolean
  } = {}
): Promise<NonNullable<typeof t>> {
  return startWithFakeWhisperServer(
    { inference: transcripts.map((segments) => transcriptAnswer(segments)) },
    {
      // whisper-server stops soon after its work, which is when indexing may start.
      whisperIdleTimeoutMs: options.whisperIdleTimeoutMs ?? 100,
      ...(!options.withoutEmbedding && {
        fakeEmbedding: options.fakeEmbedding ?? { concepts },
        embedding: {
          // Each Segment embedded alone, unless a test is about context.
          contextSegments: options.contextSegments ?? 0,
          ...(options.embeddingIdleTimeoutMs && { idleTimeoutMs: options.embeddingIdleTimeoutMs }),
          ...(options.searchTimeoutMs && { searchTimeoutMs: options.searchTimeoutMs }),
          ...(options.requestTimeoutMs && { requestTimeoutMs: options.requestTimeoutMs })
        }
      }),
      clock: options.clock,
      audioRetentionCheckIntervalMs: options.housekeepingIntervalMs,
      dataDir: options.dataDir
    }
  )
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function eventually(
  check: () => boolean | Promise<boolean>,
  timeoutMs = 10_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await sleep(25)
  }
}

const indexed =
  (meetingId: string) =>
  (event: EngineEvent): boolean =>
    event.type === 'meeting-indexed' && event.meetingId === meetingId

async function importIndexed(engine: NonNullable<typeof t>): Promise<Meeting> {
  const meeting = await importReady(engine)
  await engine.waitForEvent(indexed(meeting.id))
  return meeting
}

const textOf = (hit: { excerpt: { text: string }[] }): string =>
  hit.excerpt.map((part) => part.text).join('')

describe('searching recent Meetings by meaning', () => {
  test('finds the Segment that means what the User typed, in other words', async () => {
    t = await startSearchingByMeaning([budgetMeeting])
    const meeting = await importIndexed(t)
    const segment = t.engine.getMeeting(meeting.id)!.finalTranscript[1]

    const hits = await t.engine.hybridSearch('quanto dinheiro vamos gastar')

    expect(hits[0]).toMatchObject({
      meetingId: meeting.id,
      match: { source: 'segment', segmentId: segment.id, startMs: 3_000 },
      byMeaning: true
    })
    expect(textOf(hits[0])).toBe('Precisamos fechar o orçamento do trimestre.')
    expect(hits[0].excerpt.every((part) => !part.matched)).toBe(true)
    // Nothing about the deadline is close enough to be offered.
    expect(hits.map(textOf)).not.toContain('A entrega do aplicativo atrasou duas semanas.')
  })

  test('embeds Segments and queries the way the model was trained, with its prefixes', async () => {
    t = await startSearchingByMeaning([budgetMeeting])
    await importIndexed(t)

    await t.engine.hybridSearch('verba')

    expect(await t.embeddingRequests()).toEqual([
      [
        'passage: Bom dia a todos.',
        'passage: Precisamos fechar o orçamento do trimestre.',
        'passage: A entrega do aplicativo atrasou duas semanas.'
      ],
      ['query: verba']
    ])
  })

  test('embeds each Segment with its neighbors, so a short reply is found through what it answers', async () => {
    t = await startSearchingByMeaning(
      [
        [
          { start: 0, end: 3, text: 'Quem resolve o problema da senha?' },
          { start: 3, end: 5, text: 'Eu.' },
          { start: 5, end: 7, text: 'Ok.' }
        ]
      ],
      { contextSegments: 1 }
    )
    const meeting = await importIndexed(t)
    const reply = t.engine.getMeeting(meeting.id)!.finalTranscript[1]

    const hits = await t.engine.hybridSearch('acesso')

    expect(hits.map((hit) => hit.match)).toContainEqual({
      source: 'segment',
      segmentId: reply.id,
      startMs: 3_000
    })
    expect(
      textOf(
        hits.find((hit) => hit.match.source === 'segment' && hit.match.segmentId === reply.id)!
      )
    ).toBe('Eu.')
  })

  test('ranks Segments both searches found first, after title and User Notes hits', async () => {
    t = await startSearchingByMeaning([
      [
        { start: 0, end: 3, text: 'O orçamento da festa ficou para depois.' },
        { start: 3, end: 7, text: 'Precisamos cortar gastos com a verba do trimestre.' },
        { start: 7, end: 11, text: 'O orçamento do trimestre está aprovado.' }
      ]
    ])
    const meeting = await importIndexed(t)
    t.engine.setUserNotes(meeting.id, 'Revisar o orçamento do trimestre com o financeiro.')
    const [party, cuts, approved] = t.engine.getMeeting(meeting.id)!.finalTranscript

    const hits = await t.engine.hybridSearch('orçamento do trimestre')

    expect(hits.map((hit) => hit.match)).toEqual([
      { source: 'user-notes' },
      // Words and meaning.
      { source: 'segment', segmentId: approved.id, startMs: 7_000 },
      // Meaning only: it says "verba" and "gastos", not "orçamento".
      { source: 'segment', segmentId: cuts.id, startMs: 3_000 },
      { source: 'segment', segmentId: party.id, startMs: 0 }
    ])
    expect(hits[2].byMeaning).toBe(true)
    expect(hits[1].byMeaning).toBeUndefined()
  })

  test('searches by meaning only within the Folder shown', async () => {
    t = await startSearchingByMeaning([budgetMeeting, budgetMeeting])
    const inFolder = await importIndexed(t)
    const outside = await importIndexed(t)
    const folder = t.engine.createFolder('Financeiro')
    t.engine.moveMeeting(inFolder.id, folder.id)

    const meetingsOf = async (scope: { folderId: string | null }): Promise<string[]> => [
      ...new Set((await t!.engine.hybridSearch('dinheiro', scope)).map((hit) => hit.meetingId))
    ]

    expect(await meetingsOf({ folderId: folder.id })).toEqual([inFolder.id])
    expect(await meetingsOf({ folderId: null })).toEqual([outside.id])
  })

  test('searches by words alone when the embedding process fails', async () => {
    t = await startSearchingByMeaning([budgetMeeting], { fakeEmbedding: { fail: 'no model' } })
    const meeting = await importReady(t)
    await t.waitForEvent((e) => e.type === 'transcriber-stopped')
    await eventually(async () => (await t!.embeddingRequests()).length > 0)

    expect((await t.engine.hybridSearch('orçamento')).map((hit) => hit.meetingId)).toEqual([
      meeting.id
    ])
    expect(await t.engine.hybridSearch('dinheiro')).toEqual([])
    expect(t.events.some((e) => e.type === 'meeting-indexed')).toBe(false)
  })

  test('searches by words alone when the embedding process crashes, and starts it again later', async () => {
    t = await startSearchingByMeaning([budgetMeeting], { fakeEmbedding: { exit: 3 } })
    const meeting = await importReady(t)
    await t.waitForEvent((e) => e.type === 'embedder-stopped' && e.reason === 'crashed')

    expect((await t.engine.hybridSearch('orçamento')).map((hit) => hit.meetingId)).toEqual([
      meeting.id
    ])
    const crashes = t.events.filter((e) => e.type === 'embedder-stopped').length
    expect(crashes).toBeGreaterThanOrEqual(2)
  })

  test('answers by words when the embedding process takes too long, and stops a process that hangs', async () => {
    t = await startSearchingByMeaning([budgetMeeting], {
      fakeEmbedding: { hang: true },
      searchTimeoutMs: 200,
      requestTimeoutMs: 1_000
    })
    const meeting = await importReady(t)
    await t.waitForEvent((e) => e.type === 'embedder-started')

    const started = Date.now()
    expect((await t.engine.hybridSearch('orçamento')).map((hit) => hit.meetingId)).toEqual([
      meeting.id
    ])
    expect(Date.now() - started).toBeLessThan(1_000)
    const pid = (await t.fakeEmbeddingPid())!
    await t.waitForEvent((e) => e.type === 'embedder-stopped' && e.reason === 'timed-out')
    await eventually(() => !isAlive(pid))
  })
})

describe('when search by meaning runs', () => {
  test('indexes a Meeting only once whisper-server has stopped, and stops a minute after its last work', async () => {
    t = await startSearchingByMeaning([budgetMeeting], {
      whisperIdleTimeoutMs: 1_500,
      embeddingIdleTimeoutMs: 300
    })
    const meeting = await importReady(t)

    // whisper-server is still up (idle): the embedding model waits instead of loading beside it.
    await sleep(500)
    expect(await t.embeddingRequests()).toEqual([])
    expect(t.events.some((e) => e.type === 'embedder-started')).toBe(false)

    await t.waitForEvent(indexed(meeting.id))
    const stoppedAt = t.events.findIndex((e) => e.type === 'transcriber-stopped')
    const startedAt = t.events.findIndex((e) => e.type === 'embedder-started')
    expect(stoppedAt).toBeGreaterThanOrEqual(0)
    expect(startedAt).toBeGreaterThan(stoppedAt)

    const pid = (await t.fakeEmbeddingPid())!
    await t.waitForEvent((e) => e.type === 'embedder-stopped' && e.reason === 'idle')
    await eventually(() => !isAlive(pid))
  })

  test('searches by words alone, starting nothing, when the model is not downloaded', async () => {
    t = await startWithFakeWhisperServer(
      { inference: transcriptAnswer(budgetMeeting) },
      {
        whisperIdleTimeoutMs: 100,
        embedding: { modelPath: '/nowhere/model.onnx', tokenizerPath: '/nowhere/tokenizer.json' }
      }
    )
    const meeting = await importReady(t)
    await t.waitForEvent((e) => e.type === 'transcriber-stopped')

    expect((await t.engine.hybridSearch('orçamento')).map((hit) => hit.meetingId)).toEqual([
      meeting.id
    ])
    expect(t.events.some((e) => e.type === 'embedder-started')).toBe(false)
  })

  test('searches by words alone while whisper-server is still up after a Meeting', async () => {
    t = await startSearchingByMeaning([budgetMeeting], { whisperIdleTimeoutMs: 60_000 })
    const meeting = await importReady(t)

    expect((await t.engine.hybridSearch('orçamento')).map((hit) => hit.meetingId)).toEqual([
      meeting.id
    ])
    expect(await t.engine.hybridSearch('dinheiro')).toEqual([])
    expect(t.events.some((e) => e.type === 'embedder-started')).toBe(false)
  })

  test('stops the embedding process when a Meeting starts, and searches by words until it is processed', async () => {
    t = await startSearchingByMeaning([budgetMeeting], {
      fakeEmbedding: { concepts, delayMs: 2_000 }
    })
    await importReady(t)
    await t.waitForEvent((e) => e.type === 'embedder-started')
    const pid = (await t.fakeEmbeddingPid())!

    const live = await t.engine.startMeeting()

    await t.waitForEvent((e) => e.type === 'embedder-stopped' && e.reason === 'paused')
    await eventually(() => !isAlive(pid))
    const requests = (await t.embeddingRequests()).length
    expect((await t.engine.hybridSearch('orçamento')).length).toBe(1)
    expect(await t.engine.hybridSearch('dinheiro')).toEqual([])
    t.engine.appendAudio(live.id, 'microphone', tone(1_000))
    expect((await t.embeddingRequests()).length).toBe(requests)
    expect(t.events.some((e) => e.type === 'meeting-indexed')).toBe(false)
  })

  test('backfills the ready Meetings inside the retention window at launch, newest first', async () => {
    let today = new Date('2026-12-20T12:00:00Z')
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    const before = await startSearchingByMeaning([budgetMeeting, budgetMeeting], {
      withoutEmbedding: true,
      clock: () => today,
      dataDir
    })
    const old = await importReady(before)
    today = new Date('2026-12-31T12:00:00Z')
    const recent = await importReady(before)
    await before.dispose()

    // 40 days after the first Meeting, 29 after the second: only the second is inside 30 days.
    today = new Date('2027-01-29T12:00:00Z')
    t = await startSearchingByMeaning([], { clock: () => today, dataDir })
    await t.waitForEvent(indexed(recent.id))

    const hits = await t.engine.hybridSearch('dinheiro')
    expect(new Set(hits.map((hit) => hit.meetingId))).toEqual(new Set([recent.id]))
    expect(t.events.some((e) => e.type === 'meeting-indexed' && e.meetingId === old.id)).toBe(false)
    // Word search still finds both.
    expect(new Set(t.engine.searchMeetings('orçamento').map((hit) => hit.meetingId))).toEqual(
      new Set([old.id, recent.id])
    )
  })

  test('forgets the meaning of Meetings older than the retention Setting, hourly and when it is lowered', async () => {
    let today = new Date('2026-12-01T12:00:00Z')
    t = await startSearchingByMeaning([budgetMeeting, budgetMeeting], {
      clock: () => today,
      housekeepingIntervalMs: 50
    })
    const first = await importIndexed(t)
    today = new Date('2026-12-09T12:00:00Z')
    const second = await importIndexed(t)
    const meetingsFoundByMeaning = async (): Promise<string[]> =>
      [...new Set((await t!.engine.hybridSearch('dinheiro')).map((hit) => hit.meetingId))].sort()

    expect(await meetingsFoundByMeaning()).toEqual([first.id, second.id].sort())

    // Lowered to 7 days: the first Meeting (8 days old) is forgotten at once.
    t.engine.updateSettings({ vectorRetentionDays: 7 })
    expect(await meetingsFoundByMeaning()).toEqual([second.id])

    // The hourly check forgets the second one once it is 7 days old.
    today = new Date('2026-12-16T13:00:00Z')
    await sleep(200)
    expect(await meetingsFoundByMeaning()).toEqual([])
    // Their words stay searchable.
    expect(t.engine.searchMeetings('orçamento')).toHaveLength(2)

    // Raised again: both are inside 30 days, so they are indexed again.
    t.engine.updateSettings({ vectorRetentionDays: 30 })
    await eventually(async () => (await meetingsFoundByMeaning()).length === 2)
  })
})

describe('the vector retention Setting', () => {
  test('is 30 days by default and takes 7, 14 or 30', async () => {
    t = await startSearchingByMeaning([])
    expect(t.engine.getSettings().vectorRetentionDays).toBe(30)
    expect(t.engine.updateSettings({ vectorRetentionDays: 14 }).vectorRetentionDays).toBe(14)
    for (const value of [0, 10, 31, '7', null]) {
      expect(() => t!.engine.updateSettings({ vectorRetentionDays: value as never })).toThrow(
        /7, 14, 30 days/
      )
    }
    expect(t.engine.getSettings().vectorRetentionDays).toBe(14)
  })
})

describe('search by meaning with the real embedding model', () => {
  test.skipIf(!embeddingModels)(
    'finds a Segment from a question asked in other words',
    { timeout: 120_000 },
    async () => {
      t = await startWithFakeWhisperServer(
        {
          inference: transcriptAnswer([
            { start: 0, end: 4, text: 'Bom dia, vamos começar a reunião de planejamento.' },
            { start: 4, end: 9, text: 'O bug do login com Google ainda está aberto.' },
            { start: 9, end: 14, text: 'Eu corrijo a autenticação até quarta-feira.' },
            {
              start: 14,
              end: 19,
              text: 'A cobertura de testes do checkout está em quarenta por cento.'
            },
            { start: 19, end: 24, text: 'Vamos contratar mais uma pessoa para o time de dados.' }
          ])
        },
        { whisperIdleTimeoutMs: 100, embedding: {} }
      )
      const meeting = await importIndexed(t)
      const transcript = t.engine.getMeeting(meeting.id)!.finalTranscript

      const [best] = await t.engine.hybridSearch('quem vai arrumar o erro de login?')

      expect(best.byMeaning).toBe(true)
      expect([transcript[1].id, transcript[2].id]).toContain(
        best.match.source === 'segment' && best.match.segmentId
      )
    }
  )
  if (!embeddingModels) test.skip(`real embedding model: ${missingEmbeddingModelMessage}`)
})
