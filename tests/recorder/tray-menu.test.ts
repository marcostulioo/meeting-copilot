import type { NativeImage } from 'electron'
import { describe, expect, test } from 'vitest'
import { trayMenuTemplate } from '../../src/recorder/tray-menu'
import type { TrayActionEntry, TrayMenuEntry } from '../../src/recorder/tray-view'

/** Stands in for the NativeImage of an SF Symbol. */
const everySymbol = (name: string): NativeImage => ({ symbol: name }) as unknown as NativeImage
const noSymbols = (): undefined => undefined

const menu: TrayMenuEntry[] = [
  { type: 'info', label: 'Recording for 2 min', symbol: 'record.circle.fill' },
  {
    type: 'action',
    label: 'Stop Meeting',
    action: 'toggle',
    enabled: true,
    accelerator: 'Alt+Command+R',
    symbol: 'stop.circle'
  },
  { type: 'separator' },
  { type: 'header', label: 'Recent Meetings' },
  {
    type: 'action',
    label: 'Client call',
    sublabel: '27 Dec 2026, 12:00',
    action: 'open-meeting',
    meetingId: 'm4',
    enabled: true,
    symbol: 'doc.text'
  },
  { type: 'action', label: 'Starting…', action: 'toggle', enabled: false }
]

describe('the tray menu template', () => {
  test('gives each item its SF Symbol, its label and whether it can be clicked', () => {
    const template = trayMenuTemplate(menu, { symbol: everySymbol, onSelect: () => {} })

    expect(template.map(({ click: _, ...item }) => item)).toEqual([
      { label: 'Recording for 2 min', enabled: false, icon: { symbol: 'record.circle.fill' } },
      {
        label: 'Stop Meeting',
        enabled: true,
        icon: { symbol: 'stop.circle' },
        // Shown next to the item; the global shortcut itself is registered elsewhere.
        accelerator: 'Alt+Command+R',
        registerAccelerator: false
      },
      { type: 'separator' },
      { type: 'header', label: 'Recent Meetings' },
      {
        label: 'Client call',
        sublabel: '27 Dec 2026, 12:00',
        enabled: true,
        icon: { symbol: 'doc.text' }
      },
      { label: 'Starting…', enabled: false }
    ])
  })

  test('leaves the icons out where SF Symbols cannot be drawn', () => {
    const template = trayMenuTemplate(menu, { symbol: noSymbols, onSelect: () => {} })

    for (const item of template) expect(item).not.toHaveProperty('icon')
  })

  test('clicking an item hands its entry back, with the Meeting it opens', () => {
    const selected: TrayActionEntry[] = []
    const template = trayMenuTemplate(menu, {
      symbol: noSymbols,
      onSelect: (entry) => selected.push(entry)
    })

    const click = (index: number) =>
      (template[index].click as unknown as () => void | undefined)?.()
    click(1)
    click(4)

    expect(selected.map(({ action, meetingId }) => ({ action, meetingId }))).toEqual([
      { action: 'toggle', meetingId: undefined },
      { action: 'open-meeting', meetingId: 'm4' }
    ])
    expect(template[0].click).toBeUndefined()
  })
})
