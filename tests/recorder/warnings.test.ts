import { describe, expect, test } from 'vitest'
import { needsPermission, privacySettingsUrl, warningFor } from '../../src/recorder/warnings'

describe('capture permissions', () => {
  test.each([
    [warningFor('permission-missing', 'microphone'), true],
    [warningFor('permission-missing', 'system'), true],
    // How macOS reacts when System Audio Recording is not allowed.
    [warningFor('channel-ended', 'system'), true],
    // An unplugged microphone, or one that is not allowed.
    [warningFor('channel-ended', 'microphone'), true],
    [warningFor('permission-pending', 'microphone'), false],
    [warningFor('capture-failed', 'system', 'device busy'), false],
    [warningFor('channel-silent', 'microphone'), false],
    [warningFor('all-channels-silent', null), false]
  ])('%o is about a permission to allow: %s', (warning, expected) => {
    expect(needsPermission(warning)).toBe(expected)
  })

  // The anchors System Settings lists for these panes on macOS 26 (SecurityPrivacyExtension).
  test.each([
    ['microphone', 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'],
    ['system', 'x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture']
  ] as const)('the %s pane opens at %s', (channel, url) => {
    expect(privacySettingsUrl(channel)).toBe(url)
  })

  test('refuses a Channel that does not exist, since the renderer names it', () => {
    expect(() => privacySettingsUrl('camera' as never)).toThrow('Unknown Channel: camera')
  })
})
