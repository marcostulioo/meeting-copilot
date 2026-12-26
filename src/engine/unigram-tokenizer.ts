// The tokenizer of the embedding model (XLM-RoBERTa's SentencePiece Unigram vocabulary), written
// for memory: Hugging Face's JavaScript tokenizer builds a character trie of the 250,000 pieces
// and parses the 17 MB tokenizer.json into objects, ~200 MB for a process that should stay small.
// Here the pieces stay UTF-8 bytes, copied from the file into one buffer with a hash table of
// ids, and their scores sit in one Float32Array: ~8 MB, and no string per piece (a Map of 250,000
// strings took ~60 MB, and V8 kept the heap it grew to while parsing them). A test checks it
// gives the same ids as Hugging Face's on Meeting text.
//
// Self-contained (no imports), so the embedding process can import it straight from TypeScript.

/** SentencePiece's word-boundary mark, which starts every word. */
const WORD_BOUNDARY = '\u2581'
/** How much less likely than the rarest piece an unknown character is (SentencePiece's value). */
const UNKNOWN_PENALTY = 10

const utf8 = new TextEncoder()

export class UnigramTokenizer {
  private readonly pieceTable: PieceTable
  private readonly scores: Float32Array
  private readonly unknownScore: number
  /** In characters (code points). */
  private readonly longestPiece: number
  private readonly bos: number
  private readonly eos: number
  private readonly unknown: number

  /**
   * `vocabulary`: each piece (text, or its UTF-8 bytes) with its log-probability; a piece's id is
   * its index.
   */
  constructor(vocabulary: Iterable<readonly [string | Uint8Array, number]>) {
    const table = new PieceTableBuilder()
    const scores: number[] = []
    let lowest = 0
    for (const [piece, score] of vocabulary) {
      table.add(typeof piece === 'string' ? utf8.encode(piece) : piece)
      scores.push(score)
      lowest = Math.min(lowest, score)
    }
    this.pieceTable = table.build()
    this.scores = Float32Array.from(scores)
    this.longestPiece = this.pieceTable.longestPiece
    this.unknownScore = lowest - UNKNOWN_PENALTY
    this.bos = this.special('<s>')
    this.eos = this.special('</s>')
    this.unknown = this.special('<unk>')
  }

  private special(piece: string): number {
    const bytes = utf8.encode(piece)
    const id = this.pieceTable.get(bytes, 0, bytes.length, hashBytes(bytes, 0, bytes.length))
    if (id < 0) throw new Error(`The tokenizer vocabulary has no ${piece}`)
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
    const bytes = utf8.encode(word)
    // Where each character starts in `bytes`, and where the word ends.
    const starts: number[] = []
    for (let i = 0; i < bytes.length; i++) if ((bytes[i] & 0xc0) !== 0x80) starts.push(i)
    const n = starts.length
    starts.push(bytes.length)
    const best = new Float64Array(n + 1).fill(-Infinity)
    const from = new Int32Array(n + 1)
    const via = new Int32Array(n + 1)
    best[0] = 0
    for (let start = 0; start < n; start++) {
      if (best[start] === -Infinity) continue
      let hash = FNV_OFFSET
      let matchedOneChar = false
      for (let end = start + 1; end <= Math.min(n, start + this.longestPiece); end++) {
        for (let i = starts[end - 1]; i < starts[end]; i++) hash = fnvStep(hash, bytes[i])
        const id = this.pieceTable.get(bytes, starts[start], starts[end], hash >>> 0)
        if (id < 0) continue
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

const FNV_OFFSET = 0x811c9dc5
const fnvStep = (hash: number, byte: number): number => Math.imul(hash ^ byte, 0x01000193)

/** FNV-1a of `bytes[from, to)`. */
function hashBytes(bytes: Uint8Array, from: number, to: number): number {
  let hash = FNV_OFFSET
  for (let i = from; i < to; i++) hash = fnvStep(hash, bytes[i])
  return hash >>> 0
}

/** Collects the pieces' bytes into one growing buffer. */
class PieceTableBuilder {
  private pool = new Uint8Array(1 << 16)
  private size = 0
  private readonly offsets: number[] = [0]

  add(piece: Uint8Array): void {
    if (this.size + piece.length > this.pool.length) {
      const grown = new Uint8Array(Math.max(this.pool.length * 2, this.size + piece.length))
      grown.set(this.pool.subarray(0, this.size))
      this.pool = grown
    }
    this.pool.set(piece, this.size)
    this.size += piece.length
    this.offsets.push(this.size)
  }

  build(): PieceTable {
    return new PieceTable(this.pool.slice(0, this.size), Int32Array.from(this.offsets))
  }
}

/**
 * Piece bytes → id: every piece in one buffer, and an open-addressing hash table of ids (the first
 * id wins for a repeated piece).
 */
class PieceTable {
  private readonly pool: Uint8Array
  private readonly offsets: Int32Array
  /** id + 1 per slot, 0 for empty; a power of two at least twice the pieces. */
  private readonly slots: Int32Array
  private readonly mask: number
  readonly longestPiece: number

  constructor(pool: Uint8Array, offsets: Int32Array) {
    this.pool = pool
    this.offsets = offsets
    const count = offsets.length - 1
    let size = 2
    while (size < count * 2) size *= 2
    this.slots = new Int32Array(size)
    this.mask = size - 1
    let longest = 1
    for (let id = 0; id < count; id++) {
      const [from, to] = [offsets[id], offsets[id + 1]]
      let chars = 0
      for (let i = from; i < to; i++) if ((pool[i] & 0xc0) !== 0x80) chars++
      longest = Math.max(longest, chars)
      let slot = hashBytes(pool, from, to) & this.mask
      while (this.slots[slot] !== 0 && !this.matches(this.slots[slot] - 1, pool, from, to)) {
        slot = (slot + 1) & this.mask
      }
      if (this.slots[slot] === 0) this.slots[slot] = id + 1
    }
    this.longestPiece = longest
  }

  /** The id of the piece `bytes[from, to)`, whose FNV-1a is `hash`; -1 for none. */
  get(bytes: Uint8Array, from: number, to: number, hash: number): number {
    for (let slot = hash & this.mask; this.slots[slot] !== 0; slot = (slot + 1) & this.mask) {
      if (this.matches(this.slots[slot] - 1, bytes, from, to)) return this.slots[slot] - 1
    }
    return -1
  }

  private matches(id: number, bytes: Uint8Array, from: number, to: number): boolean {
    const start = this.offsets[id]
    if (this.offsets[id + 1] - start !== to - from) return false
    for (let i = 0; i < to - from; i++) if (this.pool[start + i] !== bytes[from + i]) return false
    return true
  }
}

const QUOTE = 0x22
const BACKSLASH = 0x5c
const OPEN_BRACKET = 0x5b
const CLOSE_BRACKET = 0x5d
const COMMA = 0x2c

/** The [piece, score] pairs of `"vocab": [...]` in a tokenizer.json, read from its bytes. */
function* readVocabulary(bytes: Uint8Array): Generator<[string | Uint8Array, number]> {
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
    const piece = escaped ? (JSON.parse(text.decode(literal)) as string) : literal.subarray(1, -1)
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
