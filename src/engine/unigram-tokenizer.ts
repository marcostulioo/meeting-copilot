// The tokenizer of the embedding model (XLM-RoBERTa's SentencePiece Unigram vocabulary), written
// for memory: Hugging Face's JavaScript tokenizer builds a character trie of the 250,000 pieces
// and parses the 17 MB tokenizer.json into objects, ~200 MB for a process that should stay small.
// Here the pieces live in one Map and their scores in one Float32Array (~20 MB), read straight
// from the file's bytes. A test checks it gives the same ids as Hugging Face's on Meeting text.
//
// Self-contained (no imports), so the embedding process can import it straight from TypeScript.

/** SentencePiece's word-boundary mark, which starts every word. */
const WORD_BOUNDARY = '\u2581'
/** How much less likely than the rarest piece an unknown character is (SentencePiece's value). */
const UNKNOWN_PENALTY = 10

export class UnigramTokenizer {
  private readonly ids = new Map<string, number>()
  private readonly scores: Float32Array
  private readonly unknownScore: number
  private readonly longestPiece: number
  private readonly bos: number
  private readonly eos: number
  private readonly unknown: number

  /** `vocabulary`: each piece with its log-probability; a piece's id is its index. */
  constructor(vocabulary: Iterable<readonly [string, number]>) {
    const scores: number[] = []
    let longest = 1
    let lowest = 0
    for (const [piece, score] of vocabulary) {
      if (!this.ids.has(piece)) this.ids.set(piece, scores.length)
      scores.push(score)
      longest = Math.max(longest, [...piece].length)
      lowest = Math.min(lowest, score)
    }
    this.scores = Float32Array.from(scores)
    this.longestPiece = longest
    this.unknownScore = lowest - UNKNOWN_PENALTY
    this.bos = this.special('<s>')
    this.eos = this.special('</s>')
    this.unknown = this.special('<unk>')
  }

  private special(piece: string): number {
    const id = this.ids.get(piece)
    if (id === undefined) throw new Error(`The tokenizer vocabulary has no ${piece}`)
    return id
  }

  /**
   * Reads the vocabulary of a Hugging Face tokenizer.json (a Unigram model) from its bytes,
   * without parsing the whole file into objects.
   */
  static fromTokenizerJson(bytes: Uint8Array): UnigramTokenizer {
    return new UnigramTokenizer(readVocabulary(bytes))
  }

  /**
   * The token ids of `text`: <s>, the pieces of each word, </s>, at most `maxTokens` in all (the
   * end of a longer text is left out).
   */
  encode(text: string, maxTokens: number): number[] {
    const words = text.normalize('NFKC').split(/\s+/u).filter(Boolean)
    const ids = [this.bos]
    for (const word of words) {
      for (const id of this.pieces(WORD_BOUNDARY + word)) {
        if (ids.length >= maxTokens - 1) return [...ids, this.eos]
        ids.push(id)
      }
    }
    return [...ids, this.eos]
  }

  /** The most likely pieces of one word (Viterbi), unknown characters in a row as one <unk>. */
  private pieces(word: string): number[] {
    const chars = [...word]
    const n = chars.length
    const best = new Float64Array(n + 1).fill(-Infinity)
    const from = new Int32Array(n + 1)
    const via = new Int32Array(n + 1)
    best[0] = 0
    for (let start = 0; start < n; start++) {
      if (best[start] === -Infinity) continue
      let piece = ''
      let matchedOneChar = false
      for (let end = start + 1; end <= Math.min(n, start + this.longestPiece); end++) {
        piece += chars[end - 1]
        const id = this.ids.get(piece)
        if (id === undefined) continue
        if (end === start + 1) matchedOneChar = true
        const score = best[start] + this.scores[id]
        if (score > best[end]) {
          best[end] = score
          from[end] = start
          via[end] = id
        }
      }
      if (!matchedOneChar && best[start] + this.unknownScore > best[start + 1]) {
        best[start + 1] = best[start] + this.unknownScore
        from[start + 1] = start
        via[start + 1] = this.unknown
      }
    }
    const pieces: number[] = []
    for (let end = n; end > 0; end = from[end]) {
      const id = via[end]
      if (id !== this.unknown || pieces.at(-1) !== this.unknown) pieces.push(id)
    }
    return pieces.reverse()
  }
}

const QUOTE = 0x22
const BACKSLASH = 0x5c
const OPEN_BRACKET = 0x5b
const CLOSE_BRACKET = 0x5d
const COMMA = 0x2c

/** The [piece, score] pairs of `"vocab": [...]` in a tokenizer.json, read from its bytes. */
function* readVocabulary(bytes: Uint8Array): Generator<[string, number]> {
  const text = new TextDecoder()
  const key = indexOf(bytes, '"vocab"')
  if (key < 0) throw new Error('The tokenizer has no Unigram vocab')
  let at = skipSpaces(bytes, key + '"vocab"'.length)
  if (bytes[at] !== 0x3a) throw new Error('The tokenizer has no Unigram vocab')
  at = skipSpaces(bytes, at + 1)
  if (bytes[at] !== OPEN_BRACKET) throw new Error('The tokenizer has no Unigram vocab')
  at = skipSpaces(bytes, at + 1)
  while (bytes[at] === OPEN_BRACKET) {
    // ["piece", score]
    at = skipSpaces(bytes, at + 1)
    const start = at
    let escaped = false
    for (at++; bytes[at] !== QUOTE; at++) {
      if (bytes[at] === BACKSLASH) {
        escaped = true
        at++
      }
    }
    const literal = bytes.subarray(start, at + 1)
    const piece = escaped
      ? (JSON.parse(text.decode(literal)) as string)
      : text.decode(literal.subarray(1, -1))
    at = skipSpaces(bytes, at + 1) + 1 // the comma
    const numberStart = skipSpaces(bytes, at)
    at = numberStart
    while (bytes[at] !== CLOSE_BRACKET && bytes[at] !== COMMA && bytes[at] > 0x20) at++
    yield [piece, Number(text.decode(bytes.subarray(numberStart, at)))]
    at = skipSpaces(bytes, skipSpaces(bytes, at) + 1) // past "]"
    if (bytes[at] === COMMA) at = skipSpaces(bytes, at + 1)
  }
}

function skipSpaces(bytes: Uint8Array, from: number): number {
  let at = from
  while (bytes[at] === 0x20 || bytes[at] === 0x0a || bytes[at] === 0x0d || bytes[at] === 0x09) at++
  return at
}

function indexOf(bytes: Uint8Array, ascii: string): number {
  const first = ascii.charCodeAt(0)
  outer: for (let i = bytes.indexOf(first); i >= 0; i = bytes.indexOf(first, i + 1)) {
    for (let j = 1; j < ascii.length; j++) {
      if (bytes[i + j] !== ascii.charCodeAt(j)) continue outer
    }
    return i
  }
  return -1
}
