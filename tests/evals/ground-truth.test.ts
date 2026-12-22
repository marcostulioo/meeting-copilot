import { describe, expect, it } from 'vitest'
import {
  buildGroundTruth,
  parseGroundTruth,
  parseMeetingScript,
  referenceTranscript
} from '../../evals/lib/ground-truth'

const script = parseMeetingScript({
  schemaVersion: 1,
  id: 'test-meeting',
  title: 'Reunião de teste',
  language: 'pt-BR',
  speakers: [
    { id: 'ana', name: 'Ana', voice: 'Luciana', rate: 180 },
    { id: 'bruno', name: 'Bruno', voice: 'Reed', rate: 175 }
  ],
  turns: [
    { speaker: 'ana', text: 'Bruno, você faz o deploy até sexta?' },
    { speaker: 'bruno', text: 'Faço, sim.' }
  ],
  decisions: [],
  actionItems: [
    { text: 'Fazer o deploy', owner: 'bruno', dueDate: 'sexta', evidenceTurns: [1, 2] }
  ],
  openQuestions: []
})

const generated = () =>
  buildGroundTruth(
    script,
    [
      { startMs: 500, endMs: 2600 },
      { startMs: 3000, endMs: 3900 }
    ],
    {
      audio: 'test-meeting.m4a',
      durationMs: 4400,
      generatedWith: {
        generator: 'macOS say',
        os: 'macOS 26.6.2',
        voices: { ana: 'Luciana', bruno: 'Reed (Português (Brasil))' }
      }
    }
  )

describe('buildGroundTruth', () => {
  it('adds each turn its time range and records how the audio was made', () => {
    const truth = generated()
    expect(truth.turns).toEqual([
      { speaker: 'ana', text: 'Bruno, você faz o deploy até sexta?', startMs: 500, endMs: 2600 },
      { speaker: 'bruno', text: 'Faço, sim.', startMs: 3000, endMs: 3900 }
    ])
    expect(truth).toMatchObject({
      id: 'test-meeting',
      audio: 'test-meeting.m4a',
      durationMs: 4400,
      actionItems: script.actionItems,
      generatedWith: { generator: 'macOS say', os: 'macOS 26.6.2' }
    })
  })

  it('refuses timings that do not match the turns', () => {
    expect(() =>
      buildGroundTruth(script, [{ startMs: 0, endMs: 1 }], {
        audio: 'x.m4a',
        durationMs: 10,
        generatedWith: { generator: 'macOS say', os: 'macOS', voices: {} }
      })
    ).toThrow(/2 turns but 1 timings/)
  })
})

describe('referenceTranscript', () => {
  it('is every turn in order, joined by spaces', () => {
    expect(referenceTranscript(generated())).toBe('Bruno, você faz o deploy até sexta? Faço, sim.')
  })
})

describe('parseGroundTruth', () => {
  it('reads back what was generated, through JSON', () => {
    const truth = generated()
    expect(parseGroundTruth(JSON.parse(JSON.stringify(truth)))).toEqual(truth)
  })

  it.each<[string, (truth: ReturnType<typeof generated>) => unknown, RegExp]>([
    [
      'a turn that ends before it starts',
      (t) => ({ ...t, turns: [{ ...t.turns[0], endMs: 100 }, t.turns[1]] }),
      /turns\[0\] must have 0 ≤ startMs < endMs/
    ],
    [
      'turns that overlap',
      (t) => ({ ...t, turns: [t.turns[0], { ...t.turns[1], startMs: 2000 }] }),
      /turns\[1\] starts before turns\[0\] ends/
    ],
    [
      'a turn past the end of the audio',
      (t) => ({ ...t, durationMs: 3000 }),
      /turns\[1\] ends after the audio/
    ],
    ['no audio file name', (t) => ({ ...t, audio: '' }), /audio must be a non-empty string/],
    [
      'no record of how it was generated',
      (t) => ({ ...t, generatedWith: undefined }),
      /generatedWith must be an object/
    ]
  ])('rejects ground truth with %s', (_, breakRule, message) => {
    expect(() => parseGroundTruth(breakRule(generated()))).toThrow(message)
  })
})
