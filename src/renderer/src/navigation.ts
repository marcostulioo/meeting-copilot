import { useEffect, useRef } from 'react'
import type { Navigation } from '../../shared/ipc'

/**
 * Follows where the main process asks this window to go: a request sent while the window was
 * opening (e.g. for the menu bar's recent Meetings) as soon as it subscribes, then each one while
 * it is open.
 */
export function useNavigation(onNavigate: (navigation: Navigation) => void): void {
  const api = window.meetingCopilot
  // The latest handler, so the subscription stays put while the window re-renders.
  const handler = useRef(onNavigate)
  handler.current = onNavigate

  useEffect(() => api.onNavigate((navigation) => handler.current(navigation)), [api])
}
