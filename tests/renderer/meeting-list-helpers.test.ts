import { afterEach, describe, expect, test } from 'vitest'
import { groupByDay, rowDate } from '../../src/renderer/src/day-groups'
import { fitPanes, PANES, resizePane } from '../../src/renderer/src/pane-widths'

/** A Meeting created at this local time. */
const at = (...parts: [number, number, number, number?, number?]) => ({
  createdAt: new Date(parts[0], parts[1], parts[2], parts[3] ?? 9, parts[4] ?? 0).toISOString()
})
const labels = (groups: { label: string; meetings: unknown[] }[]) =>
  groups.map((g) => [g.label, g.meetings.length])

describe('grouping the Meeting list by day', () => {
  const now = new Date(2026, 11, 28, 15, 0) // Monday 28 December 2026, local time

  test('Today, Yesterday, This week (the five days before), then each month, newest first', () => {
    const meetings = [
      at(2026, 11, 28, 14),
      at(2026, 11, 28, 0, 5),
      at(2026, 11, 27, 23, 55),
      at(2026, 11, 26),
      at(2026, 11, 22),
      at(2026, 11, 21, 23, 59),
      at(2026, 11, 1),
      at(2026, 10, 30),
      at(2025, 11, 31)
    ]

    expect(labels(groupByDay(meetings, now, 'en-US'))).toEqual([
      ['Today', 2],
      ['Yesterday', 1],
      ['This week', 2],
      ['December 2026', 2],
      ['November 2026', 1],
      ['December 2025', 1]
    ])
  })

  test('keeps the order it was given within a group, and has no empty groups', () => {
    const late = at(2026, 11, 28, 14)
    const early = at(2026, 11, 28, 8)
    expect(groupByDay([late, early], now, 'en-US')).toEqual([
      { kind: 'today', label: 'Today', meetings: [late, early] }
    ])
    expect(groupByDay([], now, 'en-US')).toEqual([])
  })

  test('capitalizes a month written in lowercase, as a heading', () => {
    expect(labels(groupByDay([at(2026, 10, 3)], now, 'pt-BR'))).toEqual([['Novembro de 2026', 1]])
  })

  test('a Meeting stamped in the future (another clock) counts as today', () => {
    expect(labels(groupByDay([at(2026, 11, 29)], now, 'en-US'))).toEqual([['Today', 1]])
  })

  describe('in another time zone', () => {
    const zone = process.env.TZ
    afterEach(() => {
      process.env.TZ = zone
    })

    test('uses the local day, not the UTC one', () => {
      process.env.TZ = 'America/Sao_Paulo'
      // 01:30 UTC on the 28th is still 22:30 on the 27th in São Paulo.
      const meeting = { createdAt: '2026-12-28T01:30:00.000Z' }
      const evening = new Date('2026-12-28T20:00:00.000Z')

      expect(labels(groupByDay([meeting], evening, 'en-US'))).toEqual([['Yesterday', 1]])
    })
  })

  test('says when a Meeting was the way its group needs: time, weekday or day', () => {
    const iso = new Date(2026, 11, 25, 21, 6).toISOString()
    expect(rowDate(iso, 'today', 'en-US')).toBe('9:06 PM')
    expect(rowDate(iso, 'week', 'en-US')).toBe('Fri')
    expect(rowDate(iso, 'month', 'en-US')).toBe('Dec 25')
  })
})

describe('pane widths', () => {
  const wide = 1600

  test('keep the widths asked for when the window has room', () => {
    expect(fitPanes({ sidebar: 250, list: 320 }, wide)).toEqual({ sidebar: 250, list: 320 })
  })

  test('stay within each pane’s minimum and maximum', () => {
    expect(fitPanes({ sidebar: 10, list: 9999 }, wide)).toEqual({
      sidebar: PANES.sidebar.min,
      list: PANES.list.max
    })
  })

  test('in a narrow window, the list gives way first, then the sidebar, so the detail stays readable', () => {
    const asked = { sidebar: 300, list: 400 }
    const fit = (width: number) => fitPanes(asked, width)

    expect(fit(1000)).toEqual({ sidebar: 300, list: 1000 - 300 - PANES.detailMin })
    expect(fit(PANES.sidebar.min + PANES.list.min + PANES.detailMin + 20)).toEqual({
      sidebar: PANES.sidebar.min + 20,
      list: PANES.list.min
    })
    expect(fit(500)).toEqual({ sidebar: PANES.sidebar.min, list: PANES.list.min })
  })

  test('resizing one pane leaves the other as it is and keeps the detail’s minimum', () => {
    const widths = { sidebar: 220, list: 300 }
    expect(resizePane(widths, 'sidebar', 260, wide)).toEqual({ sidebar: 260, list: 300 })
    expect(resizePane(widths, 'list', 900, 1000)).toEqual({
      sidebar: 220,
      list: 1000 - 220 - PANES.detailMin
    })
    expect(resizePane(widths, 'list', 0, wide)).toEqual({ sidebar: 220, list: PANES.list.min })
  })
})
