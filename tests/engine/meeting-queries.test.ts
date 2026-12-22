import { afterEach, expect, test, vi } from 'vitest'
import type { EngineEvent } from '../../src/engine'
import { fixturePath, startTestEngine, type TestEngine } from '../support/engine'

let t: TestEngine
afterEach(async () => {
  await t?.dispose()
  vi.restoreAllMocks()
})

test('has no Meeting for an unknown id', async () => {
  t = await startTestEngine()
  expect(t.engine.getMeeting('no-such-meeting')).toBeUndefined()
})

test('keeps notifying the other listeners when one of them throws', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  t = await startTestEngine()
  t.engine.subscribe(() => {
    throw new Error('listener bug')
  })
  const seenAfter: EngineEvent[] = []
  t.engine.subscribe((event) => seenAfter.push(event))

  const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))

  expect(seenAfter).toContainEqual({
    type: 'meeting-stage-changed',
    meetingId: meeting.id,
    stage: 'transcribing'
  })
})

test('refuses searches, renames and deletions once closed', async () => {
  t = await startTestEngine()
  await t.engine.close()

  expect(() => t.engine.searchMeetings('orçamento')).toThrow(/engine has been closed/)
  expect(() => t.engine.renameMeeting('any', 'Planning')).toThrow(/engine has been closed/)
  await expect(t.engine.deleteMeeting('any')).rejects.toThrow(/engine has been closed/)
})
