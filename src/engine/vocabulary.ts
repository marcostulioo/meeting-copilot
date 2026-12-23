/** Longest term the Vocabulary accepts: a name or a short phrase, not a paragraph. */
const MAX_TERM_LENGTH = 60
/** More terms than could ever fit the prompt; a bound on what is stored, not on what is used. */
const MAX_TERMS = 200

/**
 * How much of the Vocabulary Whisper is given, in UTF-8 bytes of the prompt.
 *
 * whisper.cpp keeps at most n_text_ctx / 2 - 1 = 223 tokens of a carried initial prompt and
 * silently drops the *first* ones beyond that. Its tokenizer never makes a token out of less
 * than one byte, so a prompt of at most 223 bytes always fits, whatever the model, with no
 * tokenizer here. Real prompts take far fewer tokens than bytes (a name is 1 to 3 tokens), which
 * leaves most of the 223 for the text Whisper already transcribed, which it also conditions on.
 */
const PROMPT_BYTE_BUDGET = 223

/**
 * Checks and normalizes the Vocabulary from Settings: terms trimmed with inner spaces collapsed,
 * blank ones dropped, repeats (ignoring case) dropped after the first, the User's order kept.
 */
export function parseVocabulary(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('The Vocabulary must be a list of terms')
  const terms: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') throw new Error('Each Vocabulary term must be text')
    const term = item.replace(/\s+/g, ' ').trim()
    if (term === '' || seen.has(term.toLowerCase())) continue
    if (term.length > MAX_TERM_LENGTH) {
      throw new Error(
        `A Vocabulary term can have at most ${MAX_TERM_LENGTH} characters: "${term.slice(0, 20)}…"`
      )
    }
    seen.add(term.toLowerCase())
    terms.push(term)
  }
  if (terms.length > MAX_TERMS) {
    throw new Error(`The Vocabulary can have at most ${MAX_TERMS} terms`)
  }
  return terms
}

/** The initial prompt for Whisper, and how many of the Vocabulary's terms it holds. */
export interface VocabularyPrompt {
  /** e.g. "Ana Beatriz, Kubernetes, OKR."; null when the Vocabulary is empty. */
  prompt: string | null
  termsInPrompt: number
}

/**
 * The Vocabulary as Whisper's initial prompt: its terms in the User's order, comma-separated,
 * as a sentence. Terms that would take it past the budget are left out, from the first one that
 * does not fit on, so the same Vocabulary always gives the same prompt, the User can tell which
 * terms are used (the first ones), and no term is ever cut in half.
 */
export function vocabularyPrompt(vocabulary: string[]): VocabularyPrompt {
  let fitting = 0
  while (
    fitting < vocabulary.length &&
    Buffer.byteLength(promptOf(vocabulary.slice(0, fitting + 1))) <= PROMPT_BYTE_BUDGET
  ) {
    fitting++
  }
  return {
    prompt: fitting === 0 ? null : promptOf(vocabulary.slice(0, fitting)),
    termsInPrompt: fitting
  }
}

const promptOf = (terms: string[]): string => `${terms.join(', ')}.`
