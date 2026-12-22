import { afterEach, describe, expect, test } from 'vitest'
import type { MeetingDetail } from '../../src/engine'
import {
  diarizationModels,
  fixturePath,
  missingDiarizationModelsMessage,
  startTestEngine,
  type FakeTranscript,
  type TestEngine
} from '../support/engine'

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
    { start: 0, end: 5.4, text: 'Bom dia, pessoal. Vamos revisar o cronograma do lançamento do aplicativo.' },
    { start: 6.0, end: 10.7, text: 'Eu termino a integração com o sistema de pagamento até sexta-feira.' },
    { start: 11.3, end: 15.7, text: 'E os testes de desempenho? Alguém já olhou o servidor novo?' },
    { start: 16.3, end: 21.4, text: 'Ótimo. Então a Carla cuida dos testes de desempenho na semana que vem.' },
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

async function importSpeakers(engine: TestEngine): Promise<MeetingDetail> {
  const meeting = await engine.engine.importFile(fixturePath('speakers-pt-br.m4a'))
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
  }
)
