import type { SummaryTemplate, SummaryTemplateId } from './types'

/** The longest custom instructions: a paragraph or two, not a document. */
export const MAX_CUSTOM_INSTRUCTIONS_LENGTH = 2_000

/** A Summary template with what it adds to the Summary prompt's instructions. */
interface TemplateData extends SummaryTemplate {
  /** Added to the prompt for this template; empty adds nothing (the prompt stays as it was). */
  instructions: string
}

/**
 * The Summary templates, as data: a name, one line for the picker and the instructions the
 * prompt gets. They only say what to look for in this kind of Meeting; the fields, the evidence
 * rules and the privacy routing are the same for all of them. "custom" takes its instructions
 * from Settings (`customSummaryInstructions`), so it has none here.
 */
const TEMPLATES: readonly TemplateData[] = [
  {
    id: 'default',
    name: 'Default',
    description: 'Decisions, Action Items and Open Questions of any Meeting.',
    instructions: ''
  },
  {
    id: 'one-on-one',
    name: '1:1',
    description: 'Two people: commitments, feedback and follow-ups.',
    instructions:
      'This is a 1:1 meeting between two people (often a manager and a report). Look especially for commitments either person made to the other, feedback given or asked for, agreements about goals, growth or priorities, and concerns raised and not resolved. Name the owner of every action item.'
  },
  {
    id: 'stand-up',
    name: 'Stand-up',
    description: 'What each person will do next, and what blocks them.',
    instructions:
      'This is a stand-up: each person says what they did, what they will do next and what blocks them. Action items: what each person said they will do next, with that person as owner. Open questions: blockers and questions nobody resolved. Decisions: only what the group settled, never a status update. Keep every item short and leave out routine status that is neither a plan nor a blocker.'
  },
  {
    id: 'client-call',
    name: 'Client call',
    description: 'What the client needs, what was promised, next steps.',
    instructions:
      "This is a call with a client or customer. Look especially for what the client asked for or needs, commitments made to the client and by the client, agreed next steps with owners and dates, the scope, prices or deadlines agreed on, and the client's concerns or questions left unanswered."
  },
  {
    id: 'interview',
    name: 'Interview',
    description: 'Follow-ups and open questions, with no judgement of anyone.',
    instructions:
      'This is an interview (for example, for a job). Decisions: only conclusions said out loud (such as moving to a next round), never your own assessment of anyone. Action items: follow-ups either side promised (sending material, scheduling, answering later). Open questions: questions about the role, the candidate or the process left unanswered. Report what was said; never rate or judge a person.'
  },
  {
    id: 'custom',
    name: 'Custom',
    description: 'Your own instructions, written in Settings › Summary.',
    instructions: ''
  }
]

/** Every Summary template, in the order the app lists them. */
export const SUMMARY_TEMPLATES: readonly SummaryTemplate[] = TEMPLATES.map(
  ({ id, name, description }) => ({ id, name, description })
)

const byId = (id: SummaryTemplateId): TemplateData => TEMPLATES.find((t) => t.id === id)!

/** Accepts only a known template id, else throws a reason the User can read. */
export function parseSummaryTemplateId(value: unknown): SummaryTemplateId {
  const template = TEMPLATES.find((t) => t.id === value)
  if (!template) {
    throw new Error(
      `"${String(value)}" is not a Summary template (${TEMPLATES.map((t) => t.id).join(', ')})`
    )
  }
  return template.id
}

/** A stored template id, or null when it is missing or no longer known. */
export function storedSummaryTemplateId(value: unknown): SummaryTemplateId | null {
  try {
    return parseSummaryTemplateId(value)
  } catch {
    return null
  }
}

/** Checks the custom instructions Setting: text, trimmed, at most 2,000 characters ("" for none). */
export function parseCustomInstructions(value: unknown): string {
  if (typeof value !== 'string') throw new Error('The custom instructions must be text')
  const text = value.trim()
  if (text.length > MAX_CUSTOM_INSTRUCTIONS_LENGTH) {
    throw new Error(
      `The custom instructions can be at most ${MAX_CUSTOM_INSTRUCTIONS_LENGTH.toLocaleString('en-US')} characters long`
    )
  }
  return text
}

/** What a template adds to the Summary prompt (see `summaryRequestBody`). */
export interface TemplatePrompt {
  /** The template's name, e.g. "Stand-up". */
  name: string
  instructions: string
  /** True for the User's own instructions, which the prompt sets apart and frames as a request. */
  fromUser: boolean
}

/**
 * What `id` adds to a Summary prompt, with `customInstructions` for "custom"; undefined when it
 * adds nothing (the default template, or "custom" with no instructions), so that prompt stays
 * exactly the one the summary eval measured.
 */
export function templatePrompt(
  id: SummaryTemplateId,
  customInstructions: string
): TemplatePrompt | undefined {
  const template = byId(id)
  const custom = id === 'custom'
  const instructions = custom ? customInstructions.trim() : template.instructions
  if (instructions === '') return undefined
  return { name: template.name, instructions, fromUser: custom }
}
