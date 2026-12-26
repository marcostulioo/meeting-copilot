import { app, Notification } from 'electron'
import { join } from 'node:path'
import type { MeetingEngine } from '../engine'
import { createCallDetection, type CallDetection } from '../recorder/call-detection'
import { createCallWatcher } from '../recorder/call-watcher'
import type { Recorder } from '../recorder/recorder'
import { openHistoryWindow } from './windows'

/** The packaged app's bundle id (electron-builder.yml): never reported as a call. */
const OWN_BUNDLE_ID = 'io.github.marcostulioo.meetingcopilot'

/**
 * Where scripts/build-call-watcher.sh put the helper: Contents/Resources/bin when packaged
 * (electron-builder.yml's extraResources), out/bin next to out/main from source.
 */
const helperPath = (): string =>
  app.isPackaged
    ? join(process.resourcesPath, 'bin', 'call-watcher')
    : join(__dirname, '..', 'bin', 'call-watcher')

/** Notifications whose events matter, kept from garbage collection until dealt with. */
const shown = new Set<Notification>()

function keep(notification: Notification): () => void {
  shown.add(notification)
  return () => void shown.delete(notification)
}

/**
 * Call detection: the helper process, the offer to record and the "stopped" notification. Thin
 * glue: the decisions live in src/recorder/call-detection.ts.
 */
export function startCallDetection(engine: MeetingEngine, recorder: Recorder): CallDetection {
  return createCallDetection({
    settings: () => engine.getSettings(),
    recorder,
    createWatcher: ({ onAudio, onStatus }) =>
      createCallWatcher({
        helperPath: helperPath(),
        excludePid: process.pid,
        excludeBundles: [OWN_BUNDLE_ID],
        onAudio,
        onStatus(status) {
          console.info(
            `[calls] helper ${status.state}${'reason' in status ? `: ${status.reason}` : ''}`
          )
          onStatus(status)
        }
      }),
    offer(call, answer) {
      console.info(`[calls] offering to record ${call.name} (${call.bundleId})`)
      if (!Notification.isSupported()) return { close: () => {} }
      const notification = new Notification({
        title: 'Record this call?',
        body: `${call.name} is using the microphone. Click to record it as a Meeting.`,
        actions: [{ type: 'button', text: 'Record' }],
        closeButtonText: 'Not now'
      })
      const forget = keep(notification)
      notification.on('click', () => {
        forget()
        answer.accept()
      })
      notification.on('action', () => {
        forget()
        answer.accept()
      })
      notification.on('close', () => {
        forget()
        answer.dismiss()
      })
      notification.show()
      return {
        close() {
          forget()
          notification.close()
        }
      }
    },
    stoppedBecauseCallEnded(call) {
      console.info(`[calls] stopped the Meeting: the ${call.name} call ended`)
      if (!Notification.isSupported()) return
      const notification = new Notification({
        title: 'Meeting Copilot',
        body: `Stopped recording: the ${call.name} call ended. The transcript is on its way.`
      })
      const forget = keep(notification)
      notification.on('click', () => {
        forget()
        openHistoryWindow()
      })
      notification.on('close', forget)
      notification.show()
    }
  })
}
