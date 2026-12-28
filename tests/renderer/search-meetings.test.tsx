import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, aSegmentHit, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})
afterEach(() => vi.restoreAllMocks())

const planning = () =>
  aMeeting({
    title: 'Sprint planning',
    finalTranscript: [
      { id: 1, channel: null, speaker: null, startMs: 0, endMs: 4_000, text: 'Bom dia a todos.' },
      {
        id: 2,
        channel: null,
        speaker: null,
        startMs: 83_000,
        endMs: 88_000,
        text: 'Precisamos fechar o orçamento do trimestre.'
      }
    ]
  })

async function search(query: string): Promise<void> {
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search Meetings' }), query)
}

describe('searching Meetings', () => {
  test('shows each hit with its Meeting, time and the matched words in place of the list', async () => {
    const meeting = api.save(planning())
    api.save(aMeeting({ title: 'Retrospective' }))
    api.searchFinds('orça', [
      aSegmentHit(meeting, 2, [
        { text: 'Precisamos fechar o ', matched: false },
        { text: 'orçamento', matched: true },
        { text: ' do trimestre.', matched: false }
      ])
    ])
    render(<HistoryWindow />)
    await screen.findByRole('button', { name: /Retrospective/ })

    await search('orça')

    const results = await screen.findByRole('list', { name: 'Search results' })
    const [hit] = within(results).getAllByRole('listitem')
    expect(hit).toHaveTextContent('Sprint planning')
    expect(hit).toHaveTextContent('at 1:23')
    expect(hit).toHaveTextContent('Precisamos fechar o orçamento do trimestre.')
    expect(within(hit).getByText('orçamento').tagName).toBe('MARK')
    expect(screen.queryByRole('button', { name: /Retrospective/ })).not.toBeInTheDocument()
  })

  test('labels a hit on the title, and an untitled Meeting as such', async () => {
    const titled = api.save(aMeeting({ title: 'Orçamento 2027' }))
    const untitled = api.save(planning())
    api.searchFinds('orçamento', [
      {
        meetingId: titled.id,
        meetingTitle: titled.title,
        meetingCreatedAt: titled.createdAt,
        match: { source: 'title' },
        excerpt: [
          { text: 'Orçamento', matched: true },
          { text: ' 2027', matched: false }
        ]
      },
      { ...aSegmentHit(untitled, 2, [{ text: 'orçamento', matched: true }]), meetingTitle: null }
    ])
    render(<HistoryWindow />)

    await search('orçamento')

    const hits = within(await screen.findByRole('list', { name: 'Search results' })).getAllByRole(
      'listitem'
    )
    expect(hits[0]).toHaveTextContent('in the title')
    expect(hits[1]).toHaveTextContent('Untitled Meeting')
  })

  test('labels a hit on the User Notes, next to a title hit of the same Meeting', async () => {
    const meeting = api.save(
      aMeeting({ title: 'Orçamento 2027', userNotes: 'Revisar o orçamento.' })
    )
    api.searchFinds('orçamento', [
      {
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        meetingCreatedAt: meeting.createdAt,
        match: { source: 'title' },
        excerpt: [{ text: 'Orçamento 2027', matched: false }]
      },
      {
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        meetingCreatedAt: meeting.createdAt,
        match: { source: 'user-notes' },
        excerpt: [
          { text: 'Revisar o ', matched: false },
          { text: 'orçamento', matched: true },
          { text: '.', matched: false }
        ]
      }
    ])
    const consoleError = vi.spyOn(console, 'error')
    render(<HistoryWindow />)

    await search('orçamento')

    const hits = within(await screen.findByRole('list', { name: 'Search results' })).getAllByRole(
      'listitem'
    )
    expect(hits).toHaveLength(2)
    expect(hits[1]).toHaveTextContent('in the User Notes')
    expect(hits[1]).toHaveTextContent('Revisar o orçamento.')
    // Two hits of one Meeting are two distinct rows (no duplicate React keys).
    expect(consoleError).not.toHaveBeenCalled()
  })

  test('says so when nothing matches', async () => {
    api.save(planning())
    render(<HistoryWindow />)

    await search('kubernetes')

    expect(await screen.findByText('No Meetings match “kubernetes”.')).toBeInTheDocument()
  })

  test('opens the Meeting scrolled to the matching Segment, highlighted', async () => {
    const scrolled: Element[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this)
    })
    const meeting = api.save(planning())
    api.searchFinds('orça', [aSegmentHit(meeting, 2, [{ text: 'orçamento', matched: true }])])
    render(<HistoryWindow />)
    await search('orça')

    await userEvent.click(await screen.findByRole('button', { name: /at 1:23/ }))

    await screen.findByRole('heading', { name: 'Sprint planning' })
    expect(screen.getByRole('tab', { name: 'Transcript' })).toHaveAttribute('aria-selected', 'true')
    const segment = screen.getByText('Precisamos fechar o orçamento do trimestre.')
    expect(segment).toHaveAttribute('aria-current', 'true')
    await waitFor(() => expect(segment).toHaveFocus())
    expect(screen.getByText('Bom dia a todos.')).not.toHaveAttribute('aria-current')
    expect(scrolled).toEqual([segment])
  })

  test('opens the Meeting scrolled to the User Notes for a hit in them', async () => {
    const scrolled: Element[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this)
    })
    const meeting = api.save({ ...planning(), userNotes: 'Revisar o orçamento.' })
    api.searchFinds('orça', [
      {
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        meetingCreatedAt: meeting.createdAt,
        match: { source: 'user-notes' },
        excerpt: [{ text: 'Revisar o orçamento.', matched: true }]
      }
    ])
    render(<HistoryWindow />)
    await search('orça')

    await userEvent.click(await screen.findByRole('button', { name: /in the User Notes/ }))

    await screen.findByRole('heading', { name: 'Sprint planning' })
    expect(screen.getByRole('tab', { name: 'Notes' })).toHaveAttribute('aria-selected', 'true')
    expect(scrolled).toEqual([screen.getByRole('tabpanel', { name: 'Notes' })])

    // Clicking the same hit again, after scrolling away, scrolls back.
    await userEvent.click(screen.getByRole('button', { name: /in the User Notes/ }))
    expect(scrolled).toHaveLength(2)
    expect(screen.getByText('Precisamos fechar o orçamento do trimestre.')).not.toHaveAttribute(
      'aria-current'
    )
  })

  test('opening a title hit highlights no Segment', async () => {
    const meeting = api.save(planning())
    api.searchFinds('sprint', [
      {
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        meetingCreatedAt: meeting.createdAt,
        match: { source: 'title' },
        excerpt: [{ text: 'Sprint planning', matched: true }]
      }
    ])
    render(<HistoryWindow />)
    await search('sprint')

    await userEvent.click(await screen.findByRole('button', { name: /in the title/ }))

    await screen.findByRole('heading', { name: 'Sprint planning' })
    expect(screen.getByText('Bom dia a todos.')).not.toHaveAttribute('aria-current')
  })

  test('goes back to the list of Meetings when the search is cleared', async () => {
    api.save(planning())
    render(<HistoryWindow />)
    await search('kubernetes')
    await screen.findByText(/No Meetings match/)

    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search Meetings' }))

    expect(await screen.findByRole('button', { name: /Sprint planning/ })).toBeInTheDocument()
    expect(screen.queryByText(/No Meetings match/)).not.toBeInTheDocument()
  })

  test('shows the hits for what the User typed last', async () => {
    const meeting = api.save(planning())
    api.searchFinds('o', [aSegmentHit(meeting, 1, [{ text: 'Bom dia a todos.', matched: false }])])
    api.searchFinds('or', [aSegmentHit(meeting, 2, [{ text: 'orçamento', matched: true }])])
    const answers = api.holdSearchAnswers()
    render(<HistoryWindow />)
    await search('or')

    await act(async () => answers.release('or'))
    await act(async () => answers.release('o'))

    const results = await screen.findByRole('list', { name: 'Search results' })
    expect(within(results).getByRole('button')).toHaveTextContent('at 1:23')
  })

  test('refreshes the hits when a Meeting changes stage while searching', async () => {
    const meeting = api.save(planning())
    render(<HistoryWindow />)
    await search('orça')
    await screen.findByText('No Meetings match “orça”.')

    api.searchFinds('orça', [aSegmentHit(meeting, 2, [{ text: 'orçamento', matched: true }])])
    await act(async () =>
      api.emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: 'ready' })
    )

    expect(await screen.findByRole('button', { name: /at 1:23/ })).toBeInTheDocument()
  })

  test('shows why the search failed', async () => {
    api.save(planning())
    api.searchWillThrow(new Error('database is locked'))
    render(<HistoryWindow />)

    await search('orça')

    expect(await screen.findByText('Search failed: database is locked')).toBeInTheDocument()
  })

  test('keeps listening to the engine with one subscription while the User types', async () => {
    render(<HistoryWindow />)
    await screen.findByText(/No Meetings yet/)
    const subscriptionsBefore = api.subscriptionCount

    await search('orçamento')

    expect(api.subscriptionCount).toBe(subscriptionsBefore)
  })

  test('says which hits were found by meaning, without the words typed', async () => {
    const meeting = api.save(planning())
    api.searchFinds('quanto vamos gastar', [
      {
        ...aSegmentHit(meeting, 2, [
          { text: 'Precisamos fechar o orçamento do trimestre.', matched: false }
        ]),
        byMeaning: true
      }
    ])
    render(<HistoryWindow />)

    await search('quanto vamos gastar')

    const [hit] = within(await screen.findByRole('list', { name: 'Search results' })).getAllByRole(
      'listitem'
    )
    expect(hit).toHaveTextContent('at 1:23 · similar meaning')
    expect(within(hit).queryByRole('mark')).not.toBeInTheDocument()
  })
})
