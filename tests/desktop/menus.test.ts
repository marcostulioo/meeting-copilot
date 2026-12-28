import type { MenuItemConstructorOptions, NativeImage } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { appMenuTemplate, type AppMenuActions } from '../../src/desktop/app-menu'
import { contextMenuTemplate } from '../../src/desktop/context-menu'

type Item = MenuItemConstructorOptions
const submenu = (item: Item | undefined): Item[] => (item?.submenu ?? []) as Item[]
const click = (item: Item | undefined): void =>
  (item?.click as unknown as () => void | undefined)?.()

/** Stands in for the NativeImage of an SF Symbol. */
const everySymbol = (name: string): NativeImage => ({ symbol: name }) as unknown as NativeImage
const noSymbols = (): undefined => undefined

describe('context menus', () => {
  it('draws the items the renderer described and answers with the id of the one chosen', () => {
    const choose = vi.fn()
    const template = contextMenuTemplate(
      [
        { id: 'rename', label: 'Rename…' },
        {
          label: 'Move to Folder',
          submenu: [
            { id: 'move:', label: 'No Folder', checked: true },
            { id: 'move:f1', label: 'Clients', checked: false }
          ]
        },
        { id: 'copy', label: 'Copy as Context', enabled: false },
        { type: 'separator' },
        { id: 'delete', label: 'Delete…' }
      ],
      { choose, symbol: everySymbol }
    )

    expect(template.map((item) => item.label ?? item.type)).toEqual([
      'Rename…',
      'Move to Folder',
      'Copy as Context',
      'separator',
      'Delete…'
    ])
    expect(template[2].enabled).toBe(false)
    expect(template[0].enabled).toBe(true)
    const folders = submenu(template[1])
    expect(folders.map((item) => [item.label, item.type, item.checked])).toEqual([
      ['No Folder', 'checkbox', true],
      ['Clients', 'checkbox', false]
    ])

    click(folders[1])
    click(template[4])
    expect(choose.mock.calls).toEqual([['move:f1'], ['delete']])
  })

  it('shows the SF Symbol an item names, also in a submenu, and none for an item without one', () => {
    const template = contextMenuTemplate(
      [
        { id: 'restore', label: 'Restore', symbol: 'arrow.uturn.backward' },
        {
          label: 'Move to Folder',
          symbol: 'folder',
          submenu: [{ id: 'move:f1', label: 'Clients', symbol: 'folder' }]
        },
        { type: 'separator' },
        { id: 'plain', label: 'Plain' }
      ],
      { choose: vi.fn(), symbol: everySymbol }
    )

    expect(template.map((item) => item.icon)).toEqual([
      { symbol: 'arrow.uturn.backward' },
      { symbol: 'folder' },
      undefined,
      undefined
    ])
    expect(submenu(template[1])[0].icon).toEqual({ symbol: 'folder' })
    expect(template[3]).not.toHaveProperty('icon')
  })

  it('leaves the icon out where the symbol cannot be drawn, and still answers the click', () => {
    const choose = vi.fn()
    const template = contextMenuTemplate(
      [{ id: 'trash', label: 'Move to Trash', symbol: 'trash' }],
      {
        choose,
        symbol: noSymbols
      }
    )

    expect(template[0]).not.toHaveProperty('icon')
    click(template[0])
    expect(choose).toHaveBeenCalledWith('trash')
  })
})

describe('the app menu', () => {
  const actions = (): AppMenuActions => ({
    openSettings: vi.fn(),
    historyCommand: vi.fn(),
    frontHistoryCommand: vi.fn()
  })
  const find = (items: Item[], label: string): Item | undefined =>
    items.find((item) => item.label === label)

  it('has Settings… on ⌘, in the app menu', () => {
    const run = actions()
    const [app] = appMenuTemplate('Meeting Copilot', run, { dev: false })

    expect(app.label).toBe('Meeting Copilot')
    const settings = find(submenu(app), 'Settings…')
    expect(settings?.accelerator).toBe('CommandOrControl+,')
    click(settings)
    expect(run.openSettings).toHaveBeenCalledOnce()
    expect(submenu(app).some((item) => item.role === 'quit')).toBe(true)
  })

  it('sends Import Audio…, New Folder and Copy Meetings as Context… to the history window', () => {
    const run = actions()
    const file = find(appMenuTemplate('Meeting Copilot', run, { dev: false }), 'File')

    const items = submenu(file)
    expect(find(items, 'Import Audio…')?.accelerator).toBe('CommandOrControl+O')
    expect(find(items, 'New Folder')?.accelerator).toBe('Shift+CommandOrControl+N')
    click(find(items, 'Import Audio…'))
    click(find(items, 'New Folder'))
    click(find(items, 'Copy Meetings as Context…'))
    expect(vi.mocked(run.historyCommand).mock.calls).toEqual([
      ['import-audio'],
      ['new-folder'],
      ['copy-as-context']
    ])
  })

  it('copies the Meeting shown as context on ⇧⌘C, only in the history window in front', () => {
    const run = actions()
    const file = find(appMenuTemplate('Meeting Copilot', run, { dev: false }), 'File')

    const copy = find(submenu(file), 'Copy Meeting as Context')
    expect(copy?.accelerator).toBe('Shift+CommandOrControl+C')
    click(copy)
    expect(vi.mocked(run.frontHistoryCommand).mock.calls).toEqual([['copy-meeting-as-context']])
    expect(run.historyCommand).not.toHaveBeenCalled()
  })

  it('has Search Meetings on ⌘F at the end of the standard Edit menu', () => {
    const run = actions()
    const edit = find(appMenuTemplate('Meeting Copilot', run, { dev: false }), 'Edit')

    const items = submenu(edit)
    expect(items.map((item) => item.role).filter(Boolean)).toEqual([
      'undo',
      'redo',
      'cut',
      'copy',
      'paste',
      'pasteAndMatchStyle',
      'delete',
      'selectAll'
    ])
    const search = items.at(-1)
    expect(search?.label).toBe('Search Meetings')
    expect(search?.accelerator).toBe('CommandOrControl+F')
    click(search)
    expect(vi.mocked(run.frontHistoryCommand).mock.calls).toEqual([['find']])
  })

  it('opens the command bar on ⌘K and lists the detail tabs on ⌘1, ⌘2 and ⌘3 in View', () => {
    const run = actions()
    const view = find(appMenuTemplate('Meeting Copilot', run, { dev: false }), 'View')

    const items = submenu(view)
    const bar = find(items, 'Command Bar…')
    expect(bar?.accelerator).toBe('CommandOrControl+K')
    click(bar)
    // From any window: it brings the history window up with the bar open.
    expect(vi.mocked(run.historyCommand).mock.calls).toEqual([['command-bar']])

    const tabs = ['Summary', 'Notes', 'Transcript'].map((label) => find(items, label))
    expect(tabs.map((tab) => tab?.accelerator)).toEqual([
      'CommandOrControl+1',
      'CommandOrControl+2',
      'CommandOrControl+3'
    ])
    tabs.forEach(click)
    expect(vi.mocked(run.frontHistoryCommand).mock.calls).toEqual([
      ['show-summary'],
      ['show-notes'],
      ['show-transcript']
    ])
  })

  it('keeps the standard Edit and Window menus, and the developer tools only from source', () => {
    const roles = (dev: boolean): string[] =>
      appMenuTemplate('Meeting Copilot', actions(), { dev }).flatMap((item) => [
        ...(item.role ? [item.role] : []),
        ...submenu(item).flatMap((sub) => (sub.role ? [sub.role] : []))
      ])

    expect(roles(false)).toEqual(expect.arrayContaining(['copy', 'paste', 'windowMenu']))
    expect(roles(false)).not.toContain('toggleDevTools')
    expect(roles(true)).toEqual(expect.arrayContaining(['reload', 'toggleDevTools']))
  })
})
