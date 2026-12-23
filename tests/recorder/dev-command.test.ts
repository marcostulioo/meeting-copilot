import { describe, expect, test } from 'vitest'
import { parseDevCommand } from '../../src/recorder/dev-command'

describe('a SIGUSR2 from a script', () => {
  test('toggles recording when no command file says otherwise', () => {
    expect(parseDevCommand(undefined)).toBe('toggle')
    expect(parseDevCommand('  \n')).toBe('toggle')
  })

  test('runs the command the file names', () => {
    expect(parseDevCommand('open-history\n')).toBe('open-history')
    expect(parseDevCommand('close-windows')).toBe('close-windows')
    expect(parseDevCommand('toggle')).toBe('toggle')
  })

  test('refuses an unknown command instead of toggling recording', () => {
    expect(parseDevCommand('open-histroy')).toBeUndefined()
  })
})
