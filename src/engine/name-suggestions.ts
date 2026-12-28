// Speaker name suggestions (ticket 48): a name for each unnamed Speaker, guessed from what was
// said, never from how it sounded (ADR 0004). A local, rule-based pass over the Final
// Transcript's text, in Portuguese and English:
// - an introduction names the Speaker who says it ("aqui é o Bruno", "I'm Carla");
// - thanks or agreement right after a turn name the Speaker of that turn ("Obrigado, Ana");
// - a question that ends a turn with a name names the Speaker who answers ("E você, Ana?").
// Each suggestion carries the Segments it rests on, so the User checks it before accepting.
// Nothing here leaves the Mac, and nothing is stored but what the User dismisses.
import type { NameSuggestion, NameSuggestionReason } from './types'

/** A Final Transcript Segment as the rules read it: its Speaker label (not the name) and text. */
export interface LabeledText {
  id: number
  /** The Speaker label ("Me", "Speaker 2", "Others"…), null when the voice was not told apart. */
  label: string | null
  text: string
}

export interface NameSuggestionInput {
  /** The Final Transcript, in order. */
  segments: readonly LabeledText[]
  /** The labels of the Speakers that can be named and have no name yet, in the order shown. */
  unnamed: readonly string[]
  /** Names no Speaker can be given by a suggestion: other Speakers' names, the User's name. */
  taken: readonly string[]
  /** The Meeting's participants, as the User wrote them: their spelling wins. */
  participants: readonly string[]
  /** Suggestions the User dismissed, which never come back. */
  dismissed: readonly { label: string; name: string }[]
}

/** The most Segments a suggestion shows as its evidence. */
export const MAX_SUGGESTION_EVIDENCE = 6

const WEIGHT: Record<NameSuggestionReason, number> = { introduced: 3, addressed: 1 }
/** What naming a participant adds: the User already said this person was there. */
const PARTICIPANT_BONUS = 1

/** Case and accents ignored: how names and dismissals are compared. */
export const nameKey = (name: string): string =>
  name.normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase()

// Not a letter before: JavaScript's \b only knows ASCII, and names have accents.
const START = '(?<![\\p{L}\\p{M}\\p{N}])'
const WORD = "\\p{L}[\\p{L}\\p{M}'’-]*"
// One or two words; the second is kept only when it reads as part of a name (see nameOf).
const NAME = `(${WORD}(?:[ \\t]+${WORD})?)`

const pattern = (source: string): RegExp => new RegExp(source, 'iu')

/** Phrases where the Speaker says their own name. */
const INTRODUCTIONS: RegExp[] = [
  pattern(`${START}(?:o\\s+)?meu\\s+nome\\s+(?:é|e)\\s+(?:o\\s+|a\\s+)?${NAME}`),
  pattern(`${START}(?:eu\\s+)?me\\s+chamo\\s+${NAME}`),
  pattern(`${START}aqui\\s+(?:é|e)\\s+(?:o\\s+|a\\s+)?${NAME}`),
  pattern(`${START}(?:eu\\s+)?sou\\s+(?:o|a)\\s+${NAME}`),
  pattern(`${START}my\\s+name(?:\\s+is|['’]s)\\s+${NAME}`),
  pattern(`${START}(?:i['’]m|i\\s+am)\\s+${NAME}`),
  pattern(`(?:^|[.!?,]\\s+)this\\s+is\\s+${NAME}`),
  pattern(`^\\s*${NAME}\\s+(?:aqui|falando|here|speaking)(?![\\p{L}\\p{M}])`)
]

/** Thanks at the start of a turn, addressed to the Speaker of the turn before. */
const THANKS =
  '(?:(?:muito|muitíssimo)\\s+)?(?:obrigad[oa]|brigad[oa]|valeu|thanks|thank\\s+you|cheers)(?:\\s+(?:mesmo|demais|so\\s+much|a\\s+lot))?'
/** Agreement at the start of a turn: only with a comma, "Boa, Ana", or it is just a sentence. */
const AGREEMENT =
  '(?:boa|ótimo|otimo|perfeito|show|beleza|concordo|exato|isso|entendi|legal|great|perfect|good\\s+point|agreed|exactly|got\\s+it|nice|right)'
const AFTER_A_TURN: RegExp[] = [
  pattern(`^\\s*${THANKS}\\s*,?\\s+${NAME}(?![\\p{L}\\p{M}])`),
  pattern(`^\\s*${AGREEMENT}\\s*,\\s*${NAME}(?![\\p{L}\\p{M}])`)
]

/** A question that ends a turn with a name: the next Speaker is who was asked. */
const ASKED_AT_THE_END = pattern(`,\\s*${NAME}\\s*\\?\\s*$`)
/** A question opened by a name ("Ana, você consegue?"): only trusted for a participant. */
const ASKED_AT_THE_START = pattern(`^\\s*${NAME}\\s*,[^?]*\\?\\s*$`)

/** Capitalized words that open sentences or address a group, never a person's name. */
// prettier-ignore
const NOT_NAMES = new Set(
  [
    // Portuguese
    'gente', 'pessoal', 'galera', 'turma', 'todos', 'todas', 'todo', 'tudo', 'time', 'equipe',
    'senhor', 'senhora', 'cara', 'mano', 'amigo', 'amiga', 'chefe', 'deus', 'sim', 'não', 'nao',
    'bom', 'boa', 'então', 'entao', 'eu', 'você', 'voce', 'vocês', 'voces', 'ele', 'ela', 'olha',
    'mas', 'tá', 'ta', 'né', 'ne', 'aí', 'ai', 'agora', 'aqui', 'certo', 'beleza', 'claro',
    'responsável', 'responsavel', 'dono', 'dona', 'novo', 'nova', 'gerente', 'líder', 'lider',
    // English
    'everyone', 'everybody', 'all', 'guys', 'team', 'folks', 'sir', 'madam', 'man', 'buddy',
    'yes', 'no', 'okay', 'ok', 'so', 'sure', 'sorry', 'glad', 'happy', 'here', 'going', 'not',
    'just', 'really', 'back', 'done', 'fine', 'good', 'great', 'the', 'a', 'an', 'i', 'you',
    'we', 'they', 'it', 'this', 'that', 'well', 'now', 'right', 'there', 'in', 'on', 'at',
    'afraid', 'excited', 'speaking', 'calling', 'new', 'still', 'also', 'very', 'pretty',
    // Speaker labels
    'speaker', 'others', 'me'
  ].map(nameKey)
)

const capitalized = (word: string): boolean => {
  const first = word[0]
  return first !== first.toLowerCase() && first === first.toUpperCase()
}

/**
 * The name a phrase gives, from the one or two words after its cue, or null when they don't read
 * as a person's name. A participant matches whatever its case and accents, and gives its own
 * spelling (a first name alone gives the participant when only one has it); anything else must be
 * capitalized, as transcripts write names, and not a common word.
 */
function nameOf(raw: string, participants: readonly string[]): string | null {
  const words = raw.split(/\s+/)
  const known = (key: string): string | undefined =>
    participants.find((participant) => nameKey(participant) === key)
  const whole = known(nameKey(words.join(' ')))
  if (whole) return whole
  const first = known(nameKey(words[0]))
  if (first) return first
  const byFirstName = participants.filter(
    (participant) => nameKey(participant).split(' ')[0] === nameKey(words[0])
  )
  if (byFirstName.length === 1) return byFirstName[0]

  const reads = (word: string): boolean =>
    word.length >= 2 && capitalized(word) && !NOT_NAMES.has(nameKey(word))
  if (!reads(words[0])) return null
  return words[1] && reads(words[1]) ? `${words[0]} ${words[1]}` : words[0]
}

interface Clue {
  label: string
  name: string
  reason: NameSuggestionReason
  segmentIds: number[]
}

interface Turn {
  label: string | null
  segments: LabeledText[]
}

/** Consecutive Segments of one Speaker; a Segment with no Speaker is a turn of its own. */
function turnsOf(segments: readonly LabeledText[]): Turn[] {
  const turns: Turn[] = []
  for (const segment of segments) {
    const last = turns.at(-1)
    if (last && segment.label !== null && last.label === segment.label) {
      last.segments.push(segment)
    } else {
      turns.push({ label: segment.label, segments: [segment] })
    }
  }
  return turns
}

/** Every clue the transcript gives, in order: who might be called what, and where it was said. */
function cluesIn(segments: readonly LabeledText[], participants: readonly string[]): Clue[] {
  const clues: Clue[] = []
  const participantKeys = new Set(participants.map(nameKey))
  const add = (
    label: string | null,
    raw: string | undefined,
    reason: NameSuggestionReason,
    segmentIds: number[],
    { participantsOnly = false } = {}
  ): void => {
    if (label === null || raw === undefined) return
    const name = nameOf(raw, participants)
    if (!name || (participantsOnly && !participantKeys.has(nameKey(name)))) return
    clues.push({ label, name, reason, segmentIds })
  }

  for (const segment of segments) {
    for (const introduction of INTRODUCTIONS) {
      add(segment.label, introduction.exec(segment.text)?.[1], 'introduced', [segment.id])
    }
  }

  const turns = turnsOf(segments)
  turns.forEach((turn, index) => {
    const before = turns[index - 1]
    const after = turns[index + 1]
    const opening = turn.segments[0]
    const closing = turn.segments.at(-1)!
    if (before && before.label !== turn.label) {
      const addressed = before.segments.at(-1)!
      for (const thanks of AFTER_A_TURN) {
        add(before.label, thanks.exec(opening.text)?.[1], 'addressed', [addressed.id, opening.id])
      }
    }
    if (after && after.label !== turn.label) {
      const answer = after.segments[0]
      add(after.label, ASKED_AT_THE_END.exec(closing.text)?.[1], 'addressed', [
        closing.id,
        answer.id
      ])
      add(
        after.label,
        ASKED_AT_THE_START.exec(closing.text)?.[1],
        'addressed',
        [closing.id, answer.id],
        { participantsOnly: true }
      )
    }
  })
  return clues
}

/**
 * The names the transcript suggests for its unnamed Speakers: at most one per Speaker and one
 * Speaker per name, the best supported first (an introduction weighs more than being addressed,
 * a participant more than a stranger, more clues more than fewer), in the order of `unnamed`.
 * Dismissed pairs never come back; the Speaker's next best name may.
 */
export function suggestSpeakerNames(input: NameSuggestionInput): NameSuggestion[] {
  const unnamed = new Set(input.unnamed)
  const taken = new Set(input.taken.map(nameKey))
  const dismissed = new Set(input.dismissed.map(({ label, name }) => `${label}\n${nameKey(name)}`))
  const order = new Map(input.segments.map((segment, index) => [segment.id, index]))
  const participantKeys = new Set(input.participants.map(nameKey))

  interface Candidate {
    label: string
    name: string
    score: number
    reason: NameSuggestionReason
    segmentIds: Set<number>
    firstAt: number
  }
  const candidates = new Map<string, Candidate>()
  for (const clue of cluesIn(input.segments, input.participants)) {
    const key = `${clue.label}\n${nameKey(clue.name)}`
    if (!unnamed.has(clue.label) || taken.has(nameKey(clue.name)) || dismissed.has(key)) continue
    const firstAt = Math.min(...clue.segmentIds.map((id) => order.get(id)!))
    const candidate = candidates.get(key)
    if (candidate) {
      candidate.score += WEIGHT[clue.reason]
      if (clue.reason === 'introduced') candidate.reason = 'introduced'
      for (const id of clue.segmentIds) candidate.segmentIds.add(id)
      candidate.firstAt = Math.min(candidate.firstAt, firstAt)
    } else {
      candidates.set(key, {
        label: clue.label,
        name: clue.name,
        reason: clue.reason,
        score:
          WEIGHT[clue.reason] + (participantKeys.has(nameKey(clue.name)) ? PARTICIPANT_BONUS : 0),
        segmentIds: new Set(clue.segmentIds),
        firstAt
      })
    }
  }

  const chosen = new Map<string, NameSuggestion>()
  const namesGiven = new Set<string>()
  const best = [...candidates.values()].sort((a, b) => b.score - a.score || a.firstAt - b.firstAt)
  for (const candidate of best) {
    if (chosen.has(candidate.label) || namesGiven.has(nameKey(candidate.name))) continue
    namesGiven.add(nameKey(candidate.name))
    chosen.set(candidate.label, {
      label: candidate.label,
      name: candidate.name,
      reason: candidate.reason,
      evidenceSegmentIds: [...candidate.segmentIds]
        .sort((a, b) => order.get(a)! - order.get(b)!)
        .slice(0, MAX_SUGGESTION_EVIDENCE)
    })
  }
  return input.unnamed.flatMap((label) => {
    const suggestion = chosen.get(label)
    return suggestion ? [suggestion] : []
  })
}
