import { describe, expect, test } from 'vitest'
import { parseDevCommand } from '../../src/recorder/dev-command'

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

  test('refuses an unknown command, or an import without a file, instead of toggling recording', () => {
    expect(parseDevCommand('open-histroy')).toBeUndefined()
    expect(parseDevCommand('import ')).toBeUndefined()
  })
})
