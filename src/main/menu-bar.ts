import { app, globalShortcut, Notification, systemPreferences } from 'electron'
import type { MeetingEngine } from '../engine'
import { createGlobalShortcut, type GlobalShortcut } from '../recorder/global-shortcut'
import { devCommandsEnabled, takeDevCommand, type DevCommand } from '../recorder/dev-command'
import { createRecorder, type Recorder } from '../recorder/recorder'
import { trayView, type RecentMeeting, type TrayAction } from '../recorder/tray-view'
import { needsPermission } from '../recorder/warnings'
import type { CallDetection } from '../recorder/call-detection'
import { startCallDetection } from './call-detection'
import { captureWindow } from './capture-window'
import { createTray } from './tray'
import {
  closeAllWindows,
  openHistoryWindow,
  openSettingsWindow,
  showProvisionalTranscriptWindow
} from './windows'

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
  markShortcut: GlobalShortcut
  callDetection: CallDetection
  /** Lists the recent Meetings again, e.g. after one was renamed (no engine event says so). */
  refreshRecentMeetings(): void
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
            openSettingsWindow('recording')
          })
          notification.on('close', forget)
        }
        notification.show()
      }
    }
  })

  // Offers to record calls and stops Meetings whose call ended, while its Settings are on.
  const callDetection = startCallDetection(engine, recorder)

  const toggle = (): void => void recorder.toggle()
  const actions: Record<Exclude<TrayAction, 'open-meeting'>, () => void> = {
    toggle,
    'show-provisional-transcript': () =>
      void showProvisionalTranscriptWindow(engine.getFloatingWindowMode()),
    'open-history': () => void openHistoryWindow(),
    'open-settings': () => void openSettingsWindow(),
    'open-permissions': () => void openSettingsWindow('recording'),
    quit: () => app.quit()
  }
  const tray = createTray((entry) =>
    entry.action === 'open-meeting'
      ? void openHistoryWindow(entry.meetingId)
      : actions[entry.action]()
  )
  // Starts and stops a Meeting from any app; the User changes it in Settings.
  const shortcut = createGlobalShortcut({ engine, registry: globalShortcut, onPress: toggle })
  if (!shortcut.status.registered) {
    console.warn(`[menu bar] ${shortcut.status.accelerator} is in use by another app`)
  }
  // Marks a moment of the Meeting being recorded, from any app (the call's, usually).
  const markShortcut = createGlobalShortcut({
    engine,
    registry: globalShortcut,
    onPress: () => recorder.markMoment(),
    purpose: 'mark-moment'
  })
  if (!markShortcut.status.registered) {
    console.warn(`[menu bar] ${markShortcut.status.accelerator} is in use by another app`)
  }

  // The latest Meetings for the menu, read again only when the engine says they changed. One
  // more than shown, since the Meeting being recorded is left out.
  const latestMeetings = (): RecentMeeting[] =>
    engine
      .listMeetings()
      .slice(0, 4)
      .map(({ id, title, createdAt }) => ({ id, title, createdAt }))
  let recentMeetings = latestMeetings()
  const render = (): void =>
    tray.show(
      trayView(recorder.state, { now: Date.now(), shortcut: shortcut.status, recentMeetings })
    )
  const refreshRecentMeetings = (): void => {
    recentMeetings = latestMeetings()
    render()
  }
  engine.subscribe((event) => {
    if (
      event.type === 'meeting-stage-changed' ||
      event.type === 'meeting-deleted' ||
      event.type === 'meeting-trashed' ||
      event.type === 'meeting-restored'
    ) {
      refreshRecentMeetings()
    }
  })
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

  // Running from source (or packaged, with MEETING_COPILOT_DEV_COMMANDS=1), `kill -USR2 <pid>`
  // toggles recording, or runs the command written in the data folder's command file:
  // scripts/check-capture.sh and the memory benchmark use it, since nothing else can press the
  // shortcut or click the menu bar (see dev-command.ts).
  if (devCommandsEnabled({ isPackaged: app.isPackaged, env: process.env })) {
    const runDevCommand = (command: DevCommand): void => {
      if (command.type === 'toggle') toggle()
      else if (command.type === 'open-history') openHistoryWindow()
      else if (command.type === 'close-windows') closeAllWindows()
      else if (command.type === 'call-detection') {
        engine.updateSettings({ offerToRecordCalls: command.on })
        callDetection.settingsChanged()
      } else if (command.type === 'search') {
        engine.hybridSearch(command.query).then(
          (hits) => console.info(`[menu bar] search found ${hits.length} hits`),
          (error) => console.warn(`[menu bar] ${error}`)
        )
      } else engine.importFile(command.path).catch((error) => console.warn(`[menu bar] ${error}`))
    }
    process.on('SIGUSR2', () => {
      const { command, contents } = takeDevCommand(app.getPath('userData'))
      console.info(
        `[menu bar] SIGUSR2: ${command?.type ?? `unknown command "${contents?.trim()}"`}`
      )
      if (command) runDevCommand(command)
    })
  }

  app.on('will-quit', () => globalShortcut.unregisterAll())
  // scripts/check-capture.sh waits for this line before sending SIGUSR2.
  console.info('[menu bar] ready')
  return { recorder, shortcut, markShortcut, callDetection, refreshRecentMeetings }
}
