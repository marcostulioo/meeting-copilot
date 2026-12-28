import { describe, expect, test } from 'vitest'
import { daysLeft, daysLeftText, trashedOnText } from '../../src/renderer/src/trash-view'

const purgeAt = '2026-12-31T10:00:00.000Z'
const at = (iso: string): Date => new Date(iso)

describe('days left in the Trash', () => {
  test('counts whole days, any part of a day counting as one', () => {
    expect(daysLeft(purgeAt, at('2026-12-01T10:00:00.000Z'))).toBe(30)
    expect(daysLeft(purgeAt, at('2026-12-01T10:00:01.000Z'))).toBe(30)
    expect(daysLeft(purgeAt, at('2026-12-30T10:00:00.000Z'))).toBe(1)
    expect(daysLeft(purgeAt, at('2026-12-31T09:00:00.000Z'))).toBe(1)
  })

  test('is never below zero once the purge is due', () => {
    expect(daysLeft(purgeAt, at('2026-12-31T10:00:00.000Z'))).toBe(0)
    expect(daysLeft(purgeAt, at('2027-01-05T10:00:00.000Z'))).toBe(0)
  })

  test('reads as days, one day, or as about to go', () => {
    expect(daysLeftText(purgeAt, at('2026-12-01T10:00:00.000Z'))).toBe('30 days left')
    expect(daysLeftText(purgeAt, at('2026-12-30T12:00:00.000Z'))).toBe('1 day left')
    expect(daysLeftText(purgeAt, at('2026-12-31T11:00:00.000Z'))).toBe('Deleted within the hour')
  })

  test('says the day it was moved to the Trash', () => {
    const day = new Date('2026-12-20T10:00:00.000Z').toLocaleDateString(undefined, {
      dateStyle: 'medium'
    })
    expect(trashedOnText('2026-12-20T10:00:00.000Z')).toBe(`Deleted ${day}`)
  })
})
