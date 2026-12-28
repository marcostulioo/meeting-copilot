/**
 * The few sidebar icons, drawn like SF Symbols (a 1.5 px stroke in the text colour) since a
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
