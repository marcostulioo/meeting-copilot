import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { Tokenizer } from '@huggingface/tokenizers'
import { UnigramTokenizer } from '../../src/engine/unigram-tokenizer'
import { embeddingModelFiles } from '../support/models'

// A tiny XLM-R-like vocabulary: the special tokens first, as XLM-R lists them, then pieces with
// their log-probabilities. The id of a piece is its index.
const vocab: [string, number][] = [
  ['<s>', 0],
  ['<pad>', 0],
  ['</s>', 0],
  ['<unk>', 0],
  ['▁', -2],
  ['▁or', -3],
  ['ça', -3],
  ['▁orça', -4],
  ['mento', -3],
  ['▁orçamento', -9],
  ['o', -5],
  ['r', -5],
  ['ç', -5],
  ['a', -5],
  ['m', -5],
  ['e', -5],
  ['n', -5],
  ['t', -5],
  ['▁de', -2],
  ['▁ok', -2],
  ['!', -3]
]
const id = (piece: string): number => vocab.findIndex(([p]) => p === piece)
const tokenizer = new UnigramTokenizer(vocab)

describe('the Unigram tokenizer of the embedding model', () => {
  test('cuts each word into the pieces whose scores add up highest, between <s> and </s>', () => {
    // "▁orça" + "mento" (-7) beats "▁orçamento" (-9) and "▁or" + "ça" + "mento" (-9).
    expect(tokenizer.encode('orçamento', 512)).toEqual([0, id('▁orça'), id('mento'), 2])
  })

  test('starts every word with the word-boundary mark, whatever the spaces between them', () => {
    expect(tokenizer.encode('  de\t orça\n\nok ', 512)).toEqual([
      0,
      id('▁de'),
      id('▁orça'),
      id('▁ok'),
      2
    ])
  })

  test('reads text in its compatibility form, as the model was trained (NFKC)', () => {
    // A decomposed "ç" (c + combining cedilla) and a full-width "!" read as the usual characters.
    expect(tokenizer.encode('orc\u0327a\uFF01', 512)).toEqual([0, id('▁orça'), id('!'), 2])
  })

  test('gives characters it has no piece for one <unk>, however many there are in a row', () => {
    expect(tokenizer.encode('ok 日本語 de', 512)).toEqual([0, id('▁ok'), id('▁'), 3, id('▁de'), 2])
  })

  test('cuts long text to the model’s limit, keeping the closing </s>', () => {
    expect(tokenizer.encode('de de de de de', 4)).toEqual([0, id('▁de'), id('▁de'), 2])
  })

  test('gives just <s> and </s> for text with no words', () => {
    expect(tokenizer.encode(' \n ', 512)).toEqual([0, 2])
  })

  test('reads its vocabulary from a tokenizer.json, escaped pieces included', () => {
    const json = JSON.stringify({
      normalizer: { type: 'Precompiled', precompiled_charsmap: 'AAAA' },
      model: {
        type: 'Unigram',
        unk_id: 3,
        vocab: [
          ['<s>', 0],
          ['<pad>', 0],
          ['</s>', 0],
          ['<unk>', 0],
          ['▁"x"', -1.5e-1],
          ['▁\\', -2]
        ]
      }
    })
    const fromJson = UnigramTokenizer.fromTokenizerJson(Buffer.from(json))

    expect(fromJson.encode('"x" \\', 512)).toEqual([0, 4, 5, 2])
  })

  test('refuses a tokenizer.json without a Unigram vocabulary', () => {
    expect(() => UnigramTokenizer.fromTokenizerJson(Buffer.from('{"model":{}}'))).toThrow(/vocab/)
  })

  const model = embeddingModelFiles()
  test.skipIf(!model)(
    'tokenizes Meeting text exactly as Hugging Face’s tokenizer does with the real vocabulary',
    () => {
      const bytes = readFileSync(model!.tokenizerPath)
      const ours = UnigramTokenizer.fromTokenizerJson(bytes)
      const reference = new Tokenizer(JSON.parse(bytes.toString('utf8')), {})
      for (const text of [
        'query: quem vai consertar o problema de autenticação?',
        'passage: Consigo, sim. Eu corrijo o login até quarta-feira e já abro o pull request.',
        'A cobertura de testes lá está em 40%, e toda vez que mexemos no carrinho algo quebra.',
        'Decidimos migrar o Kafka para o MSK — R$ 12.500 por mês, “sem SLA” (por enquanto).',
        'Ação: Thaynara revisa o OKR do 3º trimestre; prazo: 15/01. Ok?',
        'pão, maçã, coração, atenção, ônibus, Über, naïve, Ångström',
        'e-mail, follow-up, deploy às 14h30 — https://example.com/a?b=c'
      ]) {
        expect(ours.encode(text, 512), text).toEqual(reference.encode(text).ids)
      }
    }
  )
})
