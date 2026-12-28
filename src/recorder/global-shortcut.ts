import { normalizeShortcut, type MeetingEngine } from '../engine'
import type { ShortcutStatus } from '../shared/ipc'
import { acceleratorSymbols } from './tray-view'

export type { ShortcutStatus } from '../shared/ipc'

/** Where global shortcuts are registered: Electron's `globalShortcut` in the app. */
export interface ShortcutRegistry {
  /** False when another app (or macOS) holds it; Electron throws for text it cannot read. */
  register(accelerator: string, onPress: () => void): boolean
  unregister(accelerator: string): void
}

export interface GlobalShortcut {
  readonly status: ShortcutStatus
  /**
   * Makes `accelerator` the shortcut: registered first, then saved, then the old one let go of.
   * Throws a reason the User can read when it is not a shortcut, another app holds it or it
   * cannot be saved; the old one then stays as it was.
   */
  change(accelerator: string): ShortcutStatus
  /**
   * Lets go of the shortcut for now, without changing it, while the Settings window listens for
   * a new one: registered, macOS would hand the key press to this app's shortcut (starting a
   * Meeting) instead of to the window.
   */
  pause(): void
  /** Registers the shortcut again after `pause` (a change made meanwhile already is). */
  resume(): void
  subscribe(listener: (status: ShortcutStatus) => void): () => void
  /** Lets go of the shortcut. */
  dispose(): void
}

/**
 * What a global shortcut does: start and stop a Meeting (the default), or mark a moment of the
 * Meeting being recorded. Each is saved apart in the engine.
 */
export type ShortcutPurpose = 'toggle-recording' | 'mark-moment'

export interface GlobalShortcutOptions {
  engine: Pick<
    MeetingEngine,
    'getGlobalShortcut' | 'setGlobalShortcut' | 'getMarkShortcut' | 'setMarkShortcut'
  >
  registry: ShortcutRegistry
  /** What pressing it does: start or stop a Meeting, or mark a moment. */
  onPress: () => void
  purpose?: ShortcutPurpose
}

/** Where each purpose's shortcut is saved, and what the User is left with when none works. */
const PURPOSES = {
  'toggle-recording': {
    load: (engine: GlobalShortcutOptions['engine']) => engine.getGlobalShortcut(),
    save: (engine: GlobalShortcutOptions['engine'], accelerator: string) =>
      engine.setGlobalShortcut(accelerator),
    none: 'No shortcut starts a Meeting until you choose a free one.',
    does: 'starts and stops a Meeting',
    other: 'mark-moment'
  },
  'mark-moment': {
    load: (engine: GlobalShortcutOptions['engine']) => engine.getMarkShortcut(),
    save: (engine: GlobalShortcutOptions['engine'], accelerator: string) =>
      engine.setMarkShortcut(accelerator),
    none: 'No shortcut marks a moment until you choose a free one.',
    does: 'marks a moment',
    other: 'toggle-recording'
  }
} as const

/**
 * A global shortcut (the one that starts and stops a Meeting, or the Mark moment one): the one
 * saved in the engine, registered when this is created, and changed only once the new one
 * could be registered, so the User is never left without the shortcut they had because they
 * picked one another app holds.
 */
export function createGlobalShortcut({
  engine,
  registry,
  onPress,
  purpose = 'toggle-recording'
}: GlobalShortcutOptions): GlobalShortcut {
  const saving = PURPOSES[purpose]
  const listeners = new Set<(status: ShortcutStatus) => void>()
  const statusOf = (accelerator: string, registered: boolean): ShortcutStatus => ({
    accelerator,
    label: acceleratorSymbols(accelerator),
    registered
  })
  const tryRegister = (accelerator: string): boolean => {
    try {
      return registry.register(accelerator, onPress)
    } catch {
      return false
    }
  }

  const notify = (): void => {
    for (const listener of listeners) listener(status)
  }

  const saved = saving.load(engine)
  let status = statusOf(saved, tryRegister(saved))
  let paused = false

  return {
    get status() {
      return status
    },

    change(accelerator) {
      const next = normalizeShortcut(accelerator)
      const held = status.registered && !paused
      if (next === status.accelerator && held) return status
      // This app holds the other shortcut, so registering it would fail as if another app did.
      const other = PURPOSES[saving.other]
      if (next === other.load(engine)) {
        throw new Error(`${acceleratorSymbols(next)} already ${other.does}: choose another`)
      }
      if (!tryRegister(next)) {
        const fallback = status.registered ? `${status.label} is still the shortcut.` : saving.none
        throw new Error(
          `${acceleratorSymbols(next)} is already used by another app or by macOS. ${fallback}`
        )
      }
      try {
        saving.save(engine, next)
      } catch (error) {
        registry.unregister(next)
        throw error
      }
      if (held) registry.unregister(status.accelerator)
      paused = false
      status = statusOf(next, true)
      notify()
      return status
    },

    pause() {
      if (paused) return
      paused = true
      if (status.registered) registry.unregister(status.accelerator)
    },

    resume() {
      if (!paused) return
      paused = false
      const registered = tryRegister(status.accelerator)
      if (registered === status.registered) return
      status = statusOf(status.accelerator, registered)
      notify()
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    dispose() {
      if (status.registered && !paused) registry.unregister(status.accelerator)
      listeners.clear()
    }
  }
}
