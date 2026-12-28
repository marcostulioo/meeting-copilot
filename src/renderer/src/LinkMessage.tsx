import type { DeepLinkRefusal } from '../../engine/deep-link'

/** What the history window says when a meetingcopilot:// link (or the menu bar) opens no Meeting. */
const MESSAGES: Record<DeepLinkRefusal, { title: string; text: string }> = {
  'unknown-meeting': {
    title: 'Meeting not found',
    text: 'This Meeting isn’t in Meeting Copilot. It may have been deleted, or recorded on another Mac.'
  },
  'trashed-meeting': {
    title: 'Meeting in the Trash',
    text: 'The Meeting this link points to was moved to the Trash. Restore it from the Trash to open it.'
  },
  'not-a-meeting-link': {
    title: 'Can’t open this link',
    text: 'It doesn’t point to a Meeting, so Meeting Copilot opened nothing.'
  }
}

/**
 * Shown in place of a Meeting's detail: why the link the User followed opened none. For a
 * Meeting in the Trash it offers the Trash, where it can be restored.
 */
export function LinkMessage({
  reason,
  onShowTrash
}: {
  reason: DeepLinkRefusal
  onShowTrash(): void
}): React.JSX.Element {
  const { title, text } = MESSAGES[reason]
  return (
    <div className="link-message" role="status">
      <h2>{title}</h2>
      <p>{text}</p>
      {reason === 'trashed-meeting' && (
        <button type="button" onClick={onShowTrash}>
          Show Trash
        </button>
      )}
    </div>
  )
}
