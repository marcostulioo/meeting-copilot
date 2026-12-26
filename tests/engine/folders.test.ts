import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { startTestEngine, type TestEngine } from '../support/engine'
import { importReady, startWithTranscripts } from '../support/fake-whisper'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

const names = (engine: TestEngine): string[] => engine.engine.listFolders().map((f) => f.name)

describe('Folders', () => {
  test('lists the Folders the User created, by name, each with no Meetings yet', async () => {
    t = await startTestEngine()

    const clients = t.engine.createFolder('  Clients  ')
    t.engine.createFolder('1:1s')
    t.engine.createFolder('architecture')

    expect(clients).toMatchObject({ name: 'Clients', meetingCount: 0 })
    expect(names(t)).toEqual(['1:1s', 'architecture', 'Clients'])
    expect(t.engine.listFolders()).toContainEqual(clients)
  })

  test('sorts Folders by name as people read them, accented letters with their base letter', async () => {
    t = await startTestEngine()
    for (const name of ['Zeta', 'Águas', 'beta', 'Alfa']) t.engine.createFolder(name)

    expect(names(t)).toEqual(['Águas', 'Alfa', 'beta', 'Zeta'])
  })

  test('refuses a blank name and one another Folder has, ignoring case and accents in case', async () => {
    t = await startTestEngine()
    t.engine.createFolder('Ações')

    expect(() => t!.engine.createFolder('   ')).toThrow(/Folder name cannot be blank/)
    expect(() => t!.engine.createFolder('ações')).toThrow(/already a Folder named “Ações”/)
    expect(() => t!.engine.createFolder('AÇÕES ')).toThrow(/already a Folder named “Ações”/)
    expect(names(t)).toEqual(['Ações'])
  })

  test('renames a Folder with the same rules, and may change the case of its own name', async () => {
    t = await startTestEngine()
    const sales = t.engine.createFolder('sales')
    t.engine.createFolder('Hiring')

    t.engine.renameFolder(sales.id, ' Sales ')
    expect(names(t)).toEqual(['Hiring', 'Sales'])

    expect(() => t!.engine.renameFolder(sales.id, 'hiring')).toThrow(/already a Folder/)
    expect(() => t!.engine.renameFolder(sales.id, '')).toThrow(/cannot be blank/)
    expect(() => t!.engine.renameFolder('no-such-folder', 'Other')).toThrow(/Folder not found/)
    expect(names(t)).toEqual(['Hiring', 'Sales'])
  })

  test('moves a Meeting into a Folder, to another one and out of it', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
    const meeting = await importReady(t)
    const clients = t.engine.createFolder('Clients')
    const hiring = t.engine.createFolder('Hiring')
    expect(t.engine.getMeeting(meeting.id)?.folder).toBeNull()

    t.engine.moveMeeting(meeting.id, clients.id)
    expect(t.engine.getMeeting(meeting.id)?.folder).toEqual({ id: clients.id, name: 'Clients' })
    expect(t.engine.listMeetings()[0].folder).toEqual({ id: clients.id, name: 'Clients' })
    expect(t.engine.listFolders()).toEqual([
      { ...clients, meetingCount: 1 },
      { ...hiring, meetingCount: 0 }
    ])

    // A Meeting is in at most one Folder.
    t.engine.moveMeeting(meeting.id, hiring.id)
    expect(t.engine.getMeeting(meeting.id)?.folder?.name).toBe('Hiring')
    expect(t.engine.listFolders().map((f) => f.meetingCount)).toEqual([0, 1])

    t.engine.moveMeeting(meeting.id, null)
    expect(t.engine.getMeeting(meeting.id)?.folder).toBeNull()
    expect(t.engine.listFolders().map((f) => f.meetingCount)).toEqual([0, 0])
  })

  test('refuses to move an unknown Meeting or into an unknown Folder', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
    const meeting = await importReady(t)
    const clients = t.engine.createFolder('Clients')

    expect(() => t!.engine.moveMeeting('no-such-meeting', clients.id)).toThrow(/Meeting not found/)
    expect(() => t!.engine.moveMeeting(meeting.id, 'no-such-folder')).toThrow(/Folder not found/)
    expect(t.engine.getMeeting(meeting.id)?.folder).toBeNull()
  })

  test('a renamed Folder shows its new name on its Meetings', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
    const meeting = await importReady(t)
    const folder = t.engine.createFolder('Clients')
    t.engine.moveMeeting(meeting.id, folder.id)

    t.engine.renameFolder(folder.id, 'Customers')

    expect(t.engine.getMeeting(meeting.id)?.folder).toEqual({ id: folder.id, name: 'Customers' })
  })

  test('deleting a Folder leaves its Meetings in no Folder', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
    const meeting = await importReady(t)
    const folder = t.engine.createFolder('Clients')
    t.engine.moveMeeting(meeting.id, folder.id)

    t.engine.deleteFolder(folder.id)
    t.engine.deleteFolder('no-such-folder')

    expect(t.engine.listFolders()).toEqual([])
    expect(t.engine.listMeetings().map((m) => [m.id, m.folder])).toEqual([[meeting.id, null]])
    // Its name is free again.
    expect(t.engine.createFolder('Clients').name).toBe('Clients')
  })

  test('deleting a Meeting takes it out of its Folder', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
    const meeting = await importReady(t)
    const folder = t.engine.createFolder('Clients')
    t.engine.moveMeeting(meeting.id, folder.id)

    await t.engine.deleteMeeting(meeting.id)

    expect(t.engine.listFolders()).toEqual([{ ...folder, meetingCount: 0 }])
  })

  test('lists only the Meetings of a Folder, or those in none', async () => {
    t = await startWithTranscripts(
      [{ start: 0, end: 3, text: 'Primeira.' }],
      [{ start: 0, end: 3, text: 'Segunda.' }],
      [{ start: 0, end: 3, text: 'Terceira.' }]
    )
    const first = await importReady(t)
    const second = await importReady(t)
    const third = await importReady(t)
    const clients = t.engine.createFolder('Clients')
    const hiring = t.engine.createFolder('Hiring')
    t.engine.moveMeeting(first.id, clients.id)
    t.engine.moveMeeting(third.id, clients.id)
    const ids = (scope?: { folderId: string | null }): string[] =>
      t!.engine.listMeetings(scope).map((m) => m.id)

    expect(ids({ folderId: clients.id })).toEqual([third.id, first.id])
    expect(ids({ folderId: hiring.id })).toEqual([])
    expect(ids({ folderId: null })).toEqual([second.id])
    expect(ids()).toEqual([third.id, second.id, first.id])
  })

  test('searches within a Folder, or among the Meetings in none', async () => {
    t = await startWithTranscripts(
      [{ start: 0, end: 3, text: 'Orçamento do cliente.' }],
      [{ start: 0, end: 3, text: 'Orçamento da contratação.' }]
    )
    const client = await importReady(t)
    const hiring = await importReady(t)
    const clients = t.engine.createFolder('Clients')
    t.engine.moveMeeting(client.id, clients.id)
    const found = (scope?: { folderId: string | null }): string[] =>
      t!.engine.searchMeetings('orçamento', scope).map((hit) => hit.meetingId)

    expect(found({ folderId: clients.id })).toEqual([client.id])
    expect(found({ folderId: null })).toEqual([hiring.id])
    expect(found().sort()).toEqual([client.id, hiring.id].sort())
    expect(t.engine.searchMeetings('orçamento', { folderId: 'no-such-folder' })).toEqual([])
  })

  test('a Folder’s search hits are not crowded out by more than 50 hits elsewhere', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      start: i,
      end: i + 1,
      text: `Orçamento número ${i}.`
    }))
    t = await startWithTranscripts(many, [{ start: 0, end: 3, text: 'Orçamento do cliente.' }])
    await importReady(t)
    const client = await importReady(t)
    const clients = t.engine.createFolder('Clients')
    t.engine.moveMeeting(client.id, clients.id)

    expect(t.engine.searchMeetings('orçamento')).toHaveLength(50)
    expect(
      t.engine.searchMeetings('orçamento', { folderId: clients.id }).map((hit) => hit.meetingId)
    ).toEqual([client.id])
  })

  test('the Markdown export names the Meeting’s Folder', async () => {
    t = await startWithTranscripts([{ start: 0, end: 3, text: 'Bom dia a todos.' }])
    const meeting = await importReady(t)
    t.engine.moveMeeting(meeting.id, t.engine.createFolder('Clients').id)

    expect(t.engine.exportMarkdown(meeting.id).markdown).toContain('\nfolder: "Clients"\n')
  })

  test('refuses Folder commands once closed', async () => {
    t = await startTestEngine()
    await t.engine.close()

    expect(() => t!.engine.listFolders()).toThrow(/engine has been closed/)
    expect(() => t!.engine.createFolder('Clients')).toThrow(/engine has been closed/)
    expect(() => t!.engine.renameFolder('any', 'Clients')).toThrow(/engine has been closed/)
    expect(() => t!.engine.deleteFolder('any')).toThrow(/engine has been closed/)
    expect(() => t!.engine.moveMeeting('any', null)).toThrow(/engine has been closed/)
  })

  test('Meetings saved before Folders existed are in none and can be moved', async () => {
    // A deliberate exception to "only the public interface": an upgrade can only be tested
    // from a database an older version left behind, so this writes schema version 1 by hand
    // (every migration since, Folders' included, runs on it).
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    const db = new DatabaseSync(join(dataDir, 'meeting-copilot.sqlite'))
    db.exec(`
      CREATE TABLE meetings (
        id TEXT PRIMARY KEY, source TEXT NOT NULL, stage TEXT NOT NULL, failure_reason TEXT,
        title TEXT, created_at TEXT NOT NULL, duration_ms INTEGER, main_language TEXT
      );
      CREATE TABLE segments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, channel TEXT, speaker TEXT,
        start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, text TEXT NOT NULL
      );
      INSERT INTO meetings (id, source, stage, title, created_at) VALUES
        ('old', 'imported', 'ready', 'Kickoff', '2026-01-01T10:00:00.000Z');
      PRAGMA user_version = 1;
    `)
    db.close()
    try {
      t = await startTestEngine({ dataDir, ownsDataDir: true })

      expect(t.engine.getMeeting('old')?.folder).toBeNull()
      const folder = t.engine.createFolder('Clients')
      t.engine.moveMeeting('old', folder.id)
      expect(t.engine.listMeetings({ folderId: folder.id }).map((m) => m.id)).toEqual(['old'])
    } catch (error) {
      await rm(dataDir, { recursive: true, force: true })
      throw error
    }
  })
})
