import type { Meeting } from '../engine/types'

/**
 * Whether the history window opens when the app starts. Idle means menu bar only, except when
 * a Meeting was interrupted (a crash, a shutdown): the history window's banner offers to finish
 * or discard it, and the User should see that without having to look for it.
 */
export const opensHistoryAtLaunch = (meetings: Meeting[]): boolean =>
  meetings.some((meeting) => meeting.stage === 'interrupted')
