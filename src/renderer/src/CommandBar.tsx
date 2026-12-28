import { useEffect, useId, useRef, useState } from 'react'
import type { Folder, MeetingListItem, SearchHit, SearchMatch } from '../../engine/types'
import {
  activeAfterKey,
  barSections,
  type BarCommand,
  type BarItem,
  type BarSection
} from './command-bar'
import { errorText, formatDate, UNTITLED } from './format'
import { AskIcon, FolderIcon } from './icons'
import { hitPlace } from './MeetingList'

/** The search's latest answer, or why it failed, for the query it was asked. */
type Answer = { query: string; hits: SearchHit[] } | { query: string; failure: string }

/**
 * The command bar (Cmd+K): a modal dialog with one field that finds Meetings (by their words
 * and meaning, through the same search as the list), Folders and commands. Up and Down move
 * through the rows, Return runs the one picked, Escape (or a click outside) closes it and gives
 * the focus back to where it was. The field is the only control, so the focus stays in it; the
 * rows are a listbox it points into (`aria-activedescendant`).
 */
export function CommandBar({
  meetings,
  folders,
  commands,
  search,
  onOpenMeeting,
  onShowFolder,
  onAsk,
  onClose
}: {
  /** The Meetings outside the Trash, latest first: the bar lists a few before anything is typed. */
  meetings: readonly MeetingListItem[]
  folders: readonly Folder[]
  /** The commands that make sense now (e.g. Show Transcript only while a Meeting is shown). */
  commands: readonly BarCommand[]
  /** Searches every Meeting by words and meaning (the engine's hybrid search). */
  search(query: string): Promise<SearchHit[]>
  /** Opens a Meeting, where a search hit matched when given. */
  onOpenMeeting(meetingId: string, match: SearchMatch | null): void
  onShowFolder(folderId: string): void
  /** Asks what was typed as a Question. */
  onAsk(question: string): void
  /** Closes the bar; a row's action runs right after. */
  onClose(): void
}): React.JSX.Element {
  const ids = useId()
  const field = useRef<HTMLInputElement>(null)
  // Where the focus was when the bar opened (read while rendering, before the field takes it).
  const [returnTo] = useState(() => document.activeElement)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const latest = useRef(0)
  // The latest search function, so a new one on each render doesn't search again.
  const searchFor = useRef(search)
  searchFor.current = search
  const typed = query.trim() !== ''

  // The field takes the focus; closing gives it back to where it was.
  useEffect(() => {
    field.current?.focus()
    return () => {
      if (returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus()
    }
  }, [returnTo])

  // Search as the User types; answers can arrive out of order, only the latest one counts.
  useEffect(() => {
    if (!typed) return
    const asked = ++latest.current
    searchFor.current(query).then(
      (hits) => asked === latest.current && setAnswer({ query, hits }),
      (error: unknown) =>
        asked === latest.current && setAnswer({ query, failure: errorText(error) })
    )
  }, [query, typed])

  const ask: BarCommand = {
    id: 'ask-query',
    label: `Ask “${query.trim()}”`,
    run: () => onAsk(query.trim())
  }
  const sections = barSections({
    query,
    // The previous answer stays while the next one comes, so the list doesn't flicker.
    hits: typed && answer && 'hits' in answer ? answer.hits : null,
    meetings,
    folders,
    commands: typed ? [...commands, ask] : commands
  })
  // Never empty: with nothing typed there are always commands, with a query always "Ask “…”".
  const items = sections.flatMap((section) => section.items)
  const current = Math.min(active, items.length - 1)
  const optionId = (index: number): string => `${ids}-option-${index}`
  const failure = typed && answer && 'failure' in answer ? answer.failure : null

  // Keep the picked row in view as the keys move it.
  useEffect(() => {
    document.getElementById(optionId(current))?.scrollIntoView({ block: 'nearest' })
  })

  function run(item: BarItem): void {
    onClose()
    if (item.kind === 'meeting') onOpenMeeting(item.meetingId, item.match)
    else if (item.kind === 'folder') onShowFolder(item.folder.id)
    else item.command.run()
  }

  function onKeyDown(event: React.KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    } else if (event.key === 'Tab') {
      // The field is the dialog's only control: the focus stays in it.
      event.preventDefault()
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      run(items[current])
    } else {
      const next = activeAfterKey(current, items.length, event)
      if (next === null) return
      event.preventDefault()
      setActive(next)
    }
  }

  let index = -1
  return (
    <div
      className="command-bar-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command bar"
        className="command-bar"
        onKeyDown={onKeyDown}
      >
        <input
          ref={field}
          className="command-bar-field"
          type="text"
          role="combobox"
          aria-label="Find Meetings, Folders and commands"
          placeholder="Find Meetings, Folders and commands"
          aria-expanded="true"
          aria-controls={`${ids}-results`}
          aria-autocomplete="list"
          aria-activedescendant={optionId(current)}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(0)
          }}
        />
        <div
          className="command-bar-results"
          role="listbox"
          id={`${ids}-results`}
          aria-label="Results"
        >
          {sections.map((section) => (
            <div key={section.label} role="group" aria-labelledby={`${ids}-${section.label}`}>
              <div
                id={`${ids}-${section.label}`}
                role="presentation"
                className="command-bar-heading"
              >
                {sectionHeading(section, typed)}
              </div>
              {section.items.map((item) => {
                const at = ++index
                return (
                  <div
                    key={item.key}
                    id={optionId(at)}
                    role="option"
                    aria-selected={at === current}
                    aria-keyshortcuts={item.kind === 'command' ? item.command.keys : undefined}
                    className={at === current ? 'command-bar-item active' : 'command-bar-item'}
                    onMouseMove={() => at !== current && setActive(at)}
                    // The field keeps the focus.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => run(item)}
                  >
                    <ItemContent item={item} />
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        {failure && <p className="command-bar-note error">Search failed: {failure}</p>}
        <p className="command-bar-status" role="status">
          {items.length === 1 ? '1 result' : `${items.length} results`}
        </p>
      </div>
    </div>
  )
}

function sectionHeading(section: BarSection, typed: boolean): string {
  return section.label === 'Meetings' && !typed ? 'Recent Meetings' : section.label
}

function ItemContent({ item }: { item: BarItem }): React.JSX.Element {
  if (item.kind === 'meeting') {
    const where = [
      formatDate(item.createdAt),
      item.match && hitPlace(item.match),
      item.byMeaning && 'similar meaning'
    ].filter(Boolean)
    return (
      <>
        <span className="command-bar-label">{item.title ?? UNTITLED}</span>
        <span className="command-bar-detail">{where.join(' · ')}</span>
      </>
    )
  }
  if (item.kind === 'folder') {
    const { name, meetingCount } = item.folder
    return (
      <>
        <FolderIcon />
        <span className="command-bar-label">{name}</span>
        <span className="command-bar-detail">
          {meetingCount === 1 ? '1 Meeting' : `${meetingCount} Meetings`}
        </span>
      </>
    )
  }
  const { command } = item
  return (
    <>
      {command.id === 'ask-query' && <AskIcon />}
      <span className="command-bar-label">{command.label}</span>
      {command.shortcut && <kbd className="command-bar-shortcut">{command.shortcut}</kbd>}
    </>
  )
}
