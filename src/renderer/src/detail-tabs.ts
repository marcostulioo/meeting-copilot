/** The tabs of a Meeting's detail, in order: Cmd+1, Cmd+2 and Cmd+3 pick them. */
export const DETAIL_TABS = ['summary', 'notes', 'transcript'] as const

export type DetailTab = (typeof DETAIL_TABS)[number]

export const tabLabel: Record<DetailTab, string> = {
  summary: 'Summary',
  notes: 'Notes',
  transcript: 'Transcript'
}

/**
 * The app menu's View › Summary, Notes and Transcript (Cmd+1…3): the window gets them as
 * `show-<tab>` history commands, since the menu takes the keys before the page sees them.
 */
export const tabCommand = {
  summary: 'show-summary',
  notes: 'show-notes',
  transcript: 'show-transcript'
} as const satisfies Record<DetailTab, string>

/** The tab a history command shows; null for any other command. */
export function tabOfCommand(command: string): DetailTab | null {
  return DETAIL_TABS.find((tab) => tabCommand[tab] === command) ?? null
}

/** Each tab's shortcut, as the app menu shows it: ⌘1, ⌘2, ⌘3. */
export const tabShortcut = (tab: DetailTab): string => `⌘${DETAIL_TABS.indexOf(tab) + 1}`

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
