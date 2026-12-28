// Which Action Items are "the same item" across Summaries of one Meeting, so checking one off
// survives regenerating the Summary. A regenerated Summary is a new answer from the model: items
// have no stable ID, their order and evidence can change, and the owner or due date may be
// filled in or corrected. What stays when the task is the same is its wording, so the done state
// is keyed by the item's text, normalized so that only meaningful changes count: case, accents,
// punctuation and spacing are ignored ("Avisar o suporte" = "avisar o Suporte!"), any other
// change of words makes it a new, open item. Two items of one Summary with the same key are the
// same task and share one done state.

/** The key an Action Item's done state is stored under, from its text. */
export function actionItemKey(text: string): string {
  const key = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  // Text with no letter or digit (unlikely from the model) keys as written, so it still matches.
  return key || text.trim()
}
