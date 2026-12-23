import { app, globalShortcut, Notification, systemPreferences } from 'electron'
import type { MeetingEngine } from '../engine'
import { createGlobalShortcut, type GlobalShortcut } from '../recorder/global-shortcut'
import { createRecorder, type Recorder } from '../recorder/recorder'
import { trayView, type TrayAction } from '../recorder/tray-view'
import { needsPermission } from '../recorder/warnings'
import { captureWindow } from './capture-window'
import { createTray } from './tray'
import { openHistoryWindow, openSettingsWindow, showProvisionalTranscriptWindow } from './windows'

/**
 * The menu bar: the tray icon and its menu, the global shortcut and the notifications, all
 * wired to one recorder. Thin glue: the recorder, the global shortcut and the tray view hold
 * the decisions.
 */
/** Notifications whose click does something, kept from garbage collection until dealt with. */
const shownNotifications = new Set<Notification>()

export function startMenuBar(engine: MeetingEngine): {
  recorder: Recorder
  shortcut: GlobalShortcut
} {
  const recorder = createRecorder({
    engine,
    capture: captureWindow({
      onFrame: (channel, samples) => recorder.appendFrame(channel, samples),
      onReport: (report) => {
        console.info(`[capture] ${report.channel} ${report.type}`)
        recorder.reportCapture(report)
      },
      onCaptureFailed: (message) => recorder.captureFailed(message)
    }),
    notify: (warning) => {
      console.warn(`[recorder] ${warning.message}`)
      if (Notification.isSupported()) {
        const notification = new Notification({ title: 'Meeting Copilot', body: warning.message })
        if (needsPermission(warning)) {
          // Held until it is dealt with: a collected Notification never reports the click.
          shownNotifications.add(notification)
          const forget = (): void => void shownNotifications.delete(notification)
          notification.on('click', () => {
            forget()
            openSettingsWindow()
          })
          notification.on('close', forget)
        }
        notification.show()
      }
    }
  })

  const toggle = (): void => void recorder.toggle()
  const actions: Record<TrayAction, () => void> = {
    toggle,
    'show-provisional-transcript': () => void showProvisionalTranscriptWindow(),
    'open-history': () => void openHistoryWindow(),
    'open-settings': () => void openSettingsWindow(),
    quit: () => app.quit()
  }
  const tray = createTray((action) => actions[action]())
  // Starts and stops a Meeting from any app; the User changes it in Settings.
  const shortcut = createGlobalShortcut({ engine, registry: globalShortcut, onPress: toggle })
  if (!shortcut.status.registered) {
    console.warn(`[menu bar] ${shortcut.status.accelerator} is in use by another app`)
  }

  const render = (): void =>
    tray.show(trayView(recorder.state, { now: Date.now(), shortcut: shortcut.status }))
  shortcut.subscribe(render)
  let lastStatus = recorder.state.status
  recorder.subscribe((state) => {
    if (state.status !== lastStatus) {
      lastStatus = state.status
      console.info(`[recorder] ${state.status}${'meetingId' in state ? ` ${state.meetingId}` : ''}`)
      if (state.status === 'starting') {
        // There is no API for System Audio Recording's status; the capture reports it.
        const microphone = systemPreferences.getMediaAccessStatus('microphone')
        console.info(`[capture] microphone access: ${microphone}`)
      }
    }
    render()
  })
  render()

  // Running from source, `kill -USR2 <pid>` toggles recording: the scripted manual capture
  // check (scripts/check-capture.sh) uses it, since nothing else can press the shortcut.
  if (!app.isPackaged) process.on('SIGUSR2', toggle)

  app.on('will-quit', () => globalShortcut.unregisterAll())
  // scripts/check-capture.sh waits for this line before sending SIGUSR2.
  console.info('[menu bar] ready')
  return { recorder, shortcut }
}
