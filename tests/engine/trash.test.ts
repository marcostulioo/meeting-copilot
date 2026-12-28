import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { TRASH_RETENTION_DAYS, type Meeting } from '../../src/engine'
import { fixturePath, type TestEngine } from '../support/engine'
import {
  importReady,
  startWithFakeWhisperServer,
  transcriptAnswer,
  type FakeWhisperBehavior
} from '../support/fake-whisper'
import { appendBothInFrames, tone } from '../support/pcm'

const DAY_MS = 24 * 60 * 60 * 1000

/** Engines of a test, all on one data folder, so a later one is "the next launch". */
const engines: TestEngine[] = []
let dataDir: string | undefined
afterEach(async () => {
  for (const engine of engines.reverse()) await engine.dispose()
  engines.length = 0
  if (dataDir) await rm(dataDir, { recursive: true, force: true })
  dataDir = undefined
})

/** What time it is for the engines of the test; tests move it forward by hand. */
let nowMs: number
beforeEach(() => {
  nowMs = Date.parse('2026-12-01T10:00:00.000Z')
})
const clock = (): Date => new Date(nowMs)

const said = (...texts: string[]) =>
  transcriptAnswer(texts.map((text, i) => ({ start: i * 3, end: i * 3 + 3, text })))

async function startEngine(
  behavior: FakeWhisperBehavior = { inference: said('Bom dia.') },
  overrides: { audioRetentionCheckIntervalMs?: number } = {}
): Promise<TestEngine> {
  dataDir ??= await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
  const engine = await startWithFakeWhisperServer(behavior, { dataDir, clock, ...overrides })
  engines.push(engine)
  return engine
}

/** Two ready imported Meetings: one about the budget (to trash), one about the deadline. */
async function budgetAndDeadline(
  overrides: { audioRetentionCheckIntervalMs?: number } = {}
): Promise<{ t: TestEngine; budget: Meeting; deadline: Meeting }> {
  const t = await startEngine(
    { inference: [said('O orçamento foi aprovado.'), said('O prazo ficou para março.')] },
    overrides
  )
  const budget = await importReady(t)
  const deadline = await importReady(t)
  t.engine.renameMeeting(budget.id, 'Comitê de orçamento')
  t.engine.setUserNotes(budget.id, 'Ligar para o fornecedor')
  return { t, budget, deadline }
}

/** The audio files on disk for a Meeting, as `<meeting id>.<channel>.wav` in `audio/`. */
async function audioFilesOf(meetingId: string): Promise<string[]> {
  const files = await readdir(join(dataDir!, 'audio'))
  return files.filter((file) => file.startsWith(meetingId)).sort()
}

/** Records both Channels for a second, stops and waits until the Meeting is ready. */
async function recordReady(t: TestEngine): Promise<Meeting> {
  const meeting = await t.engine.startMeeting()
  appendBothInFrames(t.engine, meeting.id, { microphone: tone(1_000), system: tone(1_000) })
  await t.engine.stopMeeting(meeting.id)
  await t.waitForStage(meeting.id, 'ready')
  return meeting
}

const ids = (meetings: { id: string }[]): string[] => meetings.map((m) => m.id)

describe('moving a Meeting to the Trash', () => {
  test('hides it from the list, search, Folders, export and Copy as context', async () => {
    const { t, budget, deadline } = await budgetAndDeadline()
    const folder = t.engine.createFolder('Finanças')
    t.engine.moveMeeting(budget.id, folder.id)

    t.engine.trashMeeting(budget.id)

    expect(ids(t.engine.listMeetings())).toEqual([deadline.id])
    expect(ids(t.engine.listMeetingItems())).toEqual([deadline.id])
    expect(t.engine.listMeetings({ folderId: folder.id })).toEqual([])
    expect(t.engine.listFolders()).toEqual([{ ...folder, meetingCount: 0 }])
    expect(t.engine.getMeeting(budget.id)).toBeUndefined()
    for (const query of ['orçamento', 'comitê', 'fornecedor']) {
      expect(t.engine.searchMeetings(query)).toEqual([])
      expect(await t.engine.hybridSearch(query)).toEqual([])
    }
    expect(ids(t.engine.searchMeetings('prazo').map((h) => ({ id: h.meetingId })))).toEqual([
      deadline.id
    ])
    expect(() => t.engine.exportMarkdown(budget.id)).toThrow(/not found/)
    expect(() => t.engine.contextExport([budget.id, deadline.id])).toThrow(/not found/)
    expect(() => t.engine.meetingText(budget.id, 'transcript')).toThrow(/not found/)
  })

  test('lists it in the Trash with when it was moved there and when it will be purged', async () => {
    const { t, budget } = await budgetAndDeadline()

    t.engine.trashMeeting(budget.id)

    expect(t.engine.listTrash()).toEqual([
      expect.objectContaining({
        id: budget.id,
        title: 'Comitê de orçamento',
        trashedAt: '2026-12-01T10:00:00.000Z',
        purgeAt: '2026-12-31T10:00:00.000Z'
      })
    ])
    expect(TRASH_RETENTION_DAYS).toBe(30)
  })

  test('lists the last Meeting moved there first', async () => {
    const { t, budget, deadline } = await budgetAndDeadline()

    t.engine.trashMeeting(budget.id)
    nowMs += 1_000
    t.engine.trashMeeting(deadline.id)

    expect(ids(t.engine.listTrash())).toEqual([deadline.id, budget.id])
    expect(t.engine.listMeetings()).toEqual([])
  })

  test('tells listeners, and refuses changes to it until it is restored', async () => {
    const { t, budget } = await budgetAndDeadline()
    const folder = t.engine.createFolder('Finanças')

    t.engine.trashMeeting(budget.id)

    expect(t.events.at(-1)).toEqual({ type: 'meeting-trashed', meetingId: budget.id })
    expect(() => t.engine.renameMeeting(budget.id, 'Outro')).toThrow(/not found/)
    expect(() => t.engine.moveMeeting(budget.id, folder.id)).toThrow(/not found/)
    expect(() => t.engine.setUserNotes(budget.id, 'x')).toThrow(/not found/)
    await expect(t.engine.regenerateSummary(budget.id)).rejects.toThrow(/No Meeting/)
  })

  test('says whether an ID is a Meeting, one in the Trash or none', async () => {
    const { t, budget, deadline } = await budgetAndDeadline()

    t.engine.trashMeeting(budget.id)

    expect(t.engine.meetingPresence(deadline.id)).toBe('present')
    expect(t.engine.meetingPresence(budget.id)).toBe('trashed')
    expect(t.engine.meetingPresence('no-such-meeting')).toBe('unknown')
    await t.engine.deleteMeeting(budget.id)
    expect(t.engine.meetingPresence(budget.id)).toBe('unknown')
  })

  test('does nothing for an unknown Meeting or one already in the Trash', async () => {
    const { t, budget } = await budgetAndDeadline()
    t.engine.trashMeeting(budget.id)
    const eventsBefore = t.events.length

    t.engine.trashMeeting(budget.id)
    t.engine.trashMeeting('no-such-meeting')

    expect(t.events).toHaveLength(eventsBefore)
    expect(t.engine.listTrash()[0].trashedAt).toBe('2026-12-01T10:00:00.000Z')
  })

  test('stays in the Trash after the engine restarts', async () => {
    const { t, budget, deadline } = await budgetAndDeadline()
    t.engine.trashMeeting(budget.id)
    await t.engine.close()

    const next = await startEngine()

    expect(ids(next.engine.listMeetings())).toEqual([deadline.id])
    expect(ids(next.engine.listTrash())).toEqual([budget.id])
    expect(next.engine.searchMeetings('orçamento')).toEqual([])
  })

  test('refuses a Meeting being recorded, which goes on recording', async () => {
    const t = await startEngine()
    const meeting = await t.engine.startMeeting()

    expect(() => t.engine.trashMeeting(meeting.id)).toThrow(/recorded or processed.*delete it now/)

    expect(t.engine.listTrash()).toEqual([])
    expect(t.engine.getMeeting(meeting.id)?.stage).toBe('recording')
    appendBothInFrames(t.engine, meeting.id, { microphone: tone(500), system: tone(500) })
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')
  })

  test('refuses a Meeting being processed; deleting it now still works', async () => {
    const t = await startEngine({ inference: { ...said('Bom dia.'), delayMs: 2_000 } })
    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForEvent((e) => e.type === 'transcriber-started')

    expect(() => t.engine.trashMeeting(meeting.id)).toThrow(/recorded or processed/)
    await t.engine.deleteMeeting(meeting.id)

    expect(t.engine.meetingPresence(meeting.id)).toBe('unknown')
  })

  test('an interrupted Meeting can be trashed, and cannot be finished from the Trash', async () => {
    const first = await startEngine()
    const meeting = await first.engine.startMeeting()
    appendBothInFrames(first.engine, meeting.id, { microphone: tone(500), system: tone(500) })
    // Quitting mid-recording leaves it interrupted at the next launch, with its audio.
    await first.engine.close()
    const next = await startEngine()
    expect(next.engine.getMeeting(meeting.id)?.stage).toBe('interrupted')

    next.engine.trashMeeting(meeting.id)

    await expect(next.engine.finishMeeting(meeting.id)).rejects.toThrow()
    expect(await audioFilesOf(meeting.id)).toHaveLength(2)
    next.engine.restoreMeeting(meeting.id)
    expect(next.engine.getMeeting(meeting.id)?.stage).toBe('interrupted')
  })
})

describe('restoring a Meeting from the Trash', () => {
  test('brings it back as it was: list, search, Folder, notes and Summary', async () => {
    const { t, budget } = await budgetAndDeadline()
    const folder = t.engine.createFolder('Finanças')
    t.engine.moveMeeting(budget.id, folder.id)
    const before = t.engine.getMeeting(budget.id)
    t.engine.trashMeeting(budget.id)

    t.engine.restoreMeeting(budget.id)

    expect(t.events.at(-1)).toEqual({ type: 'meeting-restored', meetingId: budget.id })
    expect(t.engine.getMeeting(budget.id)).toEqual(before)
    expect(t.engine.listTrash()).toEqual([])
    expect(ids(t.engine.listMeetings({ folderId: folder.id }))).toEqual([budget.id])
    expect(t.engine.listFolders()[0].meetingCount).toBe(1)
    expect(t.engine.searchMeetings('fornecedor').map((h) => h.meetingId)).toEqual([budget.id])
    expect(t.engine.meetingPresence(budget.id)).toBe('present')
  })

  test('puts it in no Folder when its Folder was deleted meanwhile', async () => {
    const { t, budget } = await budgetAndDeadline()
    const folder = t.engine.createFolder('Finanças')
    t.engine.moveMeeting(budget.id, folder.id)
    t.engine.trashMeeting(budget.id)
    t.engine.deleteFolder(folder.id)

    t.engine.restoreMeeting(budget.id)

    expect(t.engine.getMeeting(budget.id)?.folder).toBeNull()
  })

  test('does nothing for a Meeting that is not in the Trash', async () => {
    const { t, budget } = await budgetAndDeadline()
    const eventsBefore = t.events.length

    t.engine.restoreMeeting(budget.id)
    t.engine.restoreMeeting('no-such-meeting')

    expect(t.events).toHaveLength(eventsBefore)
  })
})

describe('deleting from the Trash for good', () => {
  test('Delete Now removes a trashed Meeting and its kept audio, as a delete always did', async () => {
    const t = await startEngine()
    t.engine.updateSettings({ audioRetentionDays: null })
    const meeting = await recordReady(t)
    expect(await audioFilesOf(meeting.id)).toHaveLength(2)
    t.engine.trashMeeting(meeting.id)
    // The Trash keeps the audio, so restoring gives everything back.
    expect(await audioFilesOf(meeting.id)).toHaveLength(2)

    await t.engine.deleteMeeting(meeting.id)

    expect(t.events.at(-1)).toEqual({ type: 'meeting-deleted', meetingId: meeting.id })
    expect(t.engine.listTrash()).toEqual([])
    expect(t.engine.meetingPresence(meeting.id)).toBe('unknown')
    expect(await audioFilesOf(meeting.id)).toEqual([])
  })

  test('Empty Trash deletes every Meeting in it and nothing else', async () => {
    const t = await startEngine({
      inference: [said('Primeira.'), said('Segunda.'), said('Terceira.')]
    })
    const first = await importReady(t)
    const second = await importReady(t)
    const kept = await importReady(t)
    t.engine.trashMeeting(first.id)
    t.engine.trashMeeting(second.id)

    await t.engine.emptyTrash()

    expect(t.engine.listTrash()).toEqual([])
    expect(ids(t.engine.listMeetings())).toEqual([kept.id])
    const deleted = t.events.flatMap((e) => (e.type === 'meeting-deleted' ? [e.meetingId] : []))
    expect(deleted.sort()).toEqual([first.id, second.id].sort())
    expect(t.engine.searchMeetings('primeira')).toEqual([])
  })

  test('a Meeting in the Trash for 30 days is purged when the engine starts', async () => {
    const { t, budget, deadline } = await budgetAndDeadline()
    t.engine.trashMeeting(budget.id)
    nowMs += 10 * DAY_MS
    t.engine.trashMeeting(deadline.id)
    await t.engine.close()

    nowMs += 20 * DAY_MS
    const next = await startEngine()
    await next.waitForEvent((e) => e.type === 'meeting-deleted' && e.meetingId === budget.id)

    expect(ids(next.engine.listTrash())).toEqual([deadline.id])
    expect(next.engine.meetingPresence(budget.id)).toBe('unknown')
  })

  test('the hourly check purges a Meeting, its audio included, once its 30 days are up', async () => {
    const t = await startEngine(
      { inference: said('Bom dia.') },
      { audioRetentionCheckIntervalMs: 50 }
    )
    t.engine.updateSettings({ audioRetentionDays: null })
    const meeting = await recordReady(t)
    t.engine.trashMeeting(meeting.id)
    nowMs += 30 * DAY_MS - 1

    // Not yet: a few checks run, and it stays.
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(ids(t.engine.listTrash())).toEqual([meeting.id])

    nowMs += 1
    await t.waitForEvent((e) => e.type === 'meeting-deleted' && e.meetingId === meeting.id)
    expect(t.engine.listTrash()).toEqual([])
    expect(await audioFilesOf(meeting.id)).toEqual([])
    expect(existsSync(join(dataDir!, 'audio', `${meeting.id}.system.wav`))).toBe(false)
  })

  test('kept audio of a Meeting in the Trash still expires under the retention Setting', async () => {
    const first = await startEngine()
    first.engine.updateSettings({ audioRetentionDays: 7 })
    const meeting = await recordReady(first)
    first.engine.trashMeeting(meeting.id)
    await first.engine.close()

    nowMs += 8 * DAY_MS
    const next = await startEngine()

    expect(await audioFilesOf(meeting.id)).toEqual([])
    next.engine.restoreMeeting(meeting.id)
    expect(next.engine.getMeeting(meeting.id)?.audioKeptAt).toBeNull()
  })
})
