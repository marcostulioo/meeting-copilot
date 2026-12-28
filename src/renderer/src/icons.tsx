/**
 * The few sidebar and toolbar icons, drawn like SF Symbols (a 1.5 px stroke in the text colour) since a
 * web page cannot use the system's symbols. Decorative: the label next to each names it.
 */
function Icon({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export const RecentIcon = (): React.JSX.Element => (
  <Icon>
    <circle cx="8" cy="8" r="6.25" />
    <path d="M8 4.5V8l2.5 1.5" />
  </Icon>
)

export const AskIcon = (): React.JSX.Element => (
  <Icon>
    <path d="M8 1.75c.4 2.9 1.6 4.1 4.5 4.5-2.9.4-4.1 1.6-4.5 4.5-.4-2.9-1.6-4.1-4.5-4.5 2.9-.4 4.1-1.6 4.5-4.5Z" />
    <path d="M12.5 10.5c.2 1.3.7 1.8 2 2-1.3.2-1.8.7-2 2-.2-1.3-.7-1.8-2-2 1.3-.2 1.8-.7 2-2Z" />
  </Icon>
)

/** A bin with a lid: the Trash (SF Symbols' trash). */
export const TrashIcon = (): React.JSX.Element => (
  <Icon>
    <path d="M2.5 4h11M6.25 4V2.75c0-.4.3-.75.75-.75h2c.4 0 .75.3.75.75V4" />
    <path d="M3.75 4l.7 8.6c.05.5.5.9 1 .9h5.1c.5 0 .95-.4 1-.9l.7-8.6M6.75 6.75v4M9.25 6.75v4" />
  </Icon>
)

export const FolderIcon = (): React.JSX.Element => (
  <Icon>
    <path d="M1.75 4.25c0-.6.5-1 1-1h3.1l1.4 1.5h5.9c.6 0 1 .4 1 1v6.5c0 .6-.4 1-1 1H2.75c-.5 0-1-.4-1-1v-8Z" />
  </Icon>
)

export const PlusIcon = (): React.JSX.Element => (
  <Icon>
    <path d="M8 3v10M3 8h10" />
  </Icon>
)

/** Two overlapping sheets: copy. */
export const CopyIcon = (): React.JSX.Element => (
  <Icon>
    <rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.5" />
    <path d="M10.75 5.25v-2c0-.6-.4-1-1-1h-6.5c-.6 0-1 .4-1 1v6.5c0 .6.4 1 1 1h2" />
  </Icon>
)

/** An arrow out of a tray: export (SF Symbols' square.and.arrow.up). */
export const ExportIcon = (): React.JSX.Element => (
  <Icon>
    <path d="M8 1.75v8M5 4.5 8 1.5l3 3" />
    <path d="M5.5 7H4c-.6 0-1 .4-1 1v5.25c0 .6.4 1 1 1h8c.6 0 1-.4 1-1V8c0-.6-.4-1-1-1h-1.5" />
  </Icon>
)

/** Three dots in a circle: more actions. */
export const MoreIcon = (): React.JSX.Element => (
  <Icon>
    <circle cx="8" cy="8" r="6.25" />
    <path d="M5 8h.01M8 8h.01M11 8h.01" strokeWidth="2" />
  </Icon>
)

/** A small downward chevron after a pop-up button's label. */
export const ChevronDownIcon = (): React.JSX.Element => (
  <Icon>
    <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
  </Icon>
)
