import type { SettingsPane } from '../../shared/ipc'

/*
 * Sidebar icons of the Settings window. SF Symbols may only be drawn by Apple's own frameworks
 * (the menus use them through Electron), so web content draws its own, at SF-like weights:
 * 16 pt, 1.5 pt strokes, round caps, in the label colour.
 */
const paths: Record<SettingsPane, React.ReactNode> = {
  // A gear.
  general: (
    <>
      <circle cx="8" cy="8" r="2.25" />
      <path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.58 3.58l1.06 1.06M11.36 11.36l1.06 1.06M3.58 12.42l1.06-1.06M11.36 4.64l1.06-1.06" />
      <circle cx="8" cy="8" r="4.75" />
    </>
  ),
  // A microphone.
  recording: (
    <>
      <rect x="5.75" y="1.75" width="4.5" height="8" rx="2.25" />
      <path d="M3.5 7.75a4.5 4.5 0 0 0 9 0M8 12.25v2" />
    </>
  ),
  // A waveform.
  transcription: <path d="M2 7v2M4.75 5v6M7.5 2.5v11M10.25 5v6M13 6.5v3" />,
  // Lines of text, the last one short.
  summary: <path d="M2.5 3.5h11M2.5 6.5h11M2.5 9.5h11M2.5 12.5h6.5" />,
  // A phone handset.
  calls: (
    <path d="M5.2 2.2 3.4 2.6c-.6.2-1 .8-.9 1.4.5 4.7 4.8 9 9.5 9.5.6.1 1.2-.3 1.4-.9l.4-1.8-2.9-1.4-1.3 1.3a7 7 0 0 1-3.1-3.1l1.3-1.3z" />
  ),
  // A sparkle: an assistant.
  assistant: (
    <path d="M8 1.75c.4 3 1.25 3.85 4.25 4.25-3 .4-3.85 1.25-4.25 4.25-.4-3-1.25-3.85-4.25-4.25 3-.4 3.85-1.25 4.25-4.25zM12.5 10.25c.2 1.4.6 1.8 2 2-1.4.2-1.8.6-2 2-.2-1.4-.6-1.8-2-2 1.4-.2 1.8-.6 2-2z" />
  )
}

export function PaneIcon({ pane }: { pane: SettingsPane }): React.JSX.Element {
  return (
    <svg
      className="pane-icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[pane]}
    </svg>
  )
}
