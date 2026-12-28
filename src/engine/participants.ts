// Participants (ticket 48): who took part in a Meeting, as the User lists them. They are names
// the User typed, never anything recognized from a voice (ADR 0004).
import { nameKey } from './name-suggestions'

/** The longest participant name: a person's name, not a sentence (as "Your name"). */
export const MAX_PARTICIPANT_NAME_LENGTH = 60
/** The most participants a Meeting can list. */
export const MAX_PARTICIPANTS = 50

/**
 * Checks and tidies the participants the User listed: each name trimmed, on one line, at most
 * MAX_PARTICIPANT_NAME_LENGTH characters; blanks dropped; a name repeated (ignoring case and
 * accents) kept once, where it first came. Throws for anything else, or for more than
 * MAX_PARTICIPANTS.
 */
export function parseParticipants(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('Participants must be a list of names')
  const names: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') throw new Error('A participant must be a name')
    const name = item.trim()
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error('A participant must fit on one line')
    if (name.length > MAX_PARTICIPANT_NAME_LENGTH) {
      throw new Error(
        `A participant's name can be at most ${MAX_PARTICIPANT_NAME_LENGTH} characters long`
      )
    }
    if (name === '' || seen.has(nameKey(name))) continue
    seen.add(nameKey(name))
    names.push(name)
  }
  if (names.length > MAX_PARTICIPANTS) {
    throw new Error(`A Meeting can list at most ${MAX_PARTICIPANTS} participants`)
  }
  return names
}

/** The participants with `name` added at the end, unless one of them already has it. */
export const withParticipant = (participants: readonly string[], name: string): string[] =>
  participants.some((participant) => nameKey(participant) === nameKey(name))
    ? [...participants]
    : [...participants, name]
