import { describe, expect, test } from 'vitest'
import type { Folder, MeetingListItem, SearchHit } from '../../src/engine/types'
import {
  activeAfterKey,
  barSections,
  bestHitPerMeeting,
  matchesQuery,
  normalize,
  type BarCommand
} from '../../src/renderer/src/command-bar'

const hit = (meetingId: string, segmentId: number, extra: Partial<SearchHit> = {}): SearchHit => ({
  meetingId,
  meetingTitle: `Meeting ${meetingId}`,
  meetingCreatedAt: '2026-12-20T10:00:00.000Z',
  match: { source: 'segment', segmentId, startMs: segmentId * 1_000 },
  excerpt: [{ text: 'texto', matched: true }],
  ...extra
})

const listed = (id: string): MeetingListItem =>
  ({
    id,
    title: `Listed ${id}`,
    createdAt: '2026-12-20T10:00:00.000Z',
    stage: 'ready',
    source: 'recorded',
    durationMs: 60_000,
    folder: null,
    audioKeptAt: null,
    preview: null,
    speakers: []
  }) as unknown as MeetingListItem

const folder = (id: string, name: string): Folder => ({ id, name, meetingCount: 1 })
const command = (id: string, label: string): BarCommand => ({ id, label, run: () => {} })

describe('matching what the User types', () => {
  test('ignores case, accents and extra spaces', () => {
    expect(normalize('  Reunião   de  Equipe ')).toBe('reuniao de equipe')
    expect(matchesQuery('Reunião de equipe', 'REUNIAO')).toBe(true)
  })

  test('needs every word, in any order, and matches everything when nothing is typed', () => {
    expect(matchesQuery('New Folder', 'folder new')).toBe(true)
    expect(matchesQuery('New Folder', 'new trash')).toBe(false)
    expect(matchesQuery('New Folder', '   ')).toBe(true)
  })
})

describe('the search hits the command bar lists', () => {
  test('keeps the best hit of each Meeting, in the search order, up to the limit', () => {
    const hits = [hit('a', 1), hit('b', 2), hit('a', 3), hit('c', 4), hit('d', 5)]
    expect(bestHitPerMeeting(hits, 3).map((h) => [h.meetingId, h.match])).toEqual([
      ['a', hits[0].match],
      ['b', hits[1].match],
      ['c', hits[3].match]
    ])
  })
})

describe('the sections of the command bar', () => {
  const folders = [folder('f1', 'Engenharia'), folder('f2', 'Clientes')]
  const commands = [command('new-folder', 'New Folder'), command('settings', 'Settings…')]

  test('with nothing typed: the latest Meetings, every Folder and every command', () => {
    const meetings = Array.from({ length: 8 }, (_, i) => listed(`m${i}`))
    const sections = barSections({ query: '', hits: null, meetings, folders, commands })

    expect(sections.map((s) => [s.label, s.items.length])).toEqual([
      ['Meetings', 6],
      ['Folders', 2],
      ['Commands', 2]
    ])
    expect(sections[0].items[0]).toMatchObject({
      kind: 'meeting',
      meetingId: 'm0',
      title: 'Listed m0',
      match: null,
      byMeaning: false
    })
  })

  test('with a query: the hits (one per Meeting), and the Folders and commands that match', () => {
    const sections = barSections({
      query: 'eng',
      hits: [hit('a', 1, { byMeaning: true }), hit('a', 2)],
      meetings: [listed('m0')],
      folders,
      commands
    })

    expect(sections.map((s) => s.label)).toEqual(['Meetings', 'Folders'])
    expect(sections[0].items).toEqual([
      expect.objectContaining({ meetingId: 'a', byMeaning: true, match: hit('a', 1).match })
    ])
    expect(sections[1].items).toEqual([expect.objectContaining({ folder: folders[0] })])
  })

  test('with a query and no answer yet: no Meetings, rather than the latest ones', () => {
    const sections = barSections({
      query: 'settings',
      hits: null,
      meetings: [listed('m0')],
      folders,
      commands
    })
    expect(sections).toEqual([
      { label: 'Commands', items: [expect.objectContaining({ key: 'command:settings' })] }
    ])
  })
})

describe('moving through the rows', () => {
  const key = (k: string, metaKey = false) => ({ key: k, metaKey })

  test('Up and Down step and wrap; Cmd+Up and Cmd+Down go to the ends', () => {
    expect(activeAfterKey(0, 3, key('ArrowDown'))).toBe(1)
    expect(activeAfterKey(2, 3, key('ArrowDown'))).toBe(0)
    expect(activeAfterKey(0, 3, key('ArrowUp'))).toBe(2)
    expect(activeAfterKey(1, 3, key('ArrowDown', true))).toBe(2)
    expect(activeAfterKey(1, 3, key('ArrowUp', true))).toBe(0)
  })

  test('other keys, and no rows, move nothing', () => {
    expect(activeAfterKey(0, 3, key('a'))).toBeNull()
    expect(activeAfterKey(0, 0, key('ArrowDown'))).toBeNull()
  })
})
