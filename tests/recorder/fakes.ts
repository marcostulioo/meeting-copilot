import type { Clock } from '../../src/recorder/recorder'

/** Stands in for the hidden capture window: records whether it is open. */
export class FakeCapture {
  isOpen = false
  opened = 0
  /** When set, open throws it, as a window that fails to be created would. */
  failToOpen: Error | undefined

  open(): void {
    if (this.failToOpen) throw this.failToOpen
    this.isOpen = true
    this.opened++
  }

  close(): void {
    this.isOpen = false
  }
}

/** A clock the test moves by hand; `every` callbacks run as time passes. */
export class ManualClock implements Clock {
  private time = 0
  private readonly timers = new Map<number, { everyMs: number; next: number; run: () => void }>()
  private nextId = 0

  now(): number {
    return this.time
  }

  set(time: number): void {
    this.time = time
  }

  every(everyMs: number, run: () => void): () => void {
    const id = this.nextId++
    this.timers.set(id, { everyMs, next: this.time + everyMs, run })
    return () => this.timers.delete(id)
  }

  /** Moves time forward, running each due callback at its time. */
  advance(ms: number): void {
    const end = this.time + ms
    for (;;) {
      const due = [...this.timers.values()]
        .filter((timer) => timer.next <= end)
        .sort((a, b) => a.next - b.next)[0]
      if (!due) break
      this.time = due.next
      due.next += due.everyMs
      due.run()
    }
    this.time = end
  }

  get activeTimers(): number {
    return this.timers.size
  }
}

/**
 * Stands in for Electron's `globalShortcut`: holds what this app registered and lets a test
 * say which shortcuts other apps (or macOS) already took. Like Electron's, `register` throws
 * for text that is not an accelerator; the tests only pass stored, valid ones.
 */
export class FakeShortcutRegistry {
  private readonly handlers = new Map<string, () => void>()
  /** Accelerators other apps hold: registering one fails. */
  readonly takenByOtherApps = new Set<string>()

  register(accelerator: string, onPress: () => void): boolean {
    if (this.takenByOtherApps.has(accelerator) || this.handlers.has(accelerator)) return false
    this.handlers.set(accelerator, onPress)
    return true
  }

  unregister(accelerator: string): void {
    this.handlers.delete(accelerator)
  }

  /** What this app holds right now. */
  get registered(): string[] {
    return [...this.handlers.keys()]
  }

  /** The User presses the shortcut anywhere in macOS. */
  press(accelerator: string): void {
    this.handlers.get(accelerator)?.()
  }
}
