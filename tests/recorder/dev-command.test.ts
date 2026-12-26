import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  DEV_COMMAND_FILE,
  devCommandsEnabled,
  parseDevCommand,
  takeDevCommand
} from '../../src/recorder/dev-command'

describe('a SIGUSR2 from a script', () => {
  test('toggles recording when no command file says otherwise', () => {
    expect(parseDevCommand(undefined)).toEqual({ type: 'toggle' })
    expect(parseDevCommand('  \n')).toEqual({ type: 'toggle' })
    expect(parseDevCommand('toggle')).toEqual({ type: 'toggle' })
  })

  test('opens or closes windows as the file says', () => {
    expect(parseDevCommand('open-history\n')).toEqual({ type: 'open-history' })
    expect(parseDevCommand('close-windows')).toEqual({ type: 'close-windows' })
  })

  test('imports the file it names, spaces in the path included', () => {
    expect(parseDevCommand('import /tmp/my clips/meeting.aiff\n')).toEqual({
      type: 'import',
      path: '/tmp/my clips/meeting.aiff'
    })
  })

  test('turns call detection on or off (the memory benchmark measures its helper)', () => {
    expect(parseDevCommand('call-detection on\n')).toEqual({ type: 'call-detection', on: true })
    expect(parseDevCommand('call-detection off')).toEqual({ type: 'call-detection', on: false })
  })

  test('searches Meetings for what it says, as typing in the history window would', () => {
    expect(parseDevCommand('search quanto vamos gastar\n')).toEqual({
      type: 'search',
      query: 'quanto vamos gastar'
    })
  })

  test('refuses an unknown command, or an import or search without text, instead of toggling recording', () => {
    expect(parseDevCommand('open-histroy')).toBeUndefined()
    expect(parseDevCommand('import ')).toBeUndefined()
    expect(parseDevCommand('call-detection maybe')).toBeUndefined()
    expect(parseDevCommand('search')).toBeUndefined()
  })
})

describe('taking the command file', () => {
  const folders: string[] = []
  const dataDir = (): string => {
    const folder = mkdtempSync(join(tmpdir(), 'dev-command-'))
    folders.push(folder)
    return folder
  }
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      chmodSync(folder, 0o755)
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('toggles recording when there is no file', () => {
    expect(takeDevCommand(dataDir())).toEqual({ command: { type: 'toggle' }, contents: undefined })
  })

  test('runs the command once: the file is deleted', () => {
    const folder = dataDir()
    writeFileSync(join(folder, DEV_COMMAND_FILE), 'open-history\n')
    expect(takeDevCommand(folder).command).toEqual({ type: 'open-history' })
    expect(existsSync(join(folder, DEV_COMMAND_FILE))).toBe(false)
    expect(takeDevCommand(folder).command).toEqual({ type: 'toggle' })
  })

  test('still runs the command when the file cannot be deleted, never toggling instead', () => {
    const folder = dataDir()
    writeFileSync(join(folder, DEV_COMMAND_FILE), 'close-windows')
    chmodSync(folder, 0o555)
    expect(takeDevCommand(folder)).toEqual({
      command: { type: 'close-windows' },
      contents: 'close-windows'
    })
  })

  test('runs nothing when the file exists but cannot be read', () => {
    const folder = dataDir()
    mkdirSync(join(folder, DEV_COMMAND_FILE))
    const taken = takeDevCommand(folder)
    expect(taken.command).toBeUndefined()
    expect(taken.contents).toMatch(/^unreadable: /)
  })
})

describe('who listens for SIGUSR2', () => {
  test('the app run from source does', () => {
    expect(devCommandsEnabled({ isPackaged: false, env: {} })).toBe(true)
  })

  test('the packaged app does not, unless MEETING_COPILOT_DEV_COMMANDS=1 asks for it', () => {
    expect(devCommandsEnabled({ isPackaged: true, env: {} })).toBe(false)
    expect(
      devCommandsEnabled({ isPackaged: true, env: { MEETING_COPILOT_DEV_COMMANDS: '0' } })
    ).toBe(false)
    expect(
      devCommandsEnabled({ isPackaged: true, env: { MEETING_COPILOT_DEV_COMMANDS: '1' } })
    ).toBe(true)
  })
})
