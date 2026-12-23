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
   * Makes `accelerator` the shortcut: registered first, then the old one let go of and the new
   * one saved. Throws a reason the User can read when it is not a shortcut or another app holds
   * it; the old one then stays, registered and saved as it was.
   */
  change(accelerator: string): ShortcutStatus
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

  const saved = engine.getGlobalShortcut()
  let status = statusOf(saved, tryRegister(saved))

  return {
    get status() {
      return status
    },

    change(accelerator) {
      const next = normalizeShortcut(accelerator)
      if (next === status.accelerator && status.registered) return status
      if (!tryRegister(next)) {
        const fallback = status.registered
          ? `${status.label} is still the shortcut.`
          : 'No shortcut starts a Meeting until you choose a free one.'
        throw new Error(
          `${acceleratorSymbols(next)} is already used by another app or by macOS. ${fallback}`
        )
      }
      if (status.registered && next !== status.accelerator) registry.unregister(status.accelerator)
      engine.setGlobalShortcut(next)
      status = statusOf(next, true)
      for (const listener of listeners) listener(status)
      return status
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    dispose() {
      if (status.registered) registry.unregister(status.accelerator)
      listeners.clear()
    }
  }
}
