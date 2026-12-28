import type { GeneratedActionItem, SummaryItem } from './types'

/** What the model returns for a Meeting, once validated: the Summary plus a title and the main language. */
export interface GeneratedSummary {
  title: string
  mainLanguage: string
  decisions: SummaryItem[]
  actionItems: GeneratedActionItem[]
  openQuestions: SummaryItem[]
}

const evidence = {
  type: 'array',
  description:
    'IDs of the transcript Segments that support this item (the numbers after #). At least one.',
  items: { type: 'integer' }
} as const

const item = {
  type: 'object',
  properties: { text: { type: 'string' }, evidenceSegmentIds: evidence },
  required: ['text', 'evidenceSegmentIds'],
  additionalProperties: false
} as const

/**
 * JSON Schema sent as `response_format`. It sticks to the subset strict structured outputs
 * accept everywhere (every property required, nullables as type unions, no minItems), so
 * rules the schema cannot express (at least one evidence Segment, known Segment IDs) are
 * checked by `parseSummary`.
 */
export const summaryJsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'A short title for the Meeting, in its main language.' },
    mainLanguage: {
      type: 'string',
      description:
        'The main language of the Meeting, as a lowercase English name, e.g. "portuguese".'
    },
    decisions: { type: 'array', items: item },
    actionItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          owner: { type: ['string', 'null'], description: 'Who took it on, only if it was said.' },
          dueDate: {
            type: ['string', 'null'],
            description: 'When it is due, only if it was said.'
          },
          evidenceSegmentIds: evidence
        },
        required: ['text', 'owner', 'dueDate', 'evidenceSegmentIds'],
        additionalProperties: false
      }
    },
    openQuestions: { type: 'array', items: item }
  },
  required: ['title', 'mainLanguage', 'decisions', 'actionItems', 'openQuestions'],
  additionalProperties: false
} as const

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The JSON of a model's message (a Summary or an Answer); throws saying so when it is not JSON. */
export function parseModelJson(content: string): unknown {
  try {
    return JSON.parse(content)
  } catch {
    throw new Error(`The provider returned invalid JSON: ${content.slice(0, 200)}`)
  }
}

/**
 * Parses and validates the model's message content. Throws an Error saying what is wrong when it is
 * not JSON, does not match the schema, or cites Segments that are not in `segmentIds`.
 */
export function parseSummary(content: string, segmentIds: ReadonlySet<number>): GeneratedSummary {
  const json = parseModelJson(content)
  const shapeError = (path: string, expected: string): Error =>
    new Error(`The Summary does not match the expected shape: ${path} must be ${expected}`)

  if (!isObject(json)) throw shapeError('the answer', 'an object')
  const text = (value: unknown, path: string): string => {
    if (typeof value !== 'string' || value.trim() === '')
      throw shapeError(path, 'a non-empty string')
    return value.trim()
  }
  const optionalText = (value: unknown, path: string): string | null => {
    if (value === null || value === undefined) return null
    if (typeof value !== 'string') throw shapeError(path, 'a string or null')
    return value.trim() || null
  }
  const unknownIds = new Set<number>()
  const evidenceIds = (value: unknown, path: string): number[] => {
    if (!Array.isArray(value) || value.length === 0 || !value.every(Number.isInteger)) {
      throw shapeError(path, 'a non-empty list of Segment IDs')
    }
    const ids = [...new Set(value as number[])]
    for (const id of ids) if (!segmentIds.has(id)) unknownIds.add(id)
    return ids
  }
  const list = <T>(
    key: string,
    parse: (entry: Record<string, unknown>, path: string) => T
  ): T[] => {
    const value = json[key]
    if (!Array.isArray(value)) throw shapeError(key, 'a list')
    return value.map((entry, index) => {
      const path = `${key}[${index}]`
      if (!isObject(entry)) throw shapeError(path, 'an object')
      return parse(entry, path)
    })
  }
  const summaryItem = (entry: Record<string, unknown>, path: string): SummaryItem => ({
    text: text(entry.text, `${path}.text`),
    evidenceSegmentIds: evidenceIds(entry.evidenceSegmentIds, `${path}.evidenceSegmentIds`)
  })

  const summary: GeneratedSummary = {
    title: text(json.title, 'title'),
    mainLanguage: text(json.mainLanguage, 'mainLanguage').toLowerCase(),
    decisions: list('decisions', summaryItem),
    actionItems: list('actionItems', (entry, path) => ({
      ...summaryItem(entry, path),
      owner: optionalText(entry.owner, `${path}.owner`),
      dueDate: optionalText(entry.dueDate, `${path}.dueDate`)
    })),
    openQuestions: list('openQuestions', summaryItem)
  }
  if (unknownIds.size > 0) {
    throw new Error(
      `The Summary cites Segments that are not in this Meeting: ${[...unknownIds].join(', ')}`
    )
  }
  return summary
}
