// How the Trash reads in the history window: how long each Meeting has left there.

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Whole days until a Meeting in the Trash is deleted for good (any part of a day counts as one),
 * never below zero: the hourly housekeeping deletes it within the hour once it is due.
 */
export const daysLeft = (purgeAt: string, now: Date): number =>
  Math.max(0, Math.ceil((Date.parse(purgeAt) - now.getTime()) / DAY_MS))

/** "30 days left", "1 day left", or "Deleted within the hour" once it is due. */
export function daysLeftText(purgeAt: string, now: Date): string {
  const days = daysLeft(purgeAt, now)
  if (days === 0) return 'Deleted within the hour'
  return days === 1 ? '1 day left' : `${days} days left`
}

/** When the Meeting was moved to the Trash, e.g. "Deleted 20 Dec 2026". */
export const trashedOnText = (trashedAt: string): string =>
  `Deleted ${new Date(trashedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}`
