/** Which part of the Meeting list a Meeting falls in, by the User's local day. */
export type DayGroupKind = 'today' | 'yesterday' | 'week' | 'month'

export interface DayGroup<T> {
  kind: DayGroupKind
  /** "Today", "Yesterday", "This week", or the month, e.g. "December 2026". */
  label: string
  meetings: T[]
}

const DAY_MS = 86_400_000

/** Local midnight of the day `date` falls on. */
const startOfDay = (date: Date): number =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

/** "December 2026"; capitalized, as a heading, in languages that write months in lowercase. */
function monthLabel(date: Date, locale?: string): string {
  const month = date.toLocaleDateString(locale, { month: 'long', year: 'numeric' })
  return month.charAt(0).toLocaleUpperCase(locale) + month.slice(1)
}

/**
 * Groups Meetings (newest first) by the User's local day: Today, Yesterday, This week (the five
 * days before yesterday), then one group per month. Each group keeps the order it was given.
 * `locale` names the months; undefined is the User's.
 */
export function groupByDay<T extends { createdAt: string }>(
  meetings: T[],
  now: Date,
  locale?: string
): DayGroup<T>[] {
  const today = startOfDay(now)
  const groups: DayGroup<T>[] = []
  for (const meeting of meetings) {
    const created = new Date(meeting.createdAt)
    // Rounded: a day across a daylight saving change lasts 23 or 25 hours.
    const daysAgo = Math.round((today - startOfDay(created)) / DAY_MS)
    const group: Omit<DayGroup<T>, 'meetings'> = daysAgo <= 0
      ? { kind: 'today', label: 'Today' }
      : daysAgo === 1
        ? { kind: 'yesterday', label: 'Yesterday' }
        : daysAgo < 7
          ? { kind: 'week', label: 'This week' }
          : { kind: 'month', label: monthLabel(created, locale) }
    const last = groups.at(-1)
    if (last?.label === group.label) last.meetings.push(meeting)
    else groups.push({ ...group, meetings: [meeting] })
  }
  return groups
}

/**
 * When a Meeting was, as its row in a group says it: the time today and yesterday, the weekday
 * this week, the day further back.
 */
export function rowDate(iso: string, kind: DayGroupKind, locale?: string): string {
  const date = new Date(iso)
  if (kind === 'today' || kind === 'yesterday') {
    return date.toLocaleTimeString(locale, { timeStyle: 'short' })
  }
  if (kind === 'week') return date.toLocaleDateString(locale, { weekday: 'short' })
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' })
}
