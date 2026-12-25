import { describe, expect, test } from 'vitest'
import type { Meeting, MeetingStage } from '../../src/engine'
import { opensHistoryAtLaunch } from '../../src/recorder/launch'

const meeting = (stage: MeetingStage): Meeting => ({
  id: stage,
  source: 'live',
  stage,
  failureReason: null,
  title: null,
  createdAt: '2026-12-23T10:00:00.000Z',
  durationMs: null,
  mainLanguage: null,
  summaryFailureReason: null,
  audioKeptAt: null,
  folder: null
})

describe('at launch', () => {
  test('the app stays in the menu bar only', () => {
    expect(opensHistoryAtLaunch([])).toBe(false)
    expect(opensHistoryAtLaunch([meeting('ready'), meeting('failed')])).toBe(false)
  })

  test('the history window opens when a Meeting was interrupted, so its banner is seen', () => {
    expect(opensHistoryAtLaunch([meeting('ready'), meeting('interrupted')])).toBe(true)
  })
})
