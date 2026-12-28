import { describe, expect, test } from 'vitest'
import {
  MAX_SUGGESTION_EVIDENCE,
  suggestSpeakerNames,
  type LabeledText,
  type NameSuggestionInput
} from '../../src/engine/name-suggestions'

// The local, rule-based pass behind Speaker name suggestions (ticket 48): text in, names out.

/** A transcript from [label, text] pairs; Segment IDs 1, 2, 3… */
const transcript = (...lines: [string | null, string][]): LabeledText[] =>
  lines.map(([label, text], index) => ({ id: index + 1, label, text }))

const base: NameSuggestionInput = {
  segments: [],
  unnamed: ['Speaker 1', 'Speaker 2', 'Speaker 3'],
  taken: [],
  participants: [],
  dismissed: []
}

const suggest = (
  segments: LabeledText[],
  overrides: Partial<NameSuggestionInput> = {}
): { label: string; name: string }[] =>
  suggestSpeakerNames({ ...base, segments, ...overrides }).map(({ label, name }) => ({
    label,
    name
  }))

describe('introductions name the Speaker who says them', () => {
  test.each([
    ['Oi, aqui é o Bruno, do time de dados.', 'Bruno'],
    ['Bom dia! Aqui é a Ana Paula.', 'Ana Paula'],
    ['Meu nome é Carla e eu cuido do financeiro.', 'Carla'],
    ['Eu me chamo João.', 'João'],
    ['Prazer, eu sou a Débora.', 'Débora'],
    ['Hi everyone, I’m Carla from marketing.', 'Carla'],
    ["I'm Carla.", 'Carla'],
    ['I am Priya Patel.', 'Priya Patel'],
    ['My name is Tom.', 'Tom'],
    ['Hello, this is Bruno.', 'Bruno'],
    ['Bruno falando.', 'Bruno'],
    ['Carla here, sorry I am late.', 'Carla']
  ])('%s', (text, name) => {
    expect(suggest(transcript(['Speaker 1', text]))).toEqual([{ label: 'Speaker 1', name }])
  })

  test.each([
    ['Eu sou o responsável pelo deploy.'],
    ["I'm going to share my screen."],
    ["I'm Sorry, can you repeat?"],
    ['Aqui é o Pessoal do suporte.'],
    ['This is great.'],
    ['Gente aqui ninguém viu isso.'],
    ['Aqui é o Speaker 2.'],
    ['Eu sou a A.']
  ])('not from "%s"', (text) => {
    expect(suggest(transcript(['Speaker 1', text]))).toEqual([])
  })
})

describe('being addressed names a Speaker', () => {
  test('thanks right after a turn name the Speaker of that turn', () => {
    const segments = transcript(
      ['Speaker 1', 'Eu termino a integração até sexta.'],
      ['Speaker 2', 'Obrigado, Ana. Então seguimos.']
    )

    expect(suggestSpeakerNames({ ...base, segments })).toEqual([
      { label: 'Speaker 1', name: 'Ana', reason: 'addressed', evidenceSegmentIds: [1, 2] }
    ])
  })

  test.each([
    ['Valeu Ana, ficou ótimo.'],
    ['Muito obrigada, Ana!'],
    ['Thanks, Ana.'],
    ['Thank you so much Ana.'],
    ['Boa, Ana, faz sentido.'],
    ['Perfect, Ana.']
  ])('"%s"', (text) => {
    const segments = transcript(['Speaker 1', 'Posso apresentar.'], ['Speaker 2', text])
    expect(suggest(segments)).toEqual([{ label: 'Speaker 1', name: 'Ana' }])
  })

  test('agreement needs its comma: "Boa Ana" is not addressing anyone', () => {
    const segments = transcript(['Speaker 1', 'Posso apresentar.'], ['Speaker 2', 'Boa Ana'])
    expect(suggest(segments)).toEqual([])
  })

  test('thanks in the middle of a turn are not about the turn before', () => {
    const segments = transcript(
      ['Speaker 1', 'Posso apresentar.'],
      ['Speaker 2', 'Certo.'],
      ['Speaker 2', 'Obrigado, Ana.']
    )
    expect(suggest(segments)).toEqual([])
  })

  test('a question ending a turn with a name names who answers', () => {
    const segments = transcript(
      ['Speaker 1', 'Eu acho que dá. E você, Carla?'],
      ['Speaker 2', 'Acho que precisamos de mais uma semana.']
    )

    expect(suggestSpeakerNames({ ...base, segments })).toEqual([
      { label: 'Speaker 2', name: 'Carla', reason: 'addressed', evidenceSegmentIds: [1, 2] }
    ])
  })

  test('a question opened by a name counts only for a participant', () => {
    const segments = transcript(
      ['Speaker 1', 'Carla, você consegue até sexta?'],
      ['Speaker 2', 'Consigo.']
    )

    expect(suggest(segments)).toEqual([])
    expect(suggest(segments, { participants: ['Carla'] })).toEqual([
      { label: 'Speaker 2', name: 'Carla' }
    ])
  })

  test('the last turn is asked nothing, the first thanks no one', () => {
    expect(suggest(transcript(['Speaker 1', 'Obrigado, Ana.']))).toEqual([])
    expect(suggest(transcript(['Speaker 1', 'E você, Carla?']))).toEqual([])
  })
})

describe('which suggestions are made', () => {
  test('only for Speakers still unnamed: never "Me", a named Speaker or a voice not told apart', () => {
    const segments = transcript(
      ['Me', 'Aqui é o Marcos.'],
      ['Speaker 1', 'Meu nome é Bruno.'],
      [null, 'Meu nome é Ana.'],
      ['Speaker 2', 'Eu sou a Carla.']
    )

    expect(suggest(segments, { unnamed: ['Speaker 2'] })).toEqual([
      { label: 'Speaker 2', name: 'Carla' }
    ])
  })

  test('a voice not told apart breaks the turns around it', () => {
    const segments = transcript(
      ['Speaker 1', 'Posso apresentar.'],
      [null, 'Hum.'],
      ['Speaker 2', 'Obrigado, Ana.']
    )
    expect(suggest(segments)).toEqual([])
  })

  test('never a name already taken (another Speaker, the User), ignoring case and accents', () => {
    const segments = transcript(['Speaker 1', 'Aqui é o Joao.'], ['Speaker 2', 'Eu sou o Marcos.'])

    expect(suggest(segments, { taken: ['joão', 'Marcos'] })).toEqual([])
  })

  test('one name per Speaker and one Speaker per name, the best supported first', () => {
    const segments = transcript(
      ['Speaker 1', 'Posso apresentar.'],
      ['Speaker 2', 'Obrigado, Ana.'],
      ['Speaker 3', 'Oi, aqui é a Ana.'],
      ['Speaker 1', 'Bom, eu sou o Bruno.'],
      ['Speaker 2', 'Valeu, Bruno.']
    )

    expect(suggest(segments)).toEqual([
      { label: 'Speaker 1', name: 'Bruno' },
      { label: 'Speaker 3', name: 'Ana' }
    ])
  })

  test('more clues weigh more; a tie goes to the earliest', () => {
    const segments = transcript(
      ['Speaker 1', 'Tudo certo.'],
      ['Speaker 2', 'Valeu, Bia.'],
      ['Speaker 1', 'Sigo.'],
      ['Speaker 2', 'Thanks, Duda.'],
      ['Speaker 1', 'Ok.'],
      ['Speaker 2', 'Obrigado, Duda.']
    )
    expect(suggest(segments)).toEqual([{ label: 'Speaker 1', name: 'Duda' }])

    const tie = transcript(
      ['Speaker 1', 'Tudo certo.'],
      ['Speaker 2', 'Valeu, Bia.'],
      ['Speaker 1', 'Sigo.'],
      ['Speaker 2', 'Thanks, Duda.']
    )
    expect(suggest(tie)).toEqual([{ label: 'Speaker 1', name: 'Bia' }])
  })

  test('an introduction and being addressed add up, and the evidence lists both', () => {
    const segments = transcript(['Speaker 1', 'Aqui é o Bruno.'], ['Speaker 2', 'Valeu, Bruno.'])

    expect(suggestSpeakerNames({ ...base, segments })).toEqual([
      { label: 'Speaker 1', name: 'Bruno', reason: 'introduced', evidenceSegmentIds: [1, 2] }
    ])
  })

  test(`at most ${MAX_SUGGESTION_EVIDENCE} evidence Segments`, () => {
    const lines: [string, string][] = []
    for (let i = 0; i < 6; i++) lines.push(['Speaker 1', 'Feito.'], ['Speaker 2', 'Valeu, Ana.'])
    const [suggestion] = suggestSpeakerNames({ ...base, segments: transcript(...lines) })

    expect(suggestion.evidenceSegmentIds).toEqual([1, 2, 3, 4, 5, 6])
  })

  test('a dismissed suggestion never comes back; the next best name may', () => {
    const segments = transcript(['Speaker 1', 'Aqui é o Bruno.'], ['Speaker 2', 'Valeu, Beto.'])

    expect(suggest(segments, { dismissed: [{ label: 'Speaker 1', name: 'bruno' }] })).toEqual([
      { label: 'Speaker 1', name: 'Beto' }
    ])
    expect(suggest(segments, { dismissed: [{ label: 'Speaker 2', name: 'Bruno' }] })).toEqual([
      { label: 'Speaker 1', name: 'Bruno' }
    ])
  })
})

describe('participants', () => {
  test('match whatever the case and accents, and give their own spelling', () => {
    const segments = transcript(['Speaker 1', 'Posso.'], ['Speaker 2', 'obrigado, debora.'])

    expect(suggest(segments, { participants: ['Débora'] })).toEqual([
      { label: 'Speaker 1', name: 'Débora' }
    ])
  })

  test('a first name gives the one participant who has it, not two', () => {
    const segments = transcript(['Speaker 1', 'Aqui é a Ana.'])

    expect(suggest(segments, { participants: ['Ana Souza', 'Bruno Lima'] })).toEqual([
      { label: 'Speaker 1', name: 'Ana Souza' }
    ])
    expect(suggest(segments, { participants: ['Ana Souza', 'Ana Lima'] })).toEqual([
      { label: 'Speaker 1', name: 'Ana' }
    ])
  })

  test('a full name a participant has', () => {
    const segments = transcript(['Speaker 1', 'Meu nome é Ana Souza.'])
    expect(suggest(segments, { participants: ['Ana Souza'] })).toEqual([
      { label: 'Speaker 1', name: 'Ana Souza' }
    ])
  })

  test('weigh more than someone the User did not list', () => {
    const segments = transcript(
      ['Speaker 1', 'Feito.'],
      ['Speaker 2', 'Valeu, Bia.'],
      ['Speaker 1', 'Sigo.'],
      ['Speaker 2', 'Thanks, Duda.']
    )

    expect(suggest(segments, { participants: ['Duda'] })).toEqual([
      { label: 'Speaker 1', name: 'Duda' }
    ])
  })
})
