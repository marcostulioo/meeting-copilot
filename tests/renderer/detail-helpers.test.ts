import { describe, expect, test } from 'vitest'
import type { Segment } from '../../src/engine/types'
import {
  DETAIL_TABS,
  rememberedTab,
  rememberTab,
  tabAfterKey,
  tabOfShortcut
} from '../../src/renderer/src/detail-tabs'
import { citedSegments, segmentsAt } from '../../src/renderer/src/evidence-jump'
import { folderChoice, folderMenu } from '../../src/renderer/src/meeting-actions'
import { groupTurns } from '../../src/renderer/src/transcript-turns'

const segment = (
  id: number,
  speaker: string | null,
  startMs: number,
  endMs = startMs + 3_000
): Segment => ({ id, channel: null, speaker, startMs, endMs, text: `s${id}` })

describe('grouping a Final Transcript into Turns', () => {
  test('consecutive Segments of one Speaker make one Turn, starting at its first Segment', () => {
    const turns = groupTurns([
      segment(1, 'Ana', 0),
      segment(2, 'Ana', 3_000),
      segment(3, 'Bruno', 6_000),
      segment(4, 'Ana', 9_000)
    ])

    expect(turns.map((t) => [t.speaker, t.startMs, t.segments.map((s) => s.id)])).toEqual([
      ['Ana', 0, [1, 2]],
      ['Bruno', 6_000, [3]],
      ['Ana', 9_000, [4]]
    ])
  })

  test('a long Turn is cut about every minute, so each paragraph keeps a useful time', () => {
    const turns = groupTurns([
      segment(1, 'Ana', 0),
      segment(2, 'Ana', 30_000),
      segment(3, 'Ana', 60_000),
      segment(4, 'Ana', 61_000)
    ])

    expect(turns.map((t) => t.segments.map((s) => s.id))).toEqual([
      [1, 2],
      [3, 4]
    ])
  })

  test('Segments with no known Speaker group together, apart from named ones', () => {
    const turns = groupTurns([
      segment(1, null, 0),
      segment(2, null, 1_000),
      segment(3, 'Ana', 2_000)
    ])

    expect(turns.map((t) => [t.speaker, t.segments.length])).toEqual([
      [null, 2],
      ['Ana', 1]
    ])
  })

  test('an empty transcript has no Turns', () => {
    expect(groupTurns([])).toEqual([])
  })
})

describe('where a jump lands in the Final Transcript', () => {
  const transcript = [
    segment(11, 'Ana', 0, 4_000),
    segment(12, 'Ana', 4_000, 8_000),
    segment(13, 'Bruno', 20_000, 24_000)
  ]

  test('cited Segments, in transcript order, without those the transcript no longer has', () => {
    expect(segmentsAt(transcript, { segmentIds: [13, 99, 11] })).toEqual([11, 13])
    expect(segmentsAt(transcript, { segmentIds: [99] })).toEqual([])
  })

  test('a time lands on the Segment being said then', () => {
    expect(segmentsAt(transcript, { atMs: 5_000 })).toEqual([12])
    expect(segmentsAt(transcript, { atMs: 4_000 })).toEqual([12])
  })

  test('a time in a silence lands on the Segment said just before it', () => {
    expect(segmentsAt(transcript, { atMs: 15_000 })).toEqual([12])
    expect(segmentsAt(transcript, { atMs: 99_000 })).toEqual([13])
  })

  test('a time before the first Segment lands on the first one', () => {
    expect(segmentsAt([segment(1, null, 5_000)], { atMs: 1_000 })).toEqual([1])
  })

  test('nothing to land on in an empty transcript', () => {
    expect(segmentsAt([], { atMs: 0 })).toEqual([])
  })

  test('the Segments a claim cites, as the transcript has them', () => {
    expect(citedSegments(transcript, [13, 11, 99]).map((s) => s.id)).toEqual([11, 13])
  })
})

describe('the detail tabs', () => {
  test('are Summary, Notes and Transcript, in that order', () => {
    expect(DETAIL_TABS).toEqual(['summary', 'notes', 'transcript'])
  })

  test('Cmd+1, Cmd+2 and Cmd+3 pick them; other keys and modifiers do not', () => {
    const key = (key: string, extra: Partial<KeyboardEvent> = {}) =>
      ({ key, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...extra }) as const

    expect(tabOfShortcut(key('1'))).toBe('summary')
    expect(tabOfShortcut(key('2'))).toBe('notes')
    expect(tabOfShortcut(key('3'))).toBe('transcript')
    expect(tabOfShortcut(key('4'))).toBeNull()
    expect(tabOfShortcut(key('1', { metaKey: false }))).toBeNull()
    expect(tabOfShortcut(key('1', { shiftKey: true }))).toBeNull()
    expect(tabOfShortcut(key('1', { altKey: true }))).toBeNull()
    expect(tabOfShortcut(key('1', { ctrlKey: true }))).toBeNull()
  })

  test('arrow keys move along the tab list and wrap; Home and End go to the ends', () => {
    expect(tabAfterKey('summary', 'ArrowRight')).toBe('notes')
    expect(tabAfterKey('transcript', 'ArrowRight')).toBe('summary')
    expect(tabAfterKey('summary', 'ArrowLeft')).toBe('transcript')
    expect(tabAfterKey('notes', 'Home')).toBe('summary')
    expect(tabAfterKey('notes', 'End')).toBe('transcript')
    expect(tabAfterKey('notes', 'Enter')).toBeNull()
  })

  test('the tab picked is remembered for the window, and anything else reads as Summary', () => {
    const storage = new Map<string, string>()
    const store = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v)
    }

    expect(rememberedTab(store)).toBe('summary')
    rememberTab(store, 'transcript')
    expect(rememberedTab(store)).toBe('transcript')
    storage.set('meeting-copilot.detail-tab', 'ribbon')
    expect(rememberedTab(store)).toBe('summary')
  })

  test('a storage that refuses (private mode, quota) is no failure', () => {
    const refusing = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      }
    }

    expect(rememberedTab(refusing)).toBe('summary')
    expect(() => rememberTab(refusing, 'notes')).not.toThrow()
  })
})

describe('the Folder menu of a Meeting', () => {
  const folders = [
    { id: 'f1', name: 'Clients', meetingCount: 1 },
    { id: 'f2', name: 'Team', meetingCount: 0 }
  ]

  test('lists No Folder, then each Folder, the current one checked', () => {
    expect(folderMenu(folders, 'f2')).toEqual([
      { id: 'move:', label: 'No Folder', checked: false },
      { type: 'separator' },
      { id: 'move:f1', label: 'Clients', checked: false },
      { id: 'move:f2', label: 'Team', checked: true }
    ])
    expect(folderMenu([], null)).toEqual([{ id: 'move:', label: 'No Folder', checked: true }])
  })

  test('reads the Folder chosen back from the menu answer', () => {
    expect(folderChoice('move:f1')).toEqual({ folderId: 'f1' })
    expect(folderChoice('move:')).toEqual({ folderId: null })
    expect(folderChoice('rename')).toBeNull()
    expect(folderChoice(null)).toBeNull()
  })
})
