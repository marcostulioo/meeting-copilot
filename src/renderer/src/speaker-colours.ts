import type { Channel, Speaker } from '../../engine/types'

// Which colour each Speaker of a Meeting gets, wherever the app shows Speakers: the Transcript,
// the Summary's owner chips, the Speakers section, the Meeting list and the floating window.
// The colours themselves are the tokens --speaker-me and --speaker-1…5 (tokens.css); speakers.css
// maps `data-speaker-colour` to them.

/** A Speaker's colour: graphite for the User ("me"), or one of the five palette colours. */
export type SpeakerColour = 'me' | 1 | 2 | 3 | 4 | 5

/** How many colours the other Speakers share before they repeat. */
export const SPEAKER_PALETTE_SIZE = 5

/** The label of the User's Speaker, which the engine may show as the User's name. */
const USER_SPEAKER = 'Me'

/** A voice as it shows up: a Speaker's name (none when unknown) and whether it is the User. */
export interface Voice {
  name: string | null | undefined
  isUser: boolean
}

/** Each Speaker of a Meeting by name, with its colour, in order of first appearance. */
export type SpeakerColours = ReadonlyMap<string, SpeakerColour>

/**
 * Gives each Speaker of a Meeting its colour, the same every time for the same Meeting: the
 * User always "me"; the others 1, 2… in the order they first appear, back to 1 after the fifth.
 * `voices` may repeat a Speaker (e.g. one per Segment); voices with no name are skipped, and
 * "Me" is the User whatever `isUser` says.
 */
export function assignSpeakerColours(voices: Iterable<Voice>): SpeakerColours {
  const colours = new Map<string, SpeakerColour>()
  let others = 0
  for (const { name, isUser } of voices) {
    if (!name || colours.has(name)) continue
    if (isUser || name === USER_SPEAKER) {
      colours.set(name, 'me')
    } else {
      colours.set(name, ((others % SPEAKER_PALETTE_SIZE) + 1) as SpeakerColour)
      others++
    }
  }
  return colours
}

/**
 * The colours of a Final or Provisional Transcript's Speakers, from its Segments in time order:
 * the microphone Channel is the User, whatever name the User goes by.
 */
export const coloursOfTranscript = (
  segments: Iterable<{ speaker: string | null; channel: Channel | null }>
): SpeakerColours =>
  assignSpeakerColours(
    Array.from(segments, (s) => ({ name: s.speaker, isUser: s.channel === 'microphone' }))
  )

/**
 * The colours of a Meeting's Speakers as the engine lists them (in order of first appearance):
 * the label "Me" is the User, whatever name it shows.
 */
export const coloursOfSpeakers = (speakers: Iterable<Speaker>): SpeakerColours =>
  assignSpeakerColours(
    Array.from(speakers, (s) => ({ name: s.name, isUser: s.label === USER_SPEAKER }))
  )

const comparable = (name: string): string => name.trim().toLocaleLowerCase()

/**
 * The colour of `name` among a Meeting's `colours`, whatever its case and the spaces around it
 * (e.g. an Action Item owner the Summary wrote); "Me" is always the User's. Undefined for no
 * name or one that is not a Speaker of the Meeting.
 */
export function speakerColourOf(
  colours: SpeakerColours,
  name: string | null | undefined
): SpeakerColour | undefined {
  if (!name?.trim()) return undefined
  if (comparable(name) === comparable(USER_SPEAKER)) return 'me'
  const exact = colours.get(name)
  if (exact !== undefined) return exact
  for (const [speaker, colour] of colours) {
    if (comparable(speaker) === comparable(name)) return colour
  }
  return undefined
}

/**
 * `name` as the app shows a Speaker: "Me" (e.g. the owner of an Action Item in a Summary written
 * before the User gave a name) as the name the User's Segments show in `segments`, which the
 * engine gives the User's name; any other name as it is.
 */
export function speakerShown(
  name: string,
  segments: Iterable<{ speaker: string | null; channel: Channel | null }>
): string {
  if (comparable(name) !== comparable(USER_SPEAKER)) return name
  for (const s of segments) if (s.channel === 'microphone' && s.speaker) return s.speaker
  return name
}
