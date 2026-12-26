import { afterEach, expect, test, vi } from 'vitest'
import { systemClock } from '../../src/recorder/recorder'

afterEach(() => {
  vi.useRealTimers()
})

test('the system clock reads the time and repeats a callback until stopped', () => {
  vi.useFakeTimers({ now: 5_000 })
  const run = vi.fn()

  expect(systemClock.now()).toBe(5_000)
  const stop = systemClock.every(1_000, run)
  vi.advanceTimersByTime(2_500)
  stop()
  vi.advanceTimersByTime(2_000)

  expect(run).toHaveBeenCalledTimes(2)
})

test('the system clock runs a callback once after a delay, unless canceled first', () => {
  vi.useFakeTimers({ now: 0 })
  const once = vi.fn()
  const canceled = vi.fn()

  systemClock.after(1_000, once)
  const cancel = systemClock.after(1_000, canceled)
  cancel()
  vi.advanceTimersByTime(5_000)

  expect(once).toHaveBeenCalledTimes(1)
  expect(canceled).not.toHaveBeenCalled()
})
