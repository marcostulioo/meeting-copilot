import './styles.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HistoryWindow } from './HistoryWindow'
import { LiveTranscriptWindow } from './LiveTranscriptWindow'
import { SettingsWindow } from './SettingsWindow'

// Every window loads this page; the main process names the one to show in the URL hash.
const pages: Record<string, () => React.JSX.Element> = {
  '#settings': SettingsWindow,
  '#live': LiveTranscriptWindow
}
const Page = pages[window.location.hash] ?? HistoryWindow

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>
)
