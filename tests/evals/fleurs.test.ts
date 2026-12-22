import { describe, expect, it } from 'vitest'
import { FleursSelection, parseFleursTsv } from '../../evals/lib/fleurs'

// Lines in the format of FLEURS' pt_br/test.tsv (tab-separated, no header).
const tsv = [
  [
    '1860',
    '311.wav',
    'O gabinete afirmou que 19 dos feridos eram agentes.',
    'o gabinete afirmou que 19 dos feridos eram agentes',
    'o | g a b',
    '142080',
    'MALE'
  ],
  [
    '1860',
    '293.wav',
    'O gabinete afirmou que 19 dos feridos eram agentes.',
    'o gabinete afirmou que 19 dos feridos eram agentes',
    'o | g a b',
    '114240',
    'FEMALE'
  ],
  [
    '1901',
    '100.wav',
    'A ponte foi aberta em 2011.',
    'a ponte foi aberta em 2011',
    'a | p o n',
    '96000',
    'FEMALE'
  ]
]
  .map((columns) => columns.join('\t'))
  .join('\n')

describe('parseFleursTsv', () => {
  it('indexes each recording by file name, keeping the raw transcription as the reference', () => {
    const rows = parseFleursTsv(`${tsv}\n`)
    expect(rows.size).toBe(3)
    expect(rows.get('100.wav')).toEqual({
      sentenceId: '1901',
      file: '100.wav',
      reference: 'A ponte foi aberta em 2011.',
      gender: 'FEMALE',
      durationMs: 6000
    })
  })
})

describe('FleursSelection', () => {
  it('takes recordings in the order offered, one per sentence, until it has enough', () => {
    const selection = new FleursSelection(parseFleursTsv(tsv), 2)
    expect(selection.offer('test/311.wav')?.sentenceId).toBe('1860')
    // Same sentence read by someone else: skipped, so the subset covers more text.
    expect(selection.offer('test/293.wav')).toBeUndefined()
    expect(selection.complete).toBe(false)
    expect(selection.offer('test/100.wav')?.sentenceId).toBe('1901')
    expect(selection.complete).toBe(true)
    expect(selection.picked.map((row) => row.file)).toEqual(['311.wav', '100.wav'])
  })

  it('ignores files that are not in the transcription list', () => {
    const selection = new FleursSelection(parseFleursTsv(tsv), 1)
    expect(selection.offer('test/unknown.wav')).toBeUndefined()
    expect(selection.picked).toEqual([])
  })
})
