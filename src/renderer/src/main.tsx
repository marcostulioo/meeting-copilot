import './styles.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HistoryWindow } from './HistoryWindow'
import { SettingsWindow } from './SettingsWindow'

// Every window loads this page; the main process names the one to show in the URL hash.
const Page = window.location.hash === '#settings' ? SettingsWindow : HistoryWindow

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>
)
