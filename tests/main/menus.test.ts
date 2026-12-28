import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { appMenuTemplate, type AppMenuActions } from '../../src/main/app-menu'
import { contextMenuTemplate } from '../../src/main/context-menu'

type Item = MenuItemConstructorOptions
const submenu = (item: Item | undefined): Item[] => (item?.submenu ?? []) as Item[]
const click = (item: Item | undefined): void =>
  (item?.click as unknown as () => void | undefined)?.()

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
      choose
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
})

describe('the app menu', () => {
  const actions = (): AppMenuActions => ({
    openSettings: vi.fn(),
    historyCommand: vi.fn()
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

  it('sends Import Audio…, New Folder and Copy as Context… to the history window', () => {
    const run = actions()
    const file = find(appMenuTemplate('Meeting Copilot', run, { dev: false }), 'File')

    const items = submenu(file)
    expect(find(items, 'Import Audio…')?.accelerator).toBe('CommandOrControl+O')
    expect(find(items, 'New Folder')?.accelerator).toBe('Shift+CommandOrControl+N')
    click(find(items, 'Import Audio…'))
    click(find(items, 'New Folder'))
    click(find(items, 'Copy as Context…'))
    expect(vi.mocked(run.historyCommand).mock.calls).toEqual([
      ['import-audio'],
      ['new-folder'],
      ['copy-as-context']
    ])
  })

  it('keeps the standard Edit and Window menus, and the developer tools only from source', () => {
    const roles = (dev: boolean): string[] =>
      appMenuTemplate('Meeting Copilot', actions(), { dev }).flatMap((item) => [
        ...(item.role ? [item.role] : []),
        ...submenu(item).flatMap((sub) => (sub.role ? [sub.role] : []))
      ])

    expect(roles(false)).toEqual(expect.arrayContaining(['editMenu', 'windowMenu']))
    expect(roles(false)).not.toContain('toggleDevTools')
    expect(roles(true)).toEqual(expect.arrayContaining(['reload', 'toggleDevTools']))
  })
})
