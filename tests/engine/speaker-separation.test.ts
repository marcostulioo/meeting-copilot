import { readdir } from 'node:fs/promises'
import { afterEach, describe, expect, test } from 'vitest'
import type { MeetingDetail } from '../../src/engine'
import { chatCompletion, emptySummary } from '../support/fake-llm-server'
import {
  diarizationModels,
  fixturePath,
  missingDiarizationModelsMessage,
  startTestEngine,
  type FakeDiarization,
  type FakeTranscript,
  type TestEngine,
  whisperModel
} from '../support/engine'
import { appendBothInFrames, tone } from '../support/pcm'

// tests/fixtures/speakers-pt-br.m4a: five turns by three macOS `say` voices, 0.6 s apart.
//   0.0–5.4 s  Luciana  "Bom dia, pessoal. Vamos revisar o cronograma do lançamento do aplicativo."
//   6.0–10.7 s Rocko    "Eu termino a integração com o sistema de pagamento até sexta-feira."
//  11.3–15.7 s Grandma  "E os testes de desempenho? Alguém já olhou o servidor novo?"
//  16.3–21.4 s Luciana  "Ótimo. Então a Carla cuida dos testes de desempenho na semana que vem."
//  22.0–25.6 s Rocko    "Ainda não sabemos se o servidor novo chega a tempo."
// The fake whisper-server "transcribes" it into one Segment per turn, so these tests check
// Speaker separation alone, on the real audio, with real sherpa-onnx.
const speakersTranscript: FakeTranscript = {
  language: 'portuguese',
  segments: [
    {
      start: 0,
      end: 5.4,
      text: 'Bom dia, pessoal. Vamos revisar o cronograma do lançamento do aplicativo.'
    },
    {
      start: 6.0,
      end: 10.7,
      text: 'Eu termino a integração com o sistema de pagamento até sexta-feira.'
    },
    { start: 11.3, end: 15.7, text: 'E os testes de desempenho? Alguém já olhou o servidor novo?' },
    {
      start: 16.3,
      end: 21.4,
      text: 'Ótimo. Então a Carla cuida dos testes de desempenho na semana que vem.'
    },
    { start: 22.0, end: 25.6, text: 'Ainda não sabemos se o servidor novo chega a tempo.' }
  ]
}

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

const stagesOf = (engine: TestEngine, meetingId: string): string[] =>
  engine.events.flatMap((e) =>
    e.type === 'meeting-stage-changed' && e.meetingId === meetingId ? [e.stage] : []
  )

async function importSpeakers(
  engine: TestEngine,
  fixture = 'speakers-pt-br.m4a'
): Promise<MeetingDetail> {
  const meeting = await engine.engine.importFile(fixturePath(fixture))
  await engine.waitForStage(meeting.id, 'ready')
  return engine.engine.getMeeting(meeting.id)!
}

describe.skipIf(!diarizationModels)(
  `telling Speakers apart in an imported Meeting (${missingDiarizationModelsMessage})`,
  () => {
    test('labels each Segment with its voice, "Speaker 1", "Speaker 2"… in order of appearance', async () => {
      t = await startTestEngine({ fakeTranscript: speakersTranscript, diarization: {} })

      const meeting = await importSpeakers(t)

      expect(stagesOf(t, meeting.id)).toEqual([
        'transcribing',
        'separating-speakers',
        'summarizing',
        'ready'
      ])
      expect(meeting.finalTranscript.map((s) => s.speaker)).toEqual([
        'Speaker 1',
        'Speaker 2',
        'Speaker 3',
        'Speaker 1',
        'Speaker 2'
      ])
    })

    test.skipIf(!whisperModel)(
      'labels a real transcription and keeps nothing of the voices on disk but the labels',
      async () => {
        t = await startTestEngine({ diarization: {} })

        const meeting = await importSpeakers(t)

        const byText = (words: string): string | null | undefined =>
          meeting.finalTranscript.find((s) => s.text.toLowerCase().includes(words))?.speaker
        expect(byText('bom dia')).toBe('Speaker 1')
        expect(byText('pagamento')).toBe('Speaker 2')
        expect(byText('desempenho?')).toBe('Speaker 3')
        expect(meeting.speakers.map((s) => s.label)).toEqual([
          'Speaker 1',
          'Speaker 2',
          'Speaker 3'
        ])
        // ADR 0004: no audio and no voice data left behind, only the database.
        const entries = await readdir(t.dataDir, { recursive: true, withFileTypes: true })
        const files = entries.filter((e) => e.isFile()).map((e) => e.name)
        expect(files.filter((f) => !f.startsWith('meeting-copilot.sqlite'))).toEqual([])
      }
    )
  }
)

// Six Segments, 4 s each, for tests where the fake Speaker separation process chooses the turns.
const sixSegments: FakeTranscript = {
  language: 'portuguese',
  segments: [0, 4, 8, 12, 16, 20].map((start, i) => ({
    start,
    end: start + 4,
    text: `Frase ${i + 1}.`
  }))
}

const turn = (startS: number, endS: number, speaker: number) => ({
  startMs: startS * 1000,
  endMs: endS * 1000,
  speaker
})

describe('how Segments get their Speaker', () => {
  test('each Segment gets the voice that overlaps it most; one with no reliable overlap gets none', async () => {
    t = await startTestEngine({
      fakeTranscript: sixSegments,
      fakeDiarization: {
        turns: [
          turn(0, 3.5, 7), // Segment 1: only voice 7
          turn(4, 5.5, 2), // Segment 2: voice 9 overlaps it longer than voice 2…
          turn(5.5, 8, 9),
          turn(8, 12, 2), // Segment 3: voice 2, first heard here, so it is the third Speaker
          turn(12, 12.5, 7), // Segment 4: half a second of 4 s is not reliable
          // Segment 5: nobody
          turn(20, 21, 9), // Segment 6: voice 9 in two short turns (2 s) beats voice 7's single 1.5 s
          turn(21, 22.5, 7),
          turn(22, 23, 9)
        ]
      }
    })

    const meeting = await importSpeakers(t, 'planning-pt-br.m4a')

    expect(stagesOf(t, meeting.id)).toEqual([
      'transcribing',
      'separating-speakers',
      'summarizing',
      'ready'
    ])
    expect(meeting.finalTranscript.map((s) => s.speaker)).toEqual([
      'Speaker 1',
      'Speaker 2',
      'Speaker 3',
      null,
      null,
      'Speaker 2'
    ])
  })
})

describe('when Speakers cannot be told apart', () => {
  const fallbacks: [string, Parameters<typeof startTestEngine>[0]][] = [
    ['separation fails', { fakeDiarization: { fail: 'Could not load the model' } }],
    ['the separation process crashes', { fakeDiarization: { exit: 3 } }],
    [
      'separation exceeds its time budget',
      { fakeDiarization: { hang: true } as FakeDiarization, diarization: { timeBudgetMs: 300 } }
    ],
    [
      'the models are missing',
      {
        diarization: {
          segmentationModelPath: '/nowhere/segmentation.onnx',
          embeddingModelPath: '/nowhere/embedding.onnx'
        }
      }
    ]
  ]

  test.each(fallbacks)(
    'leaves every Segment without a Speaker and still summarizes the Meeting when %s',
    async (_, overrides) => {
      t = await startTestEngine({ fakeTranscript: sixSegments, ...overrides })

      const meeting = await importSpeakers(t, 'planning-pt-br.m4a')

      expect(stagesOf(t, meeting.id)).toEqual([
        'transcribing',
        'separating-speakers',
        'summarizing',
        'ready'
      ])
      expect(meeting.finalTranscript).toHaveLength(6)
      expect(meeting.finalTranscript.every((s) => s.speaker === null)).toBe(true)
      expect(meeting.summary).not.toBeNull()
      expect(meeting.title).toBe(emptySummary().title)
    }
  )
})

/** Whether a process with this ID is still running. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('the Speaker separation process', () => {
  test('is gone once the Meeting is labeled, taking the voice data in its memory with it', async () => {
    t = await startTestEngine({
      fakeTranscript: sixSegments,
      fakeDiarization: { turns: [turn(0, 4, 1)] }
    })

    await importSpeakers(t, 'planning-pt-br.m4a')

    const pid = await t.fakeDiarizationPid()
    expect(pid).toBeDefined()
    await expect.poll(() => isRunning(pid!)).toBe(false)
  })

  test('is stopped when the engine closes, and the Meeting keeps its unlabeled Final Transcript', async () => {
    t = await startTestEngine({ fakeTranscript: sixSegments, fakeDiarization: { hang: true } })
    const { dataDir } = t
    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(meeting.id, 'separating-speakers')
    await expect.poll(() => t!.fakeDiarizationPid()).toBeDefined()
    const pid = (await t.fakeDiarizationPid())!

    const started = Date.now()
    await t.engine.close()

    expect(Date.now() - started).toBeLessThan(5_000)
    await expect.poll(() => isRunning(pid)).toBe(false)
    const reopened = await startTestEngine({ dataDir })
    try {
      const detail = reopened.engine.getMeeting(meeting.id)!
      expect(detail.stage).toBe('ready')
      expect(detail.finalTranscript).toHaveLength(6)
      expect(detail.finalTranscript.every((s) => s.speaker === null)).toBe(true)
    } finally {
      await reopened.dispose()
    }
  })

  test('is stopped when the User deletes the Meeting, which is then never summarized', async () => {
    t = await startTestEngine({ fakeTranscript: sixSegments, fakeDiarization: { hang: true } })
    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(meeting.id, 'separating-speakers')
    await expect.poll(() => t!.fakeDiarizationPid()).toBeDefined()
    const pid = (await t.fakeDiarizationPid())!

    await t.engine.deleteMeeting(meeting.id)

    await expect.poll(() => isRunning(pid)).toBe(false)
    expect(t.engine.getMeeting(meeting.id)).toBeUndefined()
    expect(t.llm.requests).toHaveLength(0)
  })
})

describe('renaming Speakers', () => {
  // Segments 1, 3 and 5 by one voice, 2 and 6 by another, 4 by nobody known.
  const twoVoices: FakeDiarization = {
    turns: [turn(0, 4, 5), turn(4, 8, 8), turn(8, 12, 5), turn(16, 20, 5), turn(20, 24, 8)]
  }

  test('shows the new name on every Segment of that Speaker, in that Meeting only', async () => {
    t = await startTestEngine({ fakeTranscript: sixSegments, fakeDiarization: twoVoices })
    const meeting = await importSpeakers(t, 'planning-pt-br.m4a')
    const other = await importSpeakers(t, 'planning-pt-br.m4a')
    expect(meeting.speakers).toEqual([
      { label: 'Speaker 1', name: 'Speaker 1' },
      { label: 'Speaker 2', name: 'Speaker 2' }
    ])

    t.engine.renameSpeaker(meeting.id, 'Speaker 2', '  Ana ')

    const renamed = t.engine.getMeeting(meeting.id)!
    expect(renamed.speakers).toEqual([
      { label: 'Speaker 1', name: 'Speaker 1' },
      { label: 'Speaker 2', name: 'Ana' }
    ])
    expect(renamed.finalTranscript.map((s) => s.speaker)).toEqual([
      'Speaker 1',
      'Ana',
      'Speaker 1',
      null,
      'Speaker 1',
      'Ana'
    ])
    expect(t.engine.getMeeting(other.id)!.finalTranscript[1].speaker).toBe('Speaker 2')
  })

  test('two Speakers given the same name read as one person (e.g. when one voice was split in two)', async () => {
    t = await startTestEngine({ fakeTranscript: sixSegments, fakeDiarization: twoVoices })
    const meeting = await importSpeakers(t, 'planning-pt-br.m4a')

    t.engine.renameSpeaker(meeting.id, 'Speaker 1', 'Bruno')
    t.engine.renameSpeaker(meeting.id, 'Speaker 2', 'Bruno')

    const speakers = new Set(t.engine.getMeeting(meeting.id)!.finalTranscript.map((s) => s.speaker))
    expect(speakers).toEqual(new Set(['Bruno', null]))
  })

  test('a blank name gives the Speaker its label back', async () => {
    t = await startTestEngine({ fakeTranscript: sixSegments, fakeDiarization: twoVoices })
    const meeting = await importSpeakers(t, 'planning-pt-br.m4a')
    t.engine.renameSpeaker(meeting.id, 'Speaker 1', 'Bruno')

    t.engine.renameSpeaker(meeting.id, 'Speaker 1', '   ')

    const detail = t.engine.getMeeting(meeting.id)!
    expect(detail.speakers[0]).toEqual({ label: 'Speaker 1', name: 'Speaker 1' })
    expect(detail.finalTranscript[0].speaker).toBe('Speaker 1')
  })

  test('refuses a Speaker the Meeting does not have, or an unknown Meeting', async () => {
    t = await startTestEngine({ fakeTranscript: sixSegments, fakeDiarization: twoVoices })
    const meeting = await importSpeakers(t, 'planning-pt-br.m4a')

    expect(() => t!.engine.renameSpeaker(meeting.id, 'Speaker 3', 'Ana')).toThrow(
      'This Meeting has no "Speaker 3"'
    )
    expect(() => t!.engine.renameSpeaker('no-such-meeting', 'Speaker 1', 'Ana')).toThrow(
      'Meeting not found: no-such-meeting'
    )
  })

  test('keeps the names when the engine restarts', async () => {
    t = await startTestEngine({ fakeTranscript: sixSegments, fakeDiarization: twoVoices })
    const { dataDir } = t
    const meeting = await importSpeakers(t, 'planning-pt-br.m4a')
    t.engine.renameSpeaker(meeting.id, 'Speaker 1', 'Bruno')
    await t.engine.close()

    const reopened = await startTestEngine({ dataDir })
    try {
      expect(reopened.engine.getMeeting(meeting.id)!.speakers[0].name).toBe('Bruno')
    } finally {
      await reopened.dispose()
    }
  })

  test('a regenerated Summary is written with the names, so Action Items name their owners', async () => {
    t = await startTestEngine({ fakeTranscript: sixSegments, fakeDiarization: twoVoices })
    const meeting = await importSpeakers(t, 'planning-pt-br.m4a')
    t.engine.renameSpeaker(meeting.id, 'Speaker 2', 'Ana')
    const engine = t
    // Like a model would, the fake names as owner whoever said the second Segment.
    engine.llm.answerWith((request) => {
      const prompt = request.body.messages.map((m) => m.content).join('\n')
      const [, owner] = /#\d+ \[00:00:04\] ([^:]+):/.exec(prompt)!
      const segments = engine.engine.getMeeting(meeting.id)!.finalTranscript
      return {
        body: chatCompletion({
          ...emptySummary(),
          actionItems: [
            { text: 'Fazer', owner, dueDate: null, evidenceSegmentIds: [segments[1].id] }
          ]
        })
      }
    })

    await engine.engine.regenerateSummary(meeting.id)
    await expect
      .poll(() => engine.engine.getMeeting(meeting.id)!.summary?.actionItems[0]?.owner)
      .toBe('Ana')

    const prompt = engine.llm.requests
      .at(-1)!
      .body.messages.map((m) => m.content)
      .join('\n')
    const segments = engine.engine.getMeeting(meeting.id)!.finalTranscript
    expect(prompt).toContain(`#${segments[0].id} [00:00:00] Speaker 1: Frase 1.`)
    expect(prompt).toContain(`#${segments[1].id} [00:00:04] Ana: Frase 2.`)
    expect(prompt).not.toContain('Speaker 2')
  })
})

describe('live Meetings (their voices are told apart in ticket 19)', () => {
  test('keep "Me" and "Others" and have no Speakers to rename yet', async () => {
    t = await startTestEngine({
      fakeTranscript: { language: 'portuguese', segments: [{ start: 0, end: 1, text: 'Oi.' }] },
      fakeDiarization: { turns: [turn(0, 2, 1)] }
    })
    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, { microphone: tone(2_000), system: tone(2_000) })
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')

    const detail = t.engine.getMeeting(meeting.id)!
    expect(stagesOf(t, meeting.id)).not.toContain('separating-speakers')
    expect(detail.finalTranscript.map((s) => s.speaker)).toEqual(['Me', 'Others'])
    expect(detail.speakers).toEqual([])
    expect(() => t!.engine.renameSpeaker(meeting.id, 'Others', 'Ana')).toThrow(
      'This Meeting has no "Others"'
    )
  })
})

describe('the export of a Meeting', () => {
  test('names each Speaker as the User renamed them', async () => {
    t = await startTestEngine({
      fakeTranscript: sixSegments,
      fakeDiarization: { turns: [turn(0, 4, 5), turn(4, 8, 8)] }
    })
    const meeting = await importSpeakers(t, 'planning-pt-br.m4a')

    t.engine.renameSpeaker(meeting.id, 'Speaker 2', 'Ana')

    const { markdown } = t.engine.exportMarkdown(meeting.id)
    expect(markdown).toContain('**Speakers:** Speaker 1, Ana')
    expect(markdown).toContain('Ana:** Frase 2.')
    expect(markdown).not.toContain('Speaker 2')
  })
})
