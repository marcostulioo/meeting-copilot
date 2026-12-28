import { describe, expect, test } from 'vitest'
import type { RecorderState, Warning } from '../../src/recorder/recorder'
import {
  formatElapsed,
  formatElapsedMinutes,
  trayView,
  type RecentMeeting,
  type TrayMenuEntry
} from '../../src/recorder/tray-view'
import { warningFor } from '../../src/recorder/warnings'

const shortcut = { accelerator: 'Alt+Command+R', registered: true }
const recording = (startedAt: number, warnings: Warning[] = []): RecorderState => ({
  status: 'recording',
  meetingId: 'm1',
  startedAt,
  warnings
})
const labels = (menu: TrayMenuEntry[]): string[] =>
  menu.map((entry) => (entry.type === 'separator' ? '---' : entry.label))
const meeting = (id: string, title: string | null, createdAt: string): RecentMeeting => ({
  id,
  title,
  createdAt
})
const recentMeetings = [
  meeting('m4', 'Client call', '2026-12-27T15:00:00.000Z'),
  meeting('m3', null, '2026-12-26T10:00:00.000Z'),
  meeting('m2', 'Sprint planning', '2026-12-25T09:00:00.000Z'),
  meeting('m1', 'Retro', '2026-12-24T09:00:00.000Z')
]

describe('formatElapsed', () => {
  test.each([
    [0, '0:00'],
    [999, '0:00'],
    [5_000, '0:05'],
    [65_000, '1:05'],
    [59 * 60_000 + 59_000, '59:59'],
    [3_600_000, '1:00:00'],
    [3_600_000 + 2 * 60_000 + 3_000, '1:02:03']
  ])('%i ms reads %s', (ms, text) => {
    expect(formatElapsed(ms)).toBe(text)
  })
})

describe('formatElapsedMinutes', () => {
  test.each([
    [0, 'under a minute'],
    [59_999, 'under a minute'],
    [60_000, '1 min'],
    [12 * 60_000 + 59_000, '12 min'],
    [3_600_000, '1 h 0 min'],
    [3_600_000 + 5 * 60_000, '1 h 5 min']
  ])('%i ms reads %s', (ms, text) => {
    expect(formatElapsedMinutes(ms)).toBe(text)
  })
})

describe('the menu bar icon', () => {
  test('is the idle icon with no title and offers to start a Meeting with the shortcut', () => {
    const view = trayView({ status: 'idle' }, { now: 0, shortcut })

    expect(view.icon).toBe('idle')
    expect(view.title).toBe('')
    expect(view.tooltip).toBe('Meeting Copilot')
    expect(labels(view.menu)).toEqual([
      'Start Meeting',
      '---',
      'Open History',
      'Settings…',
      '---',
      'Quit Meeting Copilot'
    ])
    expect(view.menu[0]).toEqual({
      type: 'action',
      label: 'Start Meeting',
      action: 'toggle',
      enabled: true,
      accelerator: 'Alt+Command+R',
      symbol: 'record.circle'
    })
  })

  test('gives every item an SF Symbol, the separators and headers aside', () => {
    const views = [
      trayView({ status: 'idle' }, { now: 0, shortcut, recentMeetings }),
      trayView(recording(0, [warningFor('permission-missing', 'microphone')]), {
        now: 0,
        shortcut,
        recentMeetings
      })
    ]

    for (const view of views) {
      for (const entry of view.menu) {
        if (entry.type === 'separator' || entry.type === 'header') continue
        expect(entry.symbol, entry.label).toMatch(/^[a-z]+(\.[a-z]+)*$/)
      }
    }
    expect(
      views[0].menu.find((entry) => 'label' in entry && entry.label === 'Settings…')
    ).toMatchObject({ symbol: 'gearshape' })
  })

  test('lists the last three Meetings, each opening the history at it', () => {
    const view = trayView({ status: 'idle' }, { now: 0, shortcut, recentMeetings })

    expect(labels(view.menu)).toEqual([
      'Start Meeting',
      '---',
      'Recent Meetings',
      'Client call',
      'Untitled Meeting',
      'Sprint planning',
      '---',
      'Open History',
      'Settings…',
      '---',
      'Quit Meeting Copilot'
    ])
    expect(view.menu[2]).toEqual({ type: 'header', label: 'Recent Meetings' })
    expect(view.menu[3]).toEqual({
      type: 'action',
      label: 'Client call',
      sublabel: new Date('2026-12-27T15:00:00.000Z').toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short'
      }),
      action: 'open-meeting',
      meetingId: 'm4',
      enabled: true,
      symbol: 'doc.text'
    })
  })

  test('leaves the Meeting being recorded out of the recent ones', () => {
    const view = trayView(
      { status: 'recording', meetingId: 'm4', startedAt: 0, warnings: [] },
      { now: 0, shortcut, recentMeetings }
    )

    expect(labels(view.menu)).toContain('Retro')
    expect(labels(view.menu)).not.toContain('Client call')
  })

  test('has no recent Meetings section before the first Meeting', () => {
    const view = trayView({ status: 'idle' }, { now: 0, shortcut, recentMeetings: [] })

    expect(labels(view.menu)).not.toContain('Recent Meetings')
  })

  test('shows the recording icon and the elapsed time, and offers to stop', () => {
    const view = trayView(recording(10_000), { now: 75_500, shortcut })

    expect(view.icon).toBe('recording')
    expect(view.title).toBe('1:05')
    expect(view.tooltip).toBe('Meeting Copilot: recording, 1:05')
    expect(labels(view.menu)).toEqual([
      'Recording for 1 min',
      'Stop Meeting',
      'Show Provisional Transcript',
      '---',
      'Open History',
      'Settings…',
      '---',
      'Quit Meeting Copilot'
    ])
    expect(view.menu[0]).toEqual({
      type: 'info',
      label: 'Recording for 1 min',
      symbol: 'record.circle.fill'
    })
    expect(view.menu[1]).toMatchObject({ action: 'toggle', enabled: true, symbol: 'stop.circle' })
    expect(view.menu[2]).toEqual({
      type: 'action',
      label: 'Show Provisional Transcript',
      action: 'show-provisional-transcript',
      enabled: true,
      symbol: 'text.bubble'
    })
  })

  test('the elapsed time in the menu changes once a minute, so the menu is rarely rebuilt', () => {
    const at = (now: number) => trayView(recording(0), { now, shortcut }).menu

    expect(at(61_000)).toEqual(at(119_000))
    expect(at(119_000)).not.toEqual(at(120_000))
  })

  test.each([
    [{ status: 'idle' } as RecorderState],
    [{ status: 'starting' } as RecorderState],
    [{ status: 'stopping', meetingId: 'm1' } as RecorderState]
  ])('offers the Provisional Transcript only while recording, not while %o', (state) => {
    const view = trayView(state, { now: 0, shortcut })

    expect(labels(view.menu)).not.toContain('Show Provisional Transcript')
  })

  test('lists the warnings and marks the title when one needs the User', () => {
    const view = trayView(
      recording(0, [
        warningFor('channel-silent', 'system'),
        warningFor('permission-missing', 'microphone')
      ]),
      { now: 5_000, shortcut }
    )

    expect(view.title).toBe('⚠ 0:05')
    expect(labels(view.menu).slice(0, 3)).toEqual([
      'Recording for under a minute',
      'No sound from the system audio (normal while nobody else talks)',
      "⚠ Can't record the microphone: allow it in System Settings › Privacy & Security › Microphone"
    ])
    expect(view.menu[1]).toEqual({
      type: 'info',
      label: expect.any(String),
      symbol: 'speaker.slash'
    })
  })

  test('a warning about a missing permission opens Settings at Recording, which explains how to allow it', () => {
    const view = trayView(
      recording(0, [
        warningFor('permission-missing', 'microphone'),
        warningFor('channel-ended', 'system'),
        warningFor('capture-failed', 'microphone', 'device busy')
      ]),
      { now: 1_000, shortcut }
    )

    expect(view.menu.slice(1, 4)).toEqual([
      {
        type: 'action',
        label:
          "⚠ Can't record the microphone: allow it in System Settings › Privacy & Security › Microphone",
        action: 'open-permissions',
        enabled: true,
        symbol: 'exclamationmark.triangle'
      },
      {
        type: 'action',
        label: expect.stringContaining("⚠ Can't record the system audio"),
        action: 'open-permissions',
        enabled: true,
        symbol: 'exclamationmark.triangle'
      },
      {
        type: 'info',
        label: "⚠ Can't record the microphone: device busy",
        symbol: 'exclamationmark.triangle'
      }
    ])
  })

  test('keeps the title unmarked when every warning is soft', () => {
    const view = trayView(recording(0, [warningFor('channel-silent', 'system')]), {
      now: 1_000,
      shortcut
    })

    expect(view.title).toBe('0:01')
  })

  test.each([
    [{ status: 'starting' } as RecorderState, 'Starting…', 'idle'],
    [{ status: 'stopping', meetingId: 'm1' } as RecorderState, 'Stopping…', 'recording']
  ])('disables the toggle while %o', (state, label, icon) => {
    const view = trayView(state, { now: 0, shortcut })

    expect(view.icon).toBe(icon)
    expect(view.menu[0]).toMatchObject({ type: 'action', label, enabled: false })
  })

  test('says so when the shortcut could not be registered, and shows none', () => {
    const view = trayView(
      { status: 'idle' },
      { now: 0, shortcut: { accelerator: 'Alt+Command+R', registered: false } }
    )

    expect(view.menu[0]).not.toHaveProperty('accelerator')
    expect(view.menu[1]).toEqual({
      type: 'info',
      label: 'Shortcut ⌥⌘R is in use by another app',
      symbol: 'keyboard'
    })
  })
})
