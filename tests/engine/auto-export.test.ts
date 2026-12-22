import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { MeetingDetail } from '../../src/engine'
import { chatCompletion, emptySummary } from '../support/fake-llm-server'
import { fixturePath, startTestEngine, type TestEngine } from '../support/engine'

const transcript = {
  language: 'portuguese',
  segments: [{ start: 0, end: 3, text: 'Decidimos lançar na sexta.' }]
}
/** 20 Dec 2026, 15:30 on this Mac's clock. */
const clock = (): Date => new Date(2026, 11, 20, 15, 30)

let t: TestEngine | undefined
let vault: string
beforeEach(async () => {
  vault = await mkdtemp(join(tmpdir(), 'meeting-copilot-vault-'))
})
afterEach(async () => {
  await t?.dispose()
  t = undefined
  await rm(vault, { recursive: true, force: true })
})

const start = (dataDir?: string): Promise<TestEngine> =>
  startTestEngine({ fakeTranscript: transcript, clock, dataDir, ownsDataDir: true })

async function importUntilReady(engine: TestEngine): Promise<MeetingDetail> {
  const meeting = await engine.engine.importFile(fixturePath('planning-pt-br.m4a'))
  await engine.waitForStage(meeting.id, 'ready')
  return engine.engine.getMeeting(meeting.id)!
}

describe('the auto-export setting', () => {
  test('is off, with no folder, until the User turns it on', async () => {
    t = await start()

    expect(t.engine.getExportSettings()).toEqual({ autoExport: false, folder: null })
  })

  test('is kept across restarts', async () => {
    t = await start()
    t.engine.setExportSettings({ autoExport: true, folder: vault })
    const { dataDir } = t
    await t.engine.close()

    t = await start(dataDir)

    expect(t.engine.getExportSettings()).toEqual({ autoExport: true, folder: vault })
  })

  test('keeps the folder when the User turns it off', async () => {
    t = await start()
    t.engine.setExportSettings({ autoExport: true, folder: vault })

    t.engine.setExportSettings({ autoExport: false, folder: vault })

    expect(t.engine.getExportSettings()).toEqual({ autoExport: false, folder: vault })
  })

  test('needs an absolute folder to turn on', async () => {
    t = await start()

    expect(() => t!.engine.setExportSettings({ autoExport: true, folder: null })).toThrow(
      'Choose a folder to export Meetings to'
    )
    expect(() => t!.engine.setExportSettings({ autoExport: true, folder: 'notes' })).toThrow(
      'The export folder must be an absolute path'
    )
    expect(t.engine.getExportSettings()).toEqual({ autoExport: false, folder: null })
  })
})

describe('exporting automatically', () => {
  test('writes the Meeting to the folder once its Summary is ready', async () => {
    t = await start()
    t.engine.setExportSettings({ autoExport: true, folder: vault })
    t.llm.answerWith(() => ({ body: chatCompletion({ ...emptySummary(), title: 'Lançamento' }) }))

    const meeting = await importUntilReady(t)

    const filePath = join(vault, '2026-12-20 1530 Lançamento.md')
    expect(await readFile(filePath, 'utf8')).toBe(t.engine.exportMarkdown(meeting.id).markdown)
    expect(t.events).toContainEqual({ type: 'meeting-exported', meetingId: meeting.id, filePath })
    // Exported before the Meeting is announced ready, so "ready" means the file is there.
    const exportedAt = t.events.findIndex((e) => e.type === 'meeting-exported')
    const readyAt = t.events.findIndex(
      (e) => e.type === 'meeting-stage-changed' && e.stage === 'ready'
    )
    expect(exportedAt).toBeLessThan(readyAt)
  })

  test('writes the file again after the Summary is regenerated', async () => {
    t = await start()
    t.engine.setExportSettings({ autoExport: true, folder: vault })
    t.llm.answerWith(() => ({ status: 500, body: { error: { message: 'Provider down' } } }))
    const meeting = await importUntilReady(t)
    expect(await readdir(vault)).toEqual([])

    t.llm.answerWith(() => ({ body: chatCompletion({ ...emptySummary(), title: 'Retro' }) }))
    await t.engine.regenerateSummary(meeting.id)
    const exported = await t.waitForEvent((e) => e.type === 'meeting-exported')

    expect(exported).toEqual({
      type: 'meeting-exported',
      meetingId: meeting.id,
      filePath: join(vault, '2026-12-20 1530 Retro.md')
    })
    expect(await readdir(vault)).toEqual(['2026-12-20 1530 Retro.md'])
  })

  test('writes nothing while the setting is off', async () => {
    t = await start()
    t.engine.setExportSettings({ autoExport: false, folder: vault })

    await importUntilReady(t)

    expect(await readdir(vault)).toEqual([])
    expect(t.events.some((e) => e.type === 'meeting-exported')).toBe(false)
  })

  test('reports a folder that is gone and still makes the Meeting ready', async () => {
    t = await start()
    const gone = join(vault, 'unmounted-drive')
    t.engine.setExportSettings({ autoExport: true, folder: gone })

    const meeting = await importUntilReady(t)

    expect(meeting.summary).not.toBeNull()
    expect(existsSync(gone)).toBe(false)
    const failure = t.events.find((e) => e.type === 'meeting-export-failed')
    expect(failure).toMatchObject({ type: 'meeting-export-failed', meetingId: meeting.id })
    expect(failure && 'reason' in failure && failure.reason).toMatch(/ENOENT/)
  })

  test('does not announce a Meeting deleted while it was being exported', async () => {
    t = await start()
    t.engine.setExportSettings({ autoExport: true, folder: vault })
    t.engine.subscribe((event) => {
      if (event.type === 'meeting-exported') void t!.engine.deleteMeeting(event.meetingId)
    })

    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForEvent((e) => e.type === 'meeting-deleted')

    expect(t.engine.getMeeting(meeting.id)).toBeUndefined()
    expect(
      t.events.some((e) => e.type === 'meeting-stage-changed' && e.stage === 'ready')
    ).toBe(false)
  })
})
