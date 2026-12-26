import type { KnownCallApp } from './types'

/**
 * Apps whose use of the microphone means a call (ticket 31), by macOS bundle id. The User edits
 * the list in Settings (`callApps`); this is what it starts with, plus the names to show.
 */
export const KNOWN_CALL_APPS: readonly KnownCallApp[] = [
  { bundleId: 'us.zoom.xos', name: 'Zoom', browser: false },
  { bundleId: 'com.microsoft.teams2', name: 'Microsoft Teams', browser: false },
  { bundleId: 'com.microsoft.teams', name: 'Microsoft Teams (classic)', browser: false },
  { bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack', browser: false },
  { bundleId: 'com.apple.FaceTime', name: 'FaceTime', browser: false },
  { bundleId: 'Cisco-Systems.Spark', name: 'Webex', browser: false },
  { bundleId: 'com.webex.meetingmanager', name: 'Webex Meetings', browser: false },
  { bundleId: 'com.hnc.Discord', name: 'Discord', browser: false },
  // Google Meet (and the web versions of the others) run in a browser.
  { bundleId: 'com.google.Chrome', name: 'Google Chrome', browser: true },
  { bundleId: 'com.apple.Safari', name: 'Safari', browser: true },
  { bundleId: 'company.thebrowser.Browser', name: 'Arc', browser: true },
  { bundleId: 'com.brave.Browser', name: 'Brave', browser: true },
  { bundleId: 'com.microsoft.edgemac', name: 'Microsoft Edge', browser: true },
  { bundleId: 'org.mozilla.firefox', name: 'Firefox', browser: true }
]

/** The call apps Settings start with: every known one. */
export const DEFAULT_CALL_APPS: readonly string[] = KNOWN_CALL_APPS.map((app) => app.bundleId)

/** More than anyone needs; keeps a pasted mistake from growing the Settings without bound. */
const MAX_CALL_APPS = 100
const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.-]*$/

/** Bundle ids are case-insensitive on macOS. */
export const sameBundleId = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export const knownCallApp = (bundleId: string): KnownCallApp | undefined =>
  KNOWN_CALL_APPS.find((app) => sameBundleId(app.bundleId, bundleId))

/**
 * Checks and tidies the call apps from Settings: each trimmed, blank lines and repeats (in any
 * case) dropped, the User's order kept. Throws a reason the User can read.
 */
export function parseCallApps(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error('The call apps must be a list of bundle ids')
  }
  const apps: string[] = []
  for (const item of value as string[]) {
    const bundleId = item.trim()
    if (bundleId === '' || apps.some((app) => sameBundleId(app, bundleId))) continue
    if (!BUNDLE_ID.test(bundleId)) {
      throw new Error(
        `"${bundleId}" is not a bundle id (like us.zoom.xos): letters, digits, dots and hyphens`
      )
    }
    apps.push(bundleId)
  }
  if (apps.length > MAX_CALL_APPS) throw new Error(`At most ${MAX_CALL_APPS} call apps`)
  return apps
}
