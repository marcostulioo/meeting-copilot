import type { Summary } from './types'

/**
 * The one line the Meeting list shows to recall a Meeting by: its first Decision, else the first
 * item of its Summary in reading order (Action Items, then Open Questions), up to its first line
 * break. Null without a Summary or with an empty one.
 */
export function summaryPreview(
  summary: Pick<Summary, 'decisions' | 'actionItems' | 'openQuestions'> | null
): string | null {
  const first = summary?.decisions[0] ?? summary?.actionItems[0] ?? summary?.openQuestions[0]
  return first ? first.text.trim().split('\n')[0].trim() : null
}
