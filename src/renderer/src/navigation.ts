import { useEffect, useRef } from 'react'
import type { Navigation } from '../../shared/ipc'

/**
 * Follows where the main process asks this window to go: once when the window opens (it may
 * have been opened for that, e.g. the menu bar's recent Meetings) and every time it asks again
 * while the window is open. The request waits in the main process until the window takes it,
 * so one sent while the page still loads is not lost.
 */
export function useNavigation(onNavigate: (navigation: Navigation) => void): void {
  const api = window.meetingCopilot
  // The latest handler, so the subscription stays put while the window re-renders.
  const handler = useRef(onNavigate)
  handler.current = onNavigate

  useEffect(() => {
    // No "still mounted" guard: React's development double effect would drop the first answer,
    // which already took the request. Setting state after unmounting does nothing anyway.
    const take = (): void =>
      void api.takeNavigation().then(
        (navigation) => navigation && handler.current(navigation),
        () => {}
      )
    take()
    return api.onNavigationRequested(take)
  }, [api])
}
