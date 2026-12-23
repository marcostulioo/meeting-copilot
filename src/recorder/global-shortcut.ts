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

export interface GlobalShortcutOptions {
  engine: Pick<MeetingEngine, 'getGlobalShortcut' | 'setGlobalShortcut'>
  registry: ShortcutRegistry
  /** What pressing it does: start or stop a Meeting. */
  onPress: () => void
}

/**
 * The global shortcut that starts and stops a Meeting: the one saved in the engine, registered
 * when this is created, and changed only once the new one could be registered, so the User is
 * never left without the shortcut they had because they picked one another app holds.
 */
export function createGlobalShortcut({
  engine,
  registry,
  onPress
}: GlobalShortcutOptions): GlobalShortcut {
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

  const saved = engine.getGlobalShortcut()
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
      if (!tryRegister(next)) {
        const fallback = status.registered
          ? `${status.label} is still the shortcut.`
          : 'No shortcut starts a Meeting until you choose a free one.'
        throw new Error(
          `${acceleratorSymbols(next)} is already used by another app or by macOS. ${fallback}`
        )
      }
      try {
        engine.setGlobalShortcut(next)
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
