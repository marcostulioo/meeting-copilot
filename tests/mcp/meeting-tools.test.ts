import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  estimateTokens,
  openMeetingReader,
  renderCopyableText,
  renderMeetingMarkdown,
  type MeetingReader
} from '../../src/engine'
import { createMeetingsMcpServer, MAX_ANSWER_TOKENS } from '../../src/mcp/server'
import { writeMeetings, type FixtureMeeting } from '../support/meeting-database'

// The MCP server's tools, driven by a real MCP client over an in-memory transport, against a
// database written as the app stores Meetings.

let client: Client | undefined
let reader: MeetingReader | undefined
const dirs: string[] = []
afterEach(async () => {
  await client?.close()
  client = undefined
  reader?.close()
  reader = undefined
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function connect(dataDir: string): Promise<Client> {
  dirs.push(dataDir)
  reader = openMeetingReader(dataDir)
  const server = createMeetingsMcpServer(reader)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  client = new Client({ name: 'test-assistant', version: '1.0.0' })
  await client.connect(clientTransport)
  return client
}

const connectWith = async (meetings: FixtureMeeting[]): Promise<Client> =>
  connect(await writeMeetings(meetings))

interface ToolAnswer {
  text: string
  isError: boolean
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> {
  const result = await client!.callTool({ name, arguments: args })
  const content = result.content as { type: string; text?: string }[]
  return {
    text: content.map((block) => block.text ?? '').join(''),
    isError: result.isError === true
  }
}

const callJson = async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
  const answer = await call(name, args)
  expect(answer.isError, answer.text).toBe(false)
  return JSON.parse(answer.text) as T
}

const at = (day: number, hour = 10, minute = 0): Date => new Date(2026, 11, day, hour, minute)
/** How the answers write a Meeting's date: this Mac's local time, with its UTC offset. */
const localDate = (day: number, hour = 10, minute = 0): unknown =>
  expect.stringMatching(
    new RegExp(`^2026-12-${pad(day)}T${pad(hour)}:${pad(minute)}:00[+-]\\d\\d:\\d\\d$`)
  )
const pad = (n: number): string => String(n).padStart(2, '0')

/** A Meeting whose Final Transcript says `text` in each of `count` Segments. */
const repeating = (id: string, createdAt: Date, count: number, text: string): FixtureMeeting => ({
  id,
  title: 'Workshop',
  createdAt,
  segments: Array.from({ length: count }, (_, i) => ({
    speaker: `Speaker ${(i % 3) + 1}`,
    startMs: i * 5_000,
    text: `${text} (${i})`
  }))
})

const planning: FixtureMeeting = {
  id: 'planning',
  title: 'Planejamento do trimestre',
  createdAt: at(14),
  durationMs: 1_800_000,
  segments: [
    { speaker: 'Speaker 1', startMs: 0, text: 'Bom dia a todos.' },
    { speaker: 'Speaker 2', startMs: 4_000, text: 'Precisamos fechar o orçamento do trimestre.' },
    { speaker: 'Speaker 1', startMs: 64_000, text: 'A Ana prepara a planilha até sexta.' }
  ],
  speakerNames: { 'Speaker 1': 'Bruno' },
  summary: {
    decisions: [{ text: 'Fechar o orçamento em dezembro', evidence: [1] }],
    actionItems: [
      { text: 'Preparar a planilha', owner: 'Ana', dueDate: 'sexta', evidence: [2] },
      { text: 'Revisar contratos', owner: 'João', dueDate: null, evidence: [1] }
    ]
  },
  userNotes: 'Ligar para o fornecedor'
}

const retro: FixtureMeeting = {
  id: 'retro',
  title: 'Retrospectiva',
  createdAt: at(20),
  durationMs: 900_000,
  segments: [{ speaker: null, startMs: 0, text: 'O deploy de sexta atrasou o orçamento.' }],
  summary: {
    actionItems: [
      { text: 'Automatizar o deploy', owner: 'ana paula', dueDate: '2026-12-31', evidence: [0] },
      { text: 'Escrever o postmortem', owner: null, dueDate: null, evidence: [0], done: true }
    ]
  }
}

const oneOnOne: FixtureMeeting = {
  id: 'one-on-one',
  title: null,
  createdAt: at(22),
  stage: 'transcribing'
}

describe('the MCP server', () => {
  test('offers three read-only tools, each saying what it does', async () => {
    await connectWith([])

    const { tools } = await client!.listTools()

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'get_meeting',
      'list_action_items',
      'search_meetings'
    ])
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(40)
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false })
    }
    expect(client!.getInstructions()).toMatch(/read-only/i)
    expect(client!.getInstructions()).toContain('meetingcopilot://meeting/<id>?t=42')
  })

  describe('search_meetings', () => {
    test('finds Meetings by words in their transcript, title or notes, with excerpts', async () => {
      await connectWith([planning, retro, oneOnOne])

      const answer = await callJson<{ meetings: unknown[]; more: boolean }>('search_meetings', {
        query: 'orcamento'
      })

      expect(answer.more).toBe(false)
      expect(answer.meetings).toEqual([
        {
          id: 'planning',
          title: 'Planejamento do trimestre',
          date: localDate(14),
          durationMinutes: 30,
          stage: 'ready',
          link: 'meetingcopilot://meeting/planning',
          matches: [
            {
              in: 'transcript',
              at: '0:04',
              link: 'meetingcopilot://meeting/planning?t=4',
              excerpt: expect.stringContaining('**orçamento**')
            }
          ]
        },
        {
          id: 'retro',
          title: 'Retrospectiva',
          date: localDate(20),
          durationMinutes: 15,
          stage: 'ready',
          link: 'meetingcopilot://meeting/retro',
          matches: [
            {
              in: 'transcript',
              at: '0:00',
              link: 'meetingcopilot://meeting/retro?t=0',
              excerpt: expect.stringContaining('**orçamento**')
            }
          ]
        }
      ])

      const byTitle = await callJson<{ meetings: { id: string; matches: unknown[] }[] }>(
        'search_meetings',
        { query: 'retrospectiva' }
      )
      expect(byTitle.meetings).toEqual([
        expect.objectContaining({
          id: 'retro',
          matches: [{ in: 'title', excerpt: '**Retrospectiva**' }]
        })
      ])
      const byNotes = await callJson<{ meetings: { id: string; matches: unknown[] }[] }>(
        'search_meetings',
        { query: 'fornecedor' }
      )
      expect(byNotes.meetings[0]).toMatchObject({
        id: 'planning',
        matches: [{ in: 'user notes', excerpt: 'Ligar para o **fornecedor**' }]
      })
    })

    test('without words, lists the most recent Meetings first', async () => {
      await connectWith([planning, retro, oneOnOne])

      const answer = await callJson<{ meetings: { id: string; title: string | null }[] }>(
        'search_meetings'
      )

      expect(answer.meetings.map((m) => m.id)).toEqual(['one-on-one', 'retro', 'planning'])
      expect(answer.meetings[0]).toEqual({
        id: 'one-on-one',
        title: null,
        date: localDate(22),
        durationMinutes: null,
        stage: 'transcribing',
        link: 'meetingcopilot://meeting/one-on-one'
      })
    })

    test('keeps the Meetings between two dates, both included', async () => {
      await connectWith([planning, retro, oneOnOne])

      const listed = await callJson<{ meetings: { id: string }[] }>('search_meetings', {
        since: '2026-12-20',
        until: '2026-12-20'
      })
      expect(listed.meetings.map((m) => m.id)).toEqual(['retro'])

      const found = await callJson<{ meetings: { id: string }[] }>('search_meetings', {
        query: 'orçamento',
        until: '2026-12-19'
      })
      expect(found.meetings.map((m) => m.id)).toEqual(['planning'])
    })

    test('gives at most `limit` Meetings and a few matches each, and says there are more', async () => {
      const many: FixtureMeeting[] = Array.from({ length: 6 }, (_, i) => ({
        id: `m${i}`,
        title: `Sync ${i}`,
        createdAt: at(i + 1),
        segments: Array.from({ length: 5 }, (_, j) => ({
          speaker: null,
          startMs: j * 1_000,
          text: `Falamos do orçamento pela vez ${j}.`
        }))
      }))
      await connectWith(many)

      const answer = await callJson<{ meetings: { matches: unknown[] }[]; more: boolean }>(
        'search_meetings',
        { query: 'orçamento', limit: 2 }
      )

      expect(answer.meetings).toHaveLength(2)
      expect(answer.more).toBe(true)
      for (const meeting of answer.meetings) expect(meeting.matches).toHaveLength(3)

      const listed = await callJson<{ meetings: unknown[]; more: boolean }>('search_meetings', {
        limit: 6
      })
      expect(listed).toMatchObject({ more: false })
      expect(listed.meetings).toHaveLength(6)
    })

    test('refuses arguments out of bounds', async () => {
      await connectWith([planning])

      expect((await call('search_meetings', { limit: 500 })).isError).toBe(true)
      expect((await call('search_meetings', { query: 'x'.repeat(201) })).isError).toBe(true)
      expect((await call('search_meetings', { since: 'last week' })).isError).toBe(true)
      expect((await call('search_meetings', { since: '2026-13-45' })).isError).toBe(true)
      expect((await call('list_action_items', { until: '2026-02-30' })).isError).toBe(true)
    })

    test('refuses a date range that ends before it starts', async () => {
      await connectWith([planning])

      for (const tool of ['search_meetings', 'list_action_items']) {
        const answer = await call(tool, { since: '2026-12-20', until: '2026-12-01' })
        expect(answer).toMatchObject({ isError: true })
        expect(answer.text).toMatch(/since \(2026-12-20\) is after until \(2026-12-01\)/)
      }
    })

    test('writes dates in local time, so they agree with the date filters', async () => {
      // Late on the 20th here: in UTC it may already be the 21st.
      await connectWith([{ ...retro, createdAt: at(20, 23, 30) }])

      const answer = await callJson<{ meetings: { date: string }[] }>('search_meetings', {
        since: '2026-12-20',
        until: '2026-12-20'
      })

      expect(answer.meetings.map((m) => m.date)).toEqual([localDate(20, 23, 30)])
      expect(new Date(answer.meetings[0].date).getTime()).toBe(at(20, 23, 30).getTime())
    })

    test('finds a Meeting in the date range even when an older one matches many times', async () => {
      await connectWith([repeating('chatty', at(2), 120, 'O orçamento, de novo'), retro])

      const answer = await callJson<{ meetings: { id: string }[]; more: boolean }>(
        'search_meetings',
        { query: 'orçamento', since: '2026-12-15' }
      )

      expect(answer).toMatchObject({ meetings: [{ id: 'retro' }], more: false })
    })

    test('says there may be more when the words match too many times to read them all', async () => {
      await connectWith([repeating('chatty', at(2), 2_100, 'O orçamento, de novo')])

      const answer = await callJson<{ meetings: { id: string }[]; more: boolean }>(
        'search_meetings',
        { query: 'orçamento' }
      )

      expect(answer).toMatchObject({ meetings: [{ id: 'chatty' }], more: true })
    })
  })

  describe('get_meeting', () => {
    test('gives the whole Meeting in the shared export format', async () => {
      await connectWith([planning])

      const answer = await call('get_meeting', { meetingId: 'planning' })

      expect(answer.isError).toBe(false)
      expect(answer.text).toBe(renderMeetingMarkdown(reader!.getMeeting('planning')!).markdown)
      expect(answer.text).toContain('Bruno')
      expect(answer.text).toContain('Ligar para o fornecedor')
    })

    test('gives the Summary or the Final Transcript alone', async () => {
      await connectWith([planning])
      const meeting = reader!.getMeeting('planning')!

      // With links to the moments, unlike the text the User copies for a chat or an email.
      expect((await call('get_meeting', { meetingId: 'planning', part: 'summary' })).text).toBe(
        renderCopyableText(meeting, 'summary', { links: true })
      )
      expect((await call('get_meeting', { meetingId: 'planning', part: 'transcript' })).text).toBe(
        renderCopyableText(meeting, 'transcript', { links: true })
      )
      expect(renderCopyableText(meeting, 'transcript', { links: true })).toContain(
        '](meetingcopilot://meeting/planning?t=0) '
      )
    })

    test('shows "Me" as the name the User gave in Settings', async () => {
      const call1on1: FixtureMeeting = {
        id: 'call',
        title: 'Conversa',
        createdAt: at(15),
        segments: [
          { speaker: 'Me', startMs: 0, text: 'Eu mando o relatório.' },
          { speaker: 'Others', startMs: 3_000, text: 'Combinado.' }
        ]
      }
      await connect(await writeMeetings([call1on1], undefined, { userName: 'Marcos' }))

      const whole = (await call('get_meeting', { meetingId: 'call' })).text
      const transcript = (await call('get_meeting', { meetingId: 'call', part: 'transcript' })).text

      expect(whole).toContain('speakers: ["Marcos", "Others"]')
      expect(whole).toContain('_"Marcos" is the User, who recorded the Meeting._')
      expect(whole).toContain(
        '[0:00](meetingcopilot://meeting/call?t=0) Marcos: Eu mando o relatório.'
      )
      expect(transcript).toContain('Marcos: Eu mando o relatório.')
      expect(`${whole}${transcript}`).not.toMatch(/\bMe\b/)
    })

    test('lists the participants the User added, and suggests no names', async () => {
      const call1on1: FixtureMeeting = {
        id: 'call',
        title: 'Conversa',
        createdAt: at(15),
        segments: [{ speaker: 'Speaker 1', startMs: 0, text: 'Aqui é o Bruno.' }],
        participants: ['Ana', 'Bruno']
      }
      await connect(await writeMeetings([call1on1]))

      const whole = (await call('get_meeting', { meetingId: 'call' })).text

      expect(whole).toContain('participants: ["Ana", "Bruno"]')
      expect(whole).not.toContain('suggest')
    })

    test('says when the Meeting is not ready yet', async () => {
      await connectWith([oneOnOne])

      const answer = await call('get_meeting', { meetingId: 'one-on-one' })

      expect(answer.isError).toBe(false)
      expect(answer.text).toMatch(/^_This Meeting is still transcribing/)
      expect(answer.text).toContain('# Untitled Meeting')
    })

    test('shortens a long Meeting to fit one answer, saying how to read it all', async () => {
      await connectWith([repeating('long', at(10), 2_000, 'Frase do workshop sobre arquitetura')])
      const whole = renderMeetingMarkdown(reader!.getMeeting('long')!).markdown
      expect(estimateTokens(whole)).toBeGreaterThan(2 * MAX_ANSWER_TOKENS)

      const { text, isError } = await call('get_meeting', { meetingId: 'long' })

      expect(isError).toBe(false)
      expect(estimateTokens(text)).toBeLessThanOrEqual(MAX_ANSWER_TOKENS)
      expect(text).toContain('# Workshop')
      expect(text).toContain('Frase do workshop sobre arquitetura (0)')
      expect(text).not.toContain('(1999)')
      expect(text).toMatch(/part="transcript"/)
    })

    test('reads a long Final Transcript in pages, each saying where the next one starts', async () => {
      await connectWith([repeating('long', at(10), 2_000, 'Frase do workshop sobre arquitetura')])
      const whole = renderCopyableText(reader!.getMeeting('long')!, 'transcript', { links: true })

      let read = ''
      let offset = 0
      for (let page = 0; page < 20; page++) {
        const args = { meetingId: 'long', part: 'transcript', offset }
        const { text, isError } = await call('get_meeting', args)
        expect(isError).toBe(false)
        expect(estimateTokens(text)).toBeLessThanOrEqual(MAX_ANSWER_TOKENS + 60)
        const next = /offset=(\d+)/.exec(text.slice(-300))
        if (!next) {
          read += text
          break
        }
        read += text.slice(0, text.lastIndexOf('\n\n_[Page'))
        offset = Number(next[1])
      }
      expect(offset).toBeGreaterThan(0)
      expect(read).toBe(whole)
    })

    test('says what is wrong for an unknown Meeting, a missing Summary or an offset past the end', async () => {
      await connectWith([planning, oneOnOne])

      const unknown = await call('get_meeting', { meetingId: 'nope' })
      expect(unknown).toMatchObject({ isError: true })
      expect(unknown.text).toMatch(/No Meeting with ID "nope".*search_meetings/)

      const noSummary = await call('get_meeting', { meetingId: 'one-on-one', part: 'summary' })
      expect(noSummary).toMatchObject({ isError: true })
      expect(noSummary.text).toMatch(/no Summary/)

      const past = await call('get_meeting', {
        meetingId: 'planning',
        part: 'transcript',
        offset: 1_000_000
      })
      expect(past).toMatchObject({ isError: true })
      expect(past.text).toMatch(/past the end/)

      const pagedWhole = await call('get_meeting', { meetingId: 'planning', offset: 10 })
      expect(pagedWhole).toMatchObject({ isError: true })
      expect(pagedWhole.text).toMatch(/part "transcript" or "summary"/)
    })
  })

  describe('list_action_items', () => {
    test('lists every Action Item, newest Meeting first, with its Meeting', async () => {
      await connectWith([planning, retro])

      const answer = await callJson<{ actionItems: unknown[]; total: number; more: boolean }>(
        'list_action_items'
      )

      expect(answer).toMatchObject({ total: 4, more: false })
      expect(answer.actionItems).toEqual([
        {
          text: 'Automatizar o deploy',
          owner: 'ana paula',
          due: '2026-12-31',
          done: false,
          meeting: {
            id: 'retro',
            title: 'Retrospectiva',
            date: localDate(20),
            link: 'meetingcopilot://meeting/retro'
          }
        },
        {
          text: 'Escrever o postmortem',
          owner: null,
          due: null,
          done: true,
          meeting: {
            id: 'retro',
            title: 'Retrospectiva',
            date: localDate(20),
            link: 'meetingcopilot://meeting/retro'
          }
        },
        {
          text: 'Preparar a planilha',
          owner: 'Ana',
          due: 'sexta',
          done: false,
          meeting: {
            id: 'planning',
            title: 'Planejamento do trimestre',
            date: localDate(14),
            link: 'meetingcopilot://meeting/planning'
          }
        },
        {
          text: 'Revisar contratos',
          owner: 'João',
          due: null,
          done: false,
          meeting: {
            id: 'planning',
            title: 'Planejamento do trimestre',
            date: localDate(14),
            link: 'meetingcopilot://meeting/planning'
          }
        }
      ])
    })

    test('filters by owner and due date, ignoring accents and case', async () => {
      await connectWith([planning, retro])
      const texts = async (args: Record<string, unknown>): Promise<string[]> =>
        (
          await callJson<{ actionItems: { text: string }[] }>('list_action_items', args)
        ).actionItems.map((item) => item.text)

      expect(await texts({ owner: 'ANA' })).toEqual(['Automatizar o deploy', 'Preparar a planilha'])
      expect(await texts({ owner: 'joao' })).toEqual(['Revisar contratos'])
      expect(await texts({ due: 'Sexta' })).toEqual(['Preparar a planilha'])
      expect(await texts({ due: '2026-12' })).toEqual(['Automatizar o deploy'])
      expect(await texts({ owner: 'ana', since: '2026-12-15' })).toEqual(['Automatizar o deploy'])
    })

    test('keeps the open Action Items, or the done ones, with status', async () => {
      await connectWith([planning, retro])
      const texts = async (args: Record<string, unknown>): Promise<string[]> =>
        (
          await callJson<{ actionItems: { text: string }[] }>('list_action_items', args)
        ).actionItems.map((item) => item.text)

      expect(await texts({ status: 'open' })).toEqual([
        'Automatizar o deploy',
        'Preparar a planilha',
        'Revisar contratos'
      ])
      expect(await texts({ status: 'done' })).toEqual(['Escrever o postmortem'])
      expect(await texts({ status: 'open', owner: 'ana', since: '2026-12-15' })).toEqual([
        'Automatizar o deploy'
      ])
      expect((await call('list_action_items', { status: 'finished' })).isError).toBe(true)
    })

    test('get_meeting writes checked Action Items as [x] and open ones as [ ]', async () => {
      await connectWith([retro])

      const { text } = await call('get_meeting', { meetingId: 'retro', part: 'summary' })

      expect(text).toContain('- [ ] Automatizar o deploy')
      expect(text).toContain('- [x] Escrever o postmortem')
    })

    test('gives at most `limit` Action Items and says how many there are', async () => {
      await connectWith([planning, retro])

      const answer = await callJson<{ actionItems: unknown[]; total: number; more: boolean }>(
        'list_action_items',
        { limit: 1 }
      )

      expect(answer).toMatchObject({ total: 4, more: true })
      expect(answer.actionItems).toHaveLength(1)
    })

    test('keeps the answer under the size bound when the items are long', async () => {
      const wordy: FixtureMeeting = {
        id: 'wordy',
        title: 'Wordy',
        createdAt: at(3),
        segments: [{ speaker: null, startMs: 0, text: 'Muita coisa.' }],
        summary: {
          actionItems: Array.from({ length: 200 }, (_, i) => ({
            text: `${i} ${'detalhe '.repeat(60)}`,
            evidence: [0]
          }))
        }
      }
      await connectWith([wordy])

      const answer = await call('list_action_items', { limit: 200 })
      const parsed = JSON.parse(answer.text) as {
        actionItems: unknown[]
        total: number
        more: boolean
      }

      expect(estimateTokens(answer.text)).toBeLessThanOrEqual(MAX_ANSWER_TOKENS)
      expect(parsed.total).toBe(200)
      expect(parsed.more).toBe(true)
      expect(parsed.actionItems.length).toBeGreaterThan(10)
      expect(parsed.actionItems.length).toBeLessThan(200)
    })
  })

  describe('Folders', () => {
    const inClients = (meeting: FixtureMeeting): FixtureMeeting => ({
      ...meeting,
      folder: 'Clients'
    })
    const ids = async (tool: string, args: Record<string, unknown>): Promise<string[]> => {
      const answer = await callJson<{
        meetings?: { id: string }[]
        actionItems?: { text: string }[]
      }>(tool, args)
      return answer.meetings?.map((m) => m.id) ?? answer.actionItems!.map((item) => item.text)
    }

    test('search_meetings names the Folder of each Meeting in one', async () => {
      await connectWith([inClients(planning), retro])

      const listed = await callJson<{ meetings: Record<string, unknown>[] }>('search_meetings')
      expect(listed.meetings).toEqual([
        expect.not.objectContaining({ folder: expect.anything() }),
        expect.objectContaining({ id: 'planning', folder: 'Clients' })
      ])
      const found = await callJson<{ meetings: Record<string, unknown>[] }>('search_meetings', {
        query: 'orçamento'
      })
      expect(found.meetings[0]).toMatchObject({ id: 'planning', folder: 'Clients' })
    })

    test('search_meetings keeps the Meetings of one Folder, its name in any case', async () => {
      await connectWith([inClients(planning), retro, { ...oneOnOne, folder: 'Team' }])

      expect(await ids('search_meetings', { folder: 'clients' })).toEqual(['planning'])
      expect(await ids('search_meetings', { folder: ' TEAM ' })).toEqual(['one-on-one'])
      expect(await ids('search_meetings', { query: 'orçamento', folder: 'Clients' })).toEqual([
        'planning'
      ])
      expect(
        await ids('search_meetings', { query: 'orçamento', folder: 'Clients', since: '2026-12-15' })
      ).toEqual([])
    })

    test('search_meetings keeps the Meetings in no Folder', async () => {
      await connectWith([inClients(planning), retro, oneOnOne])

      expect(await ids('search_meetings', { noFolder: true })).toEqual(['one-on-one', 'retro'])
      expect(await ids('search_meetings', { query: 'orçamento', noFolder: true })).toEqual([
        'retro'
      ])
      expect(await ids('search_meetings', { noFolder: false })).toEqual([
        'one-on-one',
        'retro',
        'planning'
      ])
    })

    test("search_meetings finds a Folder's Meeting even when others match many times", async () => {
      await connectWith([
        repeating('chatty', at(2), 2_100, 'O orçamento, de novo'),
        inClients(retro)
      ])

      const answer = await callJson<{ meetings: { id: string }[]; more: boolean }>(
        'search_meetings',
        { query: 'orçamento', folder: 'Clients' }
      )

      expect(answer).toMatchObject({ meetings: [{ id: 'retro' }], more: false })
    })

    test('says which Folders there are when the one asked for does not exist', async () => {
      await connectWith([inClients(planning), { ...retro, folder: 'Team' }])

      for (const tool of ['search_meetings', 'list_action_items']) {
        const answer = await call(tool, { folder: 'Clientes' })
        expect(answer).toMatchObject({ isError: true })
        expect(answer.text).toMatch(
          /No Folder named "Clientes"\. The Folders are: "Clients", "Team"/
        )
      }
    })

    test('says when there are no Folders, and lists only so many', async () => {
      await connectWith([planning])
      expect((await call('search_meetings', { folder: 'Clients' })).text).toMatch(
        /No Folder named "Clients"\. There are no Folders yet\./
      )
      await client!.close()
      reader!.close()

      const many = Array.from({ length: 52 }, (_, i) => ({
        ...planning,
        id: `m${i}`,
        folder: `Folder ${String(i).padStart(2, '0')}`
      }))
      await connectWith(many)
      const answer = await call('search_meetings', { folder: 'Clients' })
      expect(answer.text).toContain('"Folder 49" and 2 more.')
      expect(answer.text).not.toContain('Folder 50')
    })

    test('refuses a Folder name and noFolder together', async () => {
      await connectWith([inClients(planning)])

      for (const tool of ['search_meetings', 'list_action_items']) {
        const answer = await call(tool, { folder: 'Clients', noFolder: true })
        expect(answer).toMatchObject({ isError: true })
        expect(answer.text).toMatch(/either folder or noFolder/)
      }
      expect((await call('search_meetings', { folder: 'x'.repeat(201) })).isError).toBe(true)
    })

    test('get_meeting names the Folder in the front matter', async () => {
      await connectWith([inClients(planning)])

      const answer = await call('get_meeting', { meetingId: 'planning' })

      expect(answer.text).toContain('\nfolder: "Clients"\n')
    })

    test('list_action_items keeps the items of one Folder, or of none, naming the Folder', async () => {
      await connectWith([inClients(planning), retro])

      expect(await ids('list_action_items', { folder: 'CLIENTS' })).toEqual([
        'Preparar a planilha',
        'Revisar contratos'
      ])
      expect(await ids('list_action_items', { noFolder: true, owner: 'ana' })).toEqual([
        'Automatizar o deploy'
      ])
      const answer = await callJson<{ actionItems: { meeting: Record<string, unknown> }[] }>(
        'list_action_items'
      )
      expect(answer.actionItems.map((item) => item.meeting.folder)).toEqual([
        undefined,
        undefined,
        'Clients',
        'Clients'
      ])
    })
  })

  describe('Meetings in the Trash', () => {
    const trashed = (meeting: FixtureMeeting): FixtureMeeting => ({
      ...meeting,
      trashedAt: at(25)
    })

    test('search_meetings never lists or finds them, in any Folder', async () => {
      await connectWith([trashed({ ...planning, folder: 'Clients' }), retro])

      const listed = await callJson<{ meetings: { id: string }[] }>('search_meetings')
      expect(listed.meetings.map((m) => m.id)).toEqual(['retro'])
      for (const query of ['orçamento', 'planejamento', 'fornecedor']) {
        const found = await callJson<{ meetings: { id: string }[] }>('search_meetings', { query })
        expect(found.meetings.map((m) => m.id)).not.toContain('planning')
      }
      // Its Folder is still there, but holds nothing an assistant can read.
      const inClients = await callJson<{ meetings: unknown[] }>('search_meetings', {
        folder: 'Clients'
      })
      expect(inClients.meetings).toEqual([])
    })

    test('list_action_items leaves their Action Items out', async () => {
      await connectWith([trashed(planning), retro])

      const answer = await callJson<{ actionItems: { text: string }[]; total: number }>(
        'list_action_items'
      )

      expect(answer.total).toBe(2)
      expect(answer.actionItems.map((item) => item.text)).toEqual([
        'Automatizar o deploy',
        'Escrever o postmortem'
      ])
    })

    test('get_meeting says the Meeting is in the Trash, not that it does not exist', async () => {
      await connectWith([trashed(planning), retro])

      const answer = await call('get_meeting', { meetingId: 'planning' })

      expect(answer.isError).toBe(true)
      expect(answer.text).toMatch(/"planning" is in the Trash.*restore it in Meeting Copilot/)
      expect(answer.text).not.toMatch(/Bom dia|orçamento/)
    })
  })

  test('every tool explains that the app has no Meetings yet', async () => {
    await connect(await mkdtemp(join(tmpdir(), 'meeting-copilot-empty-')))

    for (const [name, args] of [
      ['search_meetings', {}],
      ['get_meeting', { meetingId: 'x' }],
      ['list_action_items', {}]
    ] as const) {
      const answer = await call(name, args)
      expect(answer.isError).toBe(true)
      expect(answer.text).toMatch(/No Meetings yet/)
    }
  })
})
