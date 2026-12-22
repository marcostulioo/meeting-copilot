import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { fixturePath, startTestEngine, type TestEngine } from '../support/engine'
import {
  importReady,
  startWithFakeWhisperServer,
  startWithTranscripts,
  transcriptAnswer
} from '../support/fake-whisper'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

describe('deleting a Meeting', () => {
  test('removes the Meeting, its Final Transcript and its search entries, keeping the others', async () => {
    t = await startWithTranscripts(
      [{ start: 0, end: 3, text: 'O orçamento foi aprovado.' }],
      [{ start: 0, end: 3, text: 'O orçamento ficou para depois.' }]
    )
    const doomed = await importReady(t)
    const kept = await importReady(t)
    t.engine.renameMeeting(doomed.id, 'Comitê de orçamento')

    await t.engine.deleteMeeting(doomed.id)

    expect(t.engine.getMeeting(doomed.id)).toBeUndefined()
    expect(t.engine.listMeetings().map((m) => m.id)).toEqual([kept.id])
    expect(t.engine.searchMeetings('orçamento').map((hit) => hit.meetingId)).toEqual([kept.id])
    expect(t.engine.searchMeetings('comitê')).toEqual([])
    expect(t.engine.searchMeetings('aprovado')).toEqual([])
    expect(t.engine.getMeeting(kept.id)?.finalTranscript).toHaveLength(1)
  })

  test('tells listeners the Meeting is gone', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia.' }])
    const meeting = await importReady(t)

    await t.engine.deleteMeeting(meeting.id)

    expect(t.events.at(-1)).toEqual({ type: 'meeting-deleted', meetingId: meeting.id })
  })

  test('stays deleted after the engine restarts', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
    const meeting = await importReady(t)
    await t.engine.deleteMeeting(meeting.id)
    const { dataDir } = t
    await t.engine.close()

    const reopened = await startTestEngine({ dataDir })
    try {
      expect(reopened.engine.listMeetings()).toEqual([])
      expect(reopened.engine.searchMeetings('bom dia')).toEqual([])
    } finally {
      await reopened.dispose()
    }
  })

  test('does nothing for a Meeting that does not exist', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia.' }])
    const meeting = await importReady(t)
    const eventsBefore = t.events.length

    await t.engine.deleteMeeting('no-such-meeting')

    expect(t.engine.listMeetings().map((m) => m.id)).toEqual([meeting.id])
    expect(t.events).toHaveLength(eventsBefore)
  })

  describe('while it is still transcribing', () => {
    const stagesOf = (meetingId: string): string[] =>
      t!.events.flatMap((e) =>
        e.type === 'meeting-stage-changed' && e.meetingId === meetingId ? [e.stage] : []
      )

    async function importAndDeleteWhileTranscribing(): Promise<{ id: string; audio: string }> {
      const meeting = await t!.engine.importFile(fixturePath('planning-pt-br.m4a'))
      // The transcriber starts once the audio has been decoded to a temporary file.
      await t!.waitForEvent((e) => e.type === 'transcriber-started')
      const audio = join(t!.dataDir, 'tmp', `${meeting.id}.wav`)
      expect(existsSync(audio)).toBe(true)
      await t!.engine.deleteMeeting(meeting.id)
      return { id: meeting.id, audio }
    }

    test('deletes its audio and drops the Final Transcript when it arrives', async () => {
      const said = (text: string) => [{ start: 0, end: 3, text }]
      t = await startWithFakeWhisperServer({
        inference: [
          { ...transcriptAnswer(said('Primeira reunião.')), delayMs: 300 },
          // Answered after the first one, so once it is ready the first job has ended.
          { ...transcriptAnswer(said('Segunda reunião.')), delayMs: 600 }
        ]
      })

      const deleted = await importAndDeleteWhileTranscribing()
      expect(existsSync(deleted.audio)).toBe(false)
      const next = await importReady(t)

      expect(stagesOf(deleted.id)).toEqual(['transcribing'])
      expect(t.engine.listMeetings().map((m) => m.id)).toEqual([next.id])
      expect(t.engine.searchMeetings('primeira')).toEqual([])
    })

    test('does not report it as failed when the engine closes before the transcript', async () => {
      t = await startWithFakeWhisperServer({
        inference: { ...transcriptAnswer([{ start: 0, end: 3, text: 'Bom dia.' }]), delayMs: 5_000 }
      })
      const deleted = await importAndDeleteWhileTranscribing()

      // Closing stops whisper-server and waits for the transcription job to settle.
      await t.engine.close()

      expect(stagesOf(deleted.id)).toEqual(['transcribing'])
      const reopened = await startTestEngine({ dataDir: t.dataDir })
      try {
        expect(reopened.engine.listMeetings()).toEqual([])
      } finally {
        await reopened.dispose()
      }
    })
  })
})
