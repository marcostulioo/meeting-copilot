/** What Up and Down move between in the list pane: its search field, then each row. */
const STOPS = 'input[type="search"]:not(:disabled), .meeting-item'

/**
 * Up and Down in the list pane (Meetings, search results or the Trash): from the search field to
 * the first row, then row to row; Up from the first row goes back to the field. Return on a row
 * opens it (rows are buttons). Keys with a modifier, and keys from anything else (a rename field,
 * a checkbox), are left alone.
 */
export function moveThroughList(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(STOPS)]
  const at = stops.indexOf(event.target as HTMLElement)
  if (at === -1) return
  const next = stops[event.key === 'ArrowDown' ? at + 1 : at - 1]
  if (!next) return
  event.preventDefault()
  next.focus()
}
