// The synthetic meeting dataset's formats: the script a person writes (MeetingScript) and
// the ground truth generated from it with the audio (MeetingGroundTruth). Documented in
// evals/README.md; ticket 14 (DER) reads the Speaker turns, ticket 20 (Summary evals) the
// expected Decisions, Action Items and Open Questions.

export const SCHEMA_VERSION = 1

/** Someone in the scripted meeting, voiced by one macOS `say` voice. */
export interface Participant {
  /** Short id used by turns and Action Item owners, e.g. "ana". */
  id: string
  /** The name others call them by in the dialogue, e.g. "Ana". */
  name: string
  /** A pt-BR `say` voice by its base name, e.g. "Luciana" or "Reed". */
  voice: string
  /** Speaking rate in words per minute, passed to `say -r`. */
  rate: number
}

export interface ScriptTurn {
  /** A participant id. */
  speaker: string
  text: string
}

/** A Decision or Open Question the meeting is known to contain. */
export interface ExpectedItem {
  text: string
  /** 1-based positions in `turns` of the turns that support it. */
  evidenceTurns: number[]
}

export interface ExpectedActionItem extends ExpectedItem {
  /** A participant id, or null when nobody took it on aloud. */
  owner: string | null
  /** The due date as said in the meeting (e.g. "sexta-feira"), or null when none was said. */
  dueDate: string | null
}

/** A scripted meeting as a person writes it: who speaks, what they say, what it settles. */
export interface MeetingScript {
  schemaVersion: typeof SCHEMA_VERSION
  /** Also the file name of its audio and ground truth, e.g. "01-sprint-planning". */
  id: string
  title: string
  /** BCP 47 tag of the main language, e.g. "pt-BR". */
  language: string
  participants: Participant[]
  turns: ScriptTurn[]
  decisions: ExpectedItem[]
  actionItems: ExpectedActionItem[]
  openQuestions: ExpectedItem[]
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

class ValidationError extends Error {}

function fail(message: string): never {
  throw new ValidationError(message)
}

/** Runs a validation, prefixing the rule it broke with what was being read. */
function validating<T>(what: string, validate: () => T): T {
  try {
    return validate()
  } catch (error) {
    if (error instanceof ValidationError) throw new Error(`Invalid ${what}: ${error.message}`)
    throw error
  }
}

function object(value: unknown, path: string): Json {
  if (!isObject(value)) fail(`${path} must be an object`)
  return value
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail(`${path} must be a non-empty string`)
  return value
}

function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(`${path} must be a list`)
  return value
}

function parseItem(value: unknown, path: string, turnCount: number): ExpectedItem {
  const item = object(value, path)
  const evidence = item.evidenceTurns
  const validEvidence =
    Array.isArray(evidence) &&
    evidence.length > 0 &&
    evidence.every((n) => Number.isInteger(n) && n >= 1 && n <= turnCount)
  if (!validEvidence) {
    fail(`${path}.evidenceTurns must list turn numbers from 1 to ${turnCount} (at least one)`)
  }
  return { text: text(item.text, `${path}.text`), evidenceTurns: evidence as number[] }
}

/** Validates a script read from JSON, naming the first rule it breaks. */
export function parseMeetingScript(json: unknown): MeetingScript {
  return validating('meeting script', () => validateScript(json))
}

function validateScript(json: unknown): MeetingScript {
  const script = object(json, 'the script')
  if (script.schemaVersion !== SCHEMA_VERSION) fail(`schemaVersion must be ${SCHEMA_VERSION}`)
  if (typeof script.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(script.id)) {
    fail('id must be lowercase letters, digits and hyphens (it names the files)')
  }

  const participantList = list(script.participants, 'participants')
  if (participantList.length < 2 || participantList.length > 4)
    fail('a meeting has 2 to 4 participants')
  const participants = participantList.map((value, i): Participant => {
    const p = object(value, `participants[${i}]`)
    if (typeof p.rate !== 'number' || !(p.rate > 0))
      fail(`participants[${i}].rate must be a positive number`)
    return {
      id: text(p.id, `participants[${i}].id`),
      name: text(p.name, `participants[${i}].name`),
      voice: text(p.voice, `participants[${i}].voice`),
      rate: p.rate
    }
  })
  const ids = new Set<string>()
  const voices = new Set<string>()
  for (const p of participants) {
    if (ids.has(p.id)) fail(`participant id "${p.id}" is repeated`)
    if (voices.has(p.voice)) fail(`voice "${p.voice}" is used by more than one participant`)
    ids.add(p.id)
    voices.add(p.voice)
  }

  const turnList = list(script.turns, 'turns')
  if (turnList.length === 0) fail('a meeting has at least one turn')
  const turns = turnList.map((value, i): ScriptTurn => {
    const t = object(value, `turns[${i}]`)
    const speaker = text(t.speaker, `turns[${i}].speaker`)
    if (!ids.has(speaker)) fail(`turns[${i}].speaker "${speaker}" is not a participant`)
    return { speaker, text: text(t.text, `turns[${i}].text`) }
  })
  for (const p of participants) {
    if (!turns.some((t) => t.speaker === p.id)) fail(`participant "${p.id}" never speaks`)
  }

  const items = (key: 'decisions' | 'openQuestions'): ExpectedItem[] =>
    list(script[key], key).map((value, i) => parseItem(value, `${key}[${i}]`, turns.length))
  const actionItems = list(script.actionItems, 'actionItems').map(
    (value, i): ExpectedActionItem => {
      const path = `actionItems[${i}]`
      const item = parseItem(value, path, turns.length)
      const { owner, dueDate } = value as Json
      if (owner !== null && (typeof owner !== 'string' || !ids.has(owner))) {
        fail(
          `${path}.owner "${String(owner)}" is not a participant (use null when nobody took it on)`
        )
      }
      if (dueDate !== null && typeof dueDate !== 'string')
        fail(`${path}.dueDate must be a string or null`)
      return { ...item, owner, dueDate }
    }
  )

  return {
    schemaVersion: SCHEMA_VERSION,
    id: script.id,
    title: text(script.title, 'title'),
    language: text(script.language, 'language'),
    participants,
    turns,
    decisions: items('decisions'),
    actionItems,
    openQuestions: items('openQuestions')
  }
}

/** A turn of the generated meeting: who spoke, what, and exactly when in the audio. */
export interface GroundTruthTurn extends ScriptTurn {
  startMs: number
  endMs: number
}

/**
 * What a synthetic meeting is known to contain, generated from its script together with
 * its audio: the script plus each turn's time range in the audio file.
 */
export interface MeetingGroundTruth extends Omit<MeetingScript, 'turns'> {
  /** File name of the audio, in the same folder. */
  audio: string
  durationMs: number
  generatedWith: {
    /** e.g. "macOS say". */
    generator: string
    /** e.g. "macOS 26.6.2 (25G83)": voices can change between releases. */
    os: string
    /** The full `say` voice name used for each participant id. */
    voices: Record<string, string>
  }
  turns: GroundTruthTurn[]
}

export interface GeneratedAudio {
  audio: string
  durationMs: number
  generator: string
  os: string
  voices: Record<string, string>
}

export function buildGroundTruth(
  script: MeetingScript,
  timings: { startMs: number; endMs: number }[],
  generated: GeneratedAudio
): MeetingGroundTruth {
  if (timings.length !== script.turns.length) {
    throw new Error(`The script has ${script.turns.length} turns but ${timings.length} timings`)
  }
  const { turns, participants, decisions, actionItems, openQuestions, ...header } = script
  return {
    ...header,
    audio: generated.audio,
    durationMs: generated.durationMs,
    generatedWith: { generator: generated.generator, os: generated.os, voices: generated.voices },
    participants,
    turns: turns.map((turn, i) => ({ ...turn, ...timings[i] })),
    decisions,
    actionItems,
    openQuestions
  }
}

/** What was said, turn after turn: the reference for WER. */
export function referenceTranscript(truth: MeetingGroundTruth): string {
  return truth.turns.map((turn) => turn.text).join(' ')
}

const isMs = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

/** Validates a generated ground-truth file read from JSON, naming the first rule it breaks. */
export function parseGroundTruth(json: unknown): MeetingGroundTruth {
  return validating('ground truth', () => {
    const truth = object(json, 'the ground truth')
    const script = validateScript(truth)
    const audio = text(truth.audio, 'audio')
    const durationMs = truth.durationMs
    if (!isMs(durationMs)) fail('durationMs must be a whole number of milliseconds')
    const generatedWith = object(truth.generatedWith, 'generatedWith')
    const voices = object(generatedWith.voices, 'generatedWith.voices')

    const turns = list(truth.turns, 'turns').map((value, i): GroundTruthTurn => {
      const { startMs, endMs } = object(value, `turns[${i}]`)
      if (!isMs(startMs) || !isMs(endMs) || startMs >= endMs) {
        fail(`turns[${i}] must have 0 ≤ startMs < endMs in whole milliseconds`)
      }
      return { ...script.turns[i], startMs, endMs }
    })
    turns.forEach((turn, i) => {
      if (i > 0 && turn.startMs < turns[i - 1].endMs)
        fail(`turns[${i}] starts before turns[${i - 1}] ends`)
      if (turn.endMs > durationMs) fail(`turns[${i}] ends after the audio (${durationMs} ms)`)
    })

    return buildGroundTruth(script, turns, {
      audio,
      durationMs,
      generator: text(generatedWith.generator, 'generatedWith.generator'),
      os: text(generatedWith.os, 'generatedWith.os'),
      voices: Object.fromEntries(
        Object.entries(voices).map(([id, voice]) => [id, text(voice, `generatedWith.voices.${id}`)])
      )
    })
  })
}
