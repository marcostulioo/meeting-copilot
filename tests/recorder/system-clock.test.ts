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
