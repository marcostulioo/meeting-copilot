import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { DATABASE_FILE, openMeetingReader, type MeetingReader } from '../../src/engine'
import type { TestEngine } from '../support/engine'
import { importReady, startWithTranscripts } from '../support/fake-whisper'
import { chatCompletion, emptySummary } from '../support/fake-llm-server'

// The read-only view of the Meetings that processes outside the app (the MCP server) use. It
// reads the database a running app writes to, and never writes to it.

let t: TestEngine | undefined
let reader: MeetingReader | undefined
const tmpDirs: string[] = []
afterEach(async () => {
  reader?.close()
  reader = undefined
  await t?.dispose()
  t = undefined
  await Promise.all(tmpDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const emptyDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'meeting-reader-'))
  tmpDirs.push(dir)
  return dir
}

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex')

async function engineWithOneMeeting(): Promise<{ t: TestEngine; meetingId: string }> {
  const engine = await startWithTranscripts([
    { start: 0, end: 3, text: 'Bom dia a todos.' },
    { start: 3, end: 7.5, text: 'Precisamos fechar o orçamento do trimestre.' }
  ])
  engine.llm.answerWith(() => ({
    body: chatCompletion({
      ...emptySummary(),
      title: 'Planejamento',
      actionItems: [
        // A fresh database numbers the two Segments 1 and 2.
        { text: 'Fechar o orçamento', owner: 'Ana', dueDate: 'sexta', evidenceSegmentIds: [2] },
        { text: 'Revisar o plano', owner: null, dueDate: null, evidenceSegmentIds: [1] }
      ]
    })
  }))
  const meeting = await importReady(engine)
  return { t: engine, meetingId: meeting.id }
}

describe('the Meeting reader', () => {
  test('reads the Meetings of a running app as the engine shows them', async () => {
    const started = await engineWithOneMeeting()
    t = started.t
    reader = openMeetingReader(t.dataDir)

    expect(reader.listMeetings()).toEqual(t.engine.listMeetings())
    expect(reader.getMeeting(started.meetingId)).toEqual(t.engine.getMeeting(started.meetingId))
    expect(reader.searchMeetings('orçamento')).toEqual(t.engine.searchMeetings('orçamento'))
    expect(reader.getMeeting('no-such-meeting')).toBeUndefined()
  })

  test('lists every Action Item with the Meeting it came from', async () => {
    const started = await engineWithOneMeeting()
    t = started.t
    reader = openMeetingReader(t.dataDir)
    const meeting = t.engine.getMeeting(started.meetingId)!

    expect(reader.listActionItems()).toEqual([
      {
        meetingId: meeting.id,
        meetingTitle: 'Planejamento',
        meetingCreatedAt: meeting.createdAt,
        meetingFolder: null,
        summaryStale: false,
        actionItem: meeting.summary!.actionItems[0]
      },
      {
        meetingId: meeting.id,
        meetingTitle: 'Planejamento',
        meetingCreatedAt: meeting.createdAt,
        meetingFolder: null,
        summaryStale: false,
        actionItem: meeting.summary!.actionItems[1]
      }
    ])
  })

  test('reads Folders and keeps the Meetings of one, as the engine does', async () => {
    const started = await engineWithOneMeeting()
    t = started.t
    reader = openMeetingReader(t.dataDir)
    const clients = t.engine.createFolder('Clients')
    t.engine.createFolder('Team')
    t.engine.moveMeeting(started.meetingId, clients.id)
    const inClients = { folderId: clients.id }
    const inNone = { folderId: null }

    expect(reader.listFolders()).toEqual(t.engine.listFolders())
    expect(reader.listMeetings(inClients)).toEqual(t.engine.listMeetings(inClients))
    expect(reader.listMeetings(inNone)).toEqual([])
    expect(reader.searchMeetings('orçamento', inClients)).toEqual(
      t.engine.searchMeetings('orçamento', inClients)
    )
    expect(reader.searchMeetings('orçamento', inNone)).toEqual([])
    expect(reader.listActionItems(inClients).map((item) => item.meetingFolder)).toEqual([
      { id: clients.id, name: 'Clients' },
      { id: clients.id, name: 'Clients' }
    ])
    expect(reader.listActionItems(inNone)).toEqual([])
  })

  test('sees what the app changes after it opened', async () => {
    const started = await engineWithOneMeeting()
    t = started.t
    reader = openMeetingReader(t.dataDir)
    expect(reader.getMeeting(started.meetingId)?.title).toBe('Planejamento')

    t.engine.renameMeeting(started.meetingId, 'Orçamento do trimestre')
    t.engine.setUserNotes(started.meetingId, 'Ligar para o fornecedor')

    expect(reader.getMeeting(started.meetingId)).toMatchObject({
      title: 'Orçamento do trimestre',
      userNotes: 'Ligar para o fornecedor'
    })
    await t.engine.deleteMeeting(started.meetingId)
    expect(reader.listMeetings()).toEqual([])
  })

  test('stops showing a Meeting the app moves to the Trash, and shows it again once restored', async () => {
    const started = await engineWithOneMeeting()
    t = started.t
    reader = openMeetingReader(t.dataDir)
    const id = started.meetingId
    expect(reader.meetingPresence(id)).toBe('present')

    t.engine.trashMeeting(id)

    expect(reader.listMeetings()).toEqual([])
    expect(reader.getMeeting(id)).toBeUndefined()
    expect(reader.searchMeetings('orçamento')).toEqual([])
    expect(reader.listActionItems()).toEqual([])
    expect(reader.meetingPresence(id)).toBe('trashed')
    expect(reader.meetingPresence('no-such-meeting')).toBe('unknown')

    t.engine.restoreMeeting(id)
    expect(reader.getMeeting(id)).toEqual(t.engine.getMeeting(id))
    expect(reader.meetingPresence(id)).toBe('present')
  })

  test('never changes the database file', async () => {
    const started = await engineWithOneMeeting()
    t = started.t
    const dataDir = t.dataDir
    await t.engine.close()
    const before = sha256(join(dataDir, DATABASE_FILE))

    reader = openMeetingReader(dataDir)
    reader.listMeetings()
    reader.getMeeting(started.meetingId)
    reader.searchMeetings('orçamento')
    reader.listActionItems()
    reader.close()
    reader = undefined

    expect(sha256(join(dataDir, DATABASE_FILE))).toBe(before)
  })

  test('keeps reading while the app is in the middle of a write', async () => {
    const started = await engineWithOneMeeting()
    t = started.t
    reader = openMeetingReader(t.dataDir)
    // Another connection, standing in for the app writing a long transaction.
    const writer = new DatabaseSync(join(t.dataDir, DATABASE_FILE))
    try {
      writer.exec('BEGIN IMMEDIATE')
      writer.exec(`UPDATE meetings SET title = 'Rascunho'`)

      // WAL: the reader sees the last committed state, without waiting for the writer.
      expect(reader.getMeeting(started.meetingId)?.title).toBe('Planejamento')

      writer.exec('COMMIT')
      expect(reader.getMeeting(started.meetingId)?.title).toBe('Rascunho')
    } finally {
      writer.close()
    }
  })

  test('says the app has no database yet, and never creates one', async () => {
    const dataDir = await emptyDir()
    reader = openMeetingReader(dataDir)

    expect(() => reader!.listMeetings()).toThrow(/No Meetings yet/)
    expect(await readdir(dataDir)).toEqual([])
    expect(existsSync(join(dataDir, DATABASE_FILE))).toBe(false)
  })

  test('finds the database once the app creates it', async () => {
    const started = await engineWithOneMeeting()
    t = started.t
    // Opened before: the first read that fails does not stop later ones.
    const dataDir = await emptyDir()
    reader = openMeetingReader(dataDir)
    expect(() => reader!.listMeetings()).toThrow(/No Meetings yet/)
    reader.close()

    reader = openMeetingReader(t.dataDir)
    expect(reader.listMeetings()).toHaveLength(1)
  })

  test('asks to open the app when the database is from an older version', async () => {
    const dataDir = await emptyDir()
    const old = new DatabaseSync(join(dataDir, DATABASE_FILE))
    old.exec('CREATE TABLE meetings (id TEXT PRIMARY KEY); PRAGMA user_version = 1')
    old.close()
    reader = openMeetingReader(dataDir)

    expect(() => reader!.listMeetings()).toThrow(/older version.*open Meeting Copilot/i)
  })

  test('refuses to be used after it is closed', async () => {
    const started = await engineWithOneMeeting()
    t = started.t
    reader = openMeetingReader(t.dataDir)
    reader.listMeetings()
    reader.close()

    expect(() => reader!.listMeetings()).toThrow(/closed/)
    reader.close()
    reader = undefined
  })
})
