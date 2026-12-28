import './tokens.css'
import './styles.css'
import './speakers.css'
import './history.css'
import './detail.css'
import './action-items.css'
import './ribbon.css'
import './summary-templates.css'
import './participants.css'
import './trash.css'
import './deep-links.css'
import './settings.css'
import './command-bar.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HistoryWindow } from './HistoryWindow'
import { ProvisionalTranscriptWindow } from './ProvisionalTranscriptWindow'
import { SettingsWindow } from './SettingsWindow'
import { SetupWindow } from './SetupWindow'

// Every window loads this page; the main process names the one to show in the URL hash.
const pages: Record<string, () => React.JSX.Element> = {
  '#settings': SettingsWindow,
  '#live': ProvisionalTranscriptWindow,
  '#setup': SetupWindow
}
const Page = pages[window.location.hash] ?? HistoryWindow

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>
)
