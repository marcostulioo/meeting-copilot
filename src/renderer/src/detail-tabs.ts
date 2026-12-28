/** The tabs of a Meeting's detail, in order: Cmd+1, Cmd+2 and Cmd+3 pick them. */
export const DETAIL_TABS = ['summary', 'notes', 'transcript'] as const

export type DetailTab = (typeof DETAIL_TABS)[number]

export const tabLabel: Record<DetailTab, string> = {
  summary: 'Summary',
  notes: 'Notes',
  transcript: 'Transcript'
}

/** The tab a key press picks: Cmd+1…3 with no other modifier; null for any other key. */
export function tabOfShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>
): DetailTab | null {
  if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null
  return DETAIL_TABS[Number(event.key) - 1] ?? null
}

/**
 * The tab a key moves to from `current` in the tab list (WAI-ARIA tabs): arrows step and wrap,
 * Home and End go to the ends; null for a key that doesn't move.
 */
export function tabAfterKey(current: DetailTab, key: string): DetailTab | null {
  const at = DETAIL_TABS.indexOf(current)
  const last = DETAIL_TABS.length - 1
  switch (key) {
    case 'ArrowRight':
      return DETAIL_TABS[at === last ? 0 : at + 1]
    case 'ArrowLeft':
      return DETAIL_TABS[at === 0 ? last : at - 1]
    case 'Home':
      return DETAIL_TABS[0]
    case 'End':
      return DETAIL_TABS[last]
    default:
      return null
  }
}

const TAB_KEY = 'meeting-copilot.detail-tab'

type TabStorage = Pick<Storage, 'getItem' | 'setItem'>

/**
 * The tab last picked in this window (its sessionStorage: each window has its own, kept across
 * reloads and gone when the window closes); Summary when none or unreadable.
 */
export function rememberedTab(storage: TabStorage): DetailTab {
  try {
    const saved = storage.getItem(TAB_KEY)
    return DETAIL_TABS.find((tab) => tab === saved) ?? 'summary'
  } catch {
    return 'summary'
  }
}

/** Remembers the tab picked; a storage that refuses only means it is not remembered. */
export function rememberTab(storage: TabStorage, tab: DetailTab): void {
  try {
    storage.setItem(TAB_KEY, tab)
  } catch {
    // Not remembering a tab is no failure worth showing.
  }
}
