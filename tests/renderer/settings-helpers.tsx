import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SettingsWindow } from '../../src/renderer/src/SettingsWindow'

/** The Settings panes as the sidebar names them. */
export type PaneName = 'General' | 'Recording' | 'Transcription' | 'Summary' | 'Calls' | 'Assistant'

/**
 * Renders the Settings window and opens one of its panes from the sidebar, as the User would.
 * Returns the user-event instance the clicks went through.
 */
export async function renderSettingsPane(
  pane: PaneName
): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  render(<SettingsWindow />)
  await user.click(await screen.findByRole('tab', { name: pane }))
  return user
}

/** The inline confirmation a Setting shows once its change is applied. */
export const findSaved = (): Promise<HTMLElement> => screen.findByRole('status')
