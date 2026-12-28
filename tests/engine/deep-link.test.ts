import { describe, expect, test } from 'vitest'
import {
  DEEP_LINK_PROTOCOL,
  deepLinkInArgv,
  deepLinkTarget,
  meetingLink,
  parseMeetingLink,
  type LinkedMeetingPresence
} from '../../src/engine'

const ID = '0b6f6a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b'

describe('a deep link to a Meeting', () => {
  test('opens the Meeting, at a moment in whole seconds when given', () => {
    expect(DEEP_LINK_PROTOCOL).toBe('meetingcopilot')
    expect(meetingLink(ID)).toBe(`meetingcopilot://meeting/${ID}`)
    expect(meetingLink(ID, 42_900)).toBe(`meetingcopilot://meeting/${ID}?t=42`)
    expect(meetingLink(ID, 0)).toBe(`meetingcopilot://meeting/${ID}?t=0`)
  })

  test('refuses to build a link for an ID a link could not carry back', () => {
    expect(() => meetingLink('a/b')).toThrow(/Meeting ID/)
    expect(() => meetingLink('')).toThrow(/Meeting ID/)
    expect(() => meetingLink(ID, -1)).toThrow(/moment/)
    expect(() => meetingLink(ID, Number.NaN)).toThrow(/moment/)
  })

  test('reads back what it builds', () => {
    expect(parseMeetingLink(meetingLink(ID))).toEqual({ meetingId: ID })
    expect(parseMeetingLink(meetingLink(ID, 3_723_000))).toEqual({
      meetingId: ID,
      atMs: 3_723_000
    })
    expect(parseMeetingLink(meetingLink('m1', 4_000))).toEqual({ meetingId: 'm1', atMs: 4_000 })
  })

  test('accepts the scheme in any case, a trailing slash and other parameters', () => {
    expect(parseMeetingLink(`MeetingCopilot://meeting/${ID}/?t=7&from=claude#x`)).toEqual({
      meetingId: ID,
      atMs: 7_000
    })
  })

  test.each([
    ['another scheme', `https://meeting/${ID}?t=1`],
    ['another kind of thing', `meetingcopilot://settings/${ID}`],
    ['no ID', 'meetingcopilot://meeting/'],
    ['a longer path', `meetingcopilot://meeting/${ID}/delete`],
    ['an ID with other characters', 'meetingcopilot://meeting/a%2Fb'],
    ['an ID with spaces', 'meetingcopilot://meeting/a%20b'],
    ['a badly encoded ID', 'meetingcopilot://meeting/%E0%A4%A'],
    ['a time that is not whole seconds', `meetingcopilot://meeting/${ID}?t=1.5`],
    ['a time written m:ss', `meetingcopilot://meeting/${ID}?t=0:42`],
    ['a negative time', `meetingcopilot://meeting/${ID}?t=-3`],
    ['an empty time', `meetingcopilot://meeting/${ID}?t=`],
    ['a huge time', `meetingcopilot://meeting/${ID}?t=99999999999`],
    ['two times', `meetingcopilot://meeting/${ID}?t=1&t=2`],
    ['credentials', `meetingcopilot://user:pass@meeting/${ID}`],
    ['a port', `meetingcopilot://meeting:80/${ID}`],
    ['not a URL', 'meeting copilot'],
    ['a very long link', `meetingcopilot://meeting/${ID}?x=${'a'.repeat(3_000)}`]
  ])('refuses %s', (_case, url) => {
    expect(parseMeetingLink(url)).toBeUndefined()
  })

  test('is found among the arguments a second copy of the app was started with', () => {
    const link = meetingLink(ID, 1_000)
    expect(deepLinkInArgv(['/Electron', '.', link])).toBe(link)
    expect(deepLinkInArgv(['/Electron', `MEETINGCOPILOT://meeting/${ID}`])).toBe(
      `MEETINGCOPILOT://meeting/${ID}`
    )
    expect(deepLinkInArgv(['/Electron', '.', '--inspect'])).toBeUndefined()
  })
})

describe('opening a deep link', () => {
  const presence =
    (known: Record<string, LinkedMeetingPresence>) =>
    (meetingId: string): LinkedMeetingPresence =>
      known[meetingId] ?? 'unknown'

  test('shows the Meeting, at the moment the link names', () => {
    const open = presence({ [ID]: 'present' })

    expect(deepLinkTarget(meetingLink(ID, 42_000), open)).toEqual({
      type: 'meeting',
      meetingId: ID,
      atMs: 42_000
    })
    expect(deepLinkTarget(meetingLink(ID), open)).toEqual({ type: 'meeting', meetingId: ID })
  })

  test('says why when the Meeting is not in the app or is in the Trash', () => {
    const open = presence({ trashed: 'trashed' })

    expect(deepLinkTarget(meetingLink(ID, 1_000), open)).toEqual({
      type: 'link-refused',
      reason: 'unknown-meeting'
    })
    expect(deepLinkTarget(meetingLink('trashed'), open)).toEqual({
      type: 'link-refused',
      reason: 'trashed-meeting'
    })
  })

  test('never looks up anything for a link that is not one to a Meeting', () => {
    const asked: string[] = []
    const target = deepLinkTarget('meetingcopilot://settings/general', (id) => {
      asked.push(id)
      return 'present'
    })

    expect(target).toEqual({ type: 'link-refused', reason: 'not-a-meeting-link' })
    expect(asked).toEqual([])
  })
})
