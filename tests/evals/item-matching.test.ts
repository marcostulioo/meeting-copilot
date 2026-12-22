import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseGroundTruth } from '../../evals/lib/ground-truth'
import { matchItems, MATCH_THRESHOLD, textSimilarity } from '../../evals/lib/item-matching'

const DATASET = join(__dirname, '..', '..', 'evals', 'datasets', 'synthetic-meetings')
type Category = 'decisions' | 'actionItems' | 'openQuestions'
const CATEGORIES: Category[] = ['decisions', 'actionItems', 'openQuestions']

/** Every expected item of the dataset reworded the way a model writes it, by hand. */
const reworded = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'reworded-items.json'), 'utf8')
) as Record<string, Record<Category, string[]>>
const meetingIds = Object.keys(reworded).filter((key) => !key.startsWith('_'))

const expectedTexts = (id: string, category: Category): string[] =>
  parseGroundTruth(JSON.parse(readFileSync(join(DATASET, `${id}.ground-truth.json`), 'utf8')))[
    category
  ].map((item) => item.text)

describe('matchItems', () => {
  it('pairs a reworded item with the expected one, ignoring case, accents, plurals and filler words', () => {
    const matches = matchItems(
      ['Deploys só de segunda a quinta, nunca na sexta'],
      ['Não fazer deploy na sexta: só de segunda a quinta-feira']
    )
    expect(matches).toEqual([{ expected: 0, generated: 0, similarity: expect.any(Number) }])
  })

  it('does not pair items about different things', () => {
    expect(
      matchItems(
        ['Configurar no Datadog o alerta de latência no p99'],
        ['Mandar o resumo no canal do incidente']
      )
    ).toEqual([])
  })

  it('matches each item at most once, keeping the most similar pair', () => {
    const matches = matchItems(
      ['Atualizar a descrição da vaga de backend'],
      ['Atualizar a vaga', 'Atualizar a descrição da vaga de backend hoje']
    )
    expect(matches).toEqual([{ expected: 0, generated: 1, similarity: expect.any(Number) }])
  })

  it('tells apart two items of a meeting that share words, by pairing the closest first', () => {
    const expected = [
      'Montar uma proposta com duas opções de cronograma e mandar para o Otávio',
      'Preparar uma estimativa técnica das duas opções de cronograma'
    ]
    const generated = [
      'Paula prepara a estimativa técnica para as duas opções de cronograma',
      'Nina monta uma proposta com duas opções de cronograma e envia ao Otávio'
    ]
    expect(matchItems(expected, generated).map((m) => [m.expected, m.generated])).toEqual([
      [0, 1],
      [1, 0]
    ])
  })

  it('folds numbers written in digits or words', () => {
    expect(
      textSimilarity(
        'Subir a cobertura para pelo menos 80%',
        'Subir a cobertura para pelo menos oitenta por cento'
      )
    ).toBe(1)
  })

  it('finds nothing to match in empty lists', () => {
    expect(matchItems([], ['Algo'])).toEqual([])
    expect(matchItems(['Algo'], [])).toEqual([])
    expect(textSimilarity('', 'de a o')).toBe(0)
  })

  // Calibration of MATCH_THRESHOLD: on every meeting of the dataset, each reworded item pairs
  // with its own expected item and with no other.
  describe.each(meetingIds)('on %s, reworded the way a model writes it', (id) => {
    it.each(CATEGORIES)('pairs every one of the %s with its own expected item', (category) => {
      const expected = expectedTexts(id, category)
      const matches = matchItems(expected, reworded[id][category])
      expect(matches.map((m) => [m.expected, m.generated])).toEqual(expected.map((_, i) => [i, i]))
      for (const match of matches) expect(match.similarity).toBeGreaterThanOrEqual(MATCH_THRESHOLD)
    })
  })
})
