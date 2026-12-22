import { describe, expect, it } from 'vitest'
import { parseMeetingScript } from '../../evals/lib/ground-truth'

/** A small valid script; each test breaks one rule. */
const validScript = () => ({
  schemaVersion: 1,
  id: 'test-meeting',
  title: 'Reunião de teste',
  language: 'pt-BR',
  participants: [
    { id: 'ana', name: 'Ana', voice: 'Luciana', rate: 180 },
    { id: 'bruno', name: 'Bruno', voice: 'Reed', rate: 175 }
  ],
  turns: [
    { speaker: 'ana', text: 'Bruno, você consegue fazer o deploy até sexta?' },
    { speaker: 'bruno', text: 'Consigo. Fechado, deploy na sexta.' },
    { speaker: 'ana', text: 'E quem avisa o cliente? Vamos ver depois.' }
  ],
  decisions: [{ text: 'O deploy será na sexta', evidenceTurns: [1, 2] }],
  actionItems: [
    { text: 'Fazer o deploy', owner: 'bruno', dueDate: 'sexta', evidenceTurns: [1, 2] }
  ],
  openQuestions: [{ text: 'Quem avisa o cliente?', evidenceTurns: [3] }]
})

describe('parseMeetingScript', () => {
  it('accepts a script whose Speakers and evidence all check out', () => {
    expect(parseMeetingScript(validScript())).toEqual(validScript())
  })

  type Script = ReturnType<typeof validScript>
  it.each<[string, (script: Script) => unknown, RegExp]>([
    ['is not an object', () => 'hello', /must be an object/],
    ['has another schema version', (s) => ({ ...s, schemaVersion: 2 }), /schemaVersion must be 1/],
    ['has an id that is not a file name', (s) => ({ ...s, id: 'Sprint Planning' }), /id must be/],
    ['has a blank title', (s) => ({ ...s, title: ' ' }), /title must be a non-empty string/],
    [
      'has a single participant',
      (s) => ({ ...s, participants: [s.participants[0]] }),
      /2 to 4 participants/
    ],
    [
      'repeats a participant id',
      (s) => ({ ...s, participants: [s.participants[0], { ...s.participants[1], id: 'ana' }] }),
      /participant id "ana" is repeated/
    ],
    [
      'gives two participants the same voice',
      (s) => ({
        ...s,
        participants: [s.participants[0], { ...s.participants[1], voice: 'Luciana' }]
      }),
      /voice "Luciana" is used by more than one participant/
    ],
    [
      'has a rate that is not a number',
      (s) => ({ ...s, participants: [s.participants[0], { ...s.participants[1], rate: 'fast' }] }),
      /participants\[1\]\.rate must be a positive number/
    ],
    ['has no turns', (s) => ({ ...s, turns: [] }), /at least one turn/],
    [
      'has a turn by someone who is not a participant',
      (s) => ({ ...s, turns: [...s.turns, { speaker: 'carla', text: 'Oi' }] }),
      /turns\[3\]\.speaker "carla" is not a participant/
    ],
    [
      'has a blank turn',
      (s) => ({ ...s, turns: [...s.turns, { speaker: 'ana', text: '' }] }),
      /turns\[3\]\.text must be a non-empty string/
    ],
    [
      'has a participant who never speaks',
      (s) => ({ ...s, turns: s.turns.filter((t) => t.speaker === 'ana') }),
      /participant "bruno" never speaks/
    ],
    [
      'cites a turn that does not exist as evidence',
      (s) => ({ ...s, decisions: [{ text: 'X', evidenceTurns: [4] }] }),
      /decisions\[0\]\.evidenceTurns must list turn numbers from 1 to 3/
    ],
    [
      'has an item with no evidence',
      (s) => ({ ...s, openQuestions: [{ text: 'X', evidenceTurns: [] }] }),
      /openQuestions\[0\]\.evidenceTurns must list turn numbers/
    ],
    [
      'gives an Action Item to someone who is not a participant',
      (s) => ({ ...s, actionItems: [{ ...s.actionItems[0], owner: 'carla' }] }),
      /actionItems\[0\]\.owner "carla" is not a participant/
    ],
    [
      'gives an Action Item a due date that is not text',
      (s) => ({ ...s, actionItems: [{ ...s.actionItems[0], dueDate: 15 }] }),
      /actionItems\[0\]\.dueDate must be a string or null/
    ],
    [
      'has no list of Decisions',
      (s) => ({ ...s, decisions: undefined }),
      /decisions must be a list/
    ]
  ])('rejects a script that %s', (_, breakRule, message) => {
    expect(() => parseMeetingScript(breakRule(validScript()))).toThrow(message)
  })

  it('accepts Action Items with no owner or due date said aloud', () => {
    const script = validScript()
    script.actionItems = [
      { text: 'Avisar o cliente', owner: null, dueDate: null, evidenceTurns: [3] }
    ] as never
    expect(parseMeetingScript(script).actionItems[0]).toMatchObject({ owner: null, dueDate: null })
  })
})
