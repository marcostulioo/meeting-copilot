import { describe, expect, it } from 'vitest'
import { normalizeForWer } from '../../evals/lib/normalize'

describe('normalizeForWer', () => {
  it('lowercases and drops punctuation, so only the words are compared', () => {
    expect(normalizeForWer('Bom dia, pessoal! Vamos revisar o Backlog?')).toEqual([
      'bom',
      'dia',
      'pessoal',
      'vamos',
      'revisar',
      'o',
      'backlog'
    ])
  })

  it('keeps diacritics, which tell Portuguese words apart ("é" is not "e")', () => {
    expect(normalizeForWer('Ela é a avó, e está aqui')).toEqual([
      'ela',
      'é',
      'a',
      'avó',
      'e',
      'está',
      'aqui'
    ])
  })

  it('treats a decomposed accent (as macOS file names spell it) like the composed one', () => {
    expect(normalizeForWer('orc\u0327amento')).toEqual(normalizeForWer('or\u00e7amento'))
  })

  it('drops diacritics only when asked, to see how many errors are accents alone', () => {
    expect(normalizeForWer('Ela é a avó; está aqui', { removeDiacritics: true })).toEqual([
      'ela',
      'e',
      'a',
      'avo',
      'esta',
      'aqui'
    ])
  })

  it('spells out numbers, so "19" and "dezenove" are the same word', () => {
    expect(normalizeForWer('19 feridos')).toEqual(normalizeForWer('dezenove feridos'))
  })

  // Spelled the way pt-BR reads them: "e" inside each group, and between groups only before the
  // last non-zero one when it is under a hundred or a round hundred.
  it.each([
    [0, 'zero'],
    [1, 'um'],
    [16, 'dezesseis'],
    [21, 'vinte e um'],
    [100, 'cem'],
    [101, 'cento e um'],
    [115, 'cento e quinze'],
    [200, 'duzentos'],
    [999, 'novecentos e noventa e nove'],
    [1000, 'mil'],
    [1001, 'mil e um'],
    [1100, 'mil e cem'],
    [1250, 'mil duzentos e cinquenta'],
    [2026, 'dois mil e vinte e seis'],
    [21000, 'vinte e um mil'],
    [100000, 'cem mil'],
    [1000000, 'um milhão'],
    [1230000, 'um milhão duzentos e trinta mil'],
    [2500000, 'dois milhões e quinhentos mil'],
    [1000005, 'um milhão e cinco'],
    [3000000000, 'três bilhões']
  ])('reads %i as "%s"', (number, words) => {
    expect(normalizeForWer(String(number))).toEqual(words.split(' '))
  })

  it('reads a dot between groups of three digits as a thousands separator', () => {
    expect(normalizeForWer('1.500 usuários')).toEqual(['mil', 'e', 'quinhentos', 'usuários'])
  })

  it('reads a comma between digits as a decimal point', () => {
    expect(normalizeForWer('cresceu 3,5 pontos')).toEqual([
      'cresceu',
      'três',
      'vírgula',
      'cinco',
      'pontos'
    ])
    expect(normalizeForWer('0,05')).toEqual(['zero', 'vírgula', 'zero', 'cinco'])
  })

  it('reads a percent sign as "por cento"', () => {
    expect(normalizeForWer('10% dos testes')).toEqual(normalizeForWer('dez por cento dos testes'))
  })

  it('reads an amount in reais the way it is said', () => {
    expect(normalizeForWer('custa R$ 50 mil por mês')).toEqual(
      normalizeForWer('custa cinquenta mil reais por mês')
    )
    expect(normalizeForWer('R$ 1 milhão')).toEqual(normalizeForWer('um milhão de reais'))
    expect(normalizeForWer('R$ 1')).toEqual(normalizeForWer('um real'))
  })

  it('reads long decimal parts one digit at a time too', () => {
    expect(normalizeForWer('0,1234567890123')).toEqual(
      'zero vírgula um dois três quatro cinco seis sete oito nove zero um dois três'.split(' ')
    )
  })

  it('reads a run of more than twelve digits one digit at a time', () => {
    expect(normalizeForWer('1234567890123')).toEqual(
      'um dois três quatro cinco seis sete oito nove zero um dois três'.split(' ')
    )
  })

  it('accepts both spellings of fourteen', () => {
    expect(normalizeForWer('quatorze')).toEqual(normalizeForWer('14'))
  })

  it('compares cardinals regardless of gender, since digits do not say it ("2 pessoas")', () => {
    expect(normalizeForWer('2 pessoas, 1 reunião e 200 horas')).toEqual(
      normalizeForWer('duas pessoas, uma reunião e duzentas horas')
    )
  })

  it('splits hyphenated words, so a hyphen alone is never an error', () => {
    expect(normalizeForWer('sexta-feira')).toEqual(['sexta', 'feira'])
  })
})
