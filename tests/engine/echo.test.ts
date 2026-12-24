import { describe, expect, test } from 'vitest'
import { dropEchoes, type Channel } from '../../src/engine'

/** A transcribed Segment of a live Meeting, from `start` to `end` seconds. */
const said = (channel: Channel, start: number, end: number, text: string) => ({
  channel,
  startMs: start * 1000,
  endMs: end * 1000,
  text
})
const me = (start: number, end: number, text: string) => said('microphone', start, end, text)
const others = (start: number, end: number, text: string) => said('system', start, end, text)

describe('dropping "Me" Segments that echo the system audio', () => {
  test('drops a "Me" Segment that says what an "Others" Segment says at the same time', () => {
    const theirs = others(1, 4, 'Vamos fazer o deploy na quarta-feira.')
    const echo = me(1.1, 4.1, 'Vamos fazer o deploy na quarta-feira.')

    expect(dropEchoes([theirs, echo])).toEqual([theirs])
  })

  test('drops an echo that Whisper heard a little differently, or cut where the system audio was not', () => {
    const transcript = [
      others(10, 14, 'Eu escrevo os testes do checkout até quinta-feira.'),
      others(14, 18, 'E subo a cobertura para pelo menos oitenta por cento.'),
      // One word misheard of nine ("textos"), accents and case aside.
      me(10.1, 13.9, 'Eu escrevo os textos do Checkout até quinta feira'),
      // Across the two system Segments.
      me(13, 16, 'quinta-feira e subo a cobertura'),
      // Part of one.
      me(16, 18, 'pelo menos oitenta por cento')
    ]

    expect(dropEchoes(transcript)).toEqual(transcript.slice(0, 2))
  })

  test('keeps the User repeating a few of the words being said, as people do to agree', () => {
    const transcript = [
      others(
        1,
        9,
        'A causa raiz foi uma migration que criou um índice sem usar o modo concorrente.'
      ),
      me(4, 6, 'Sem o modo concorrente, claro.')
    ]

    expect(dropEchoes(transcript)).toEqual(transcript)
  })

  test('keeps a reply of common words that a long "Others" Segment only says far apart', () => {
    const transcript = [
      others(
        1,
        11,
        'Eu fiz a revisão ontem e acho importante que a gente deixe o deploy para quando não tiver ninguém de plantão.'
      ),
      me(5, 6.5, 'Eu acho que não.')
    ]

    expect(dropEchoes(transcript)).toEqual(transcript)
  })

  test('keeps the User talking over others: same time, different words', () => {
    const transcript = [
      others(1, 6, 'Então a ideia é migrar o banco para o Postgres na próxima sprint.'),
      me(3, 5, 'Mas quem vai cuidar do rollback se der errado?')
    ]

    expect(dropEchoes(transcript)).toEqual(transcript)
  })

  test('keeps the User repeating what was said once it is no longer being said', () => {
    const transcript = [
      others(1, 3, 'O deploy fica para quarta-feira.'),
      me(6, 8, 'O deploy fica para quarta-feira.')
    ]

    expect(dropEchoes(transcript)).toEqual(transcript)
  })

  test('keeps a short reply that happens to use a word being said, like "Sim."', () => {
    const transcript = [
      others(1, 5, 'Sim, a gente pode adiantar isso, sim.'),
      me(2, 2.5, 'Sim.'),
      me(4, 4.6, 'Claro, sim.')
    ]

    expect(dropEchoes(transcript)).toEqual(transcript)
  })

  test('keeps a "Me" Segment with no words, and never drops one with no "Others" Segment', () => {
    const transcript = [me(1, 2, '...'), me(3, 6, 'Vamos fazer o deploy na quarta-feira.')]

    expect(dropEchoes(transcript)).toEqual(transcript)
  })
})
