/** The Speaker of a live Meeting's microphone Channel: the User, who is never renamed. */
export const USER_SPEAKER = 'Me'

/** The longest "Your name" Setting: a person's name, not a sentence. */
export const MAX_USER_NAME_LENGTH = 60

/**
 * Checks and trims the "Your name" Setting (Settings.userName): text on one line, at most
 * MAX_USER_NAME_LENGTH characters; blank ("") shows the User as "Me". It goes into the Summary
 * prompt as a Speaker, so a line break, which could pass for a transcript line, is refused.
 */
export function parseUserName(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Your name must be text')
  const name = value.trim()
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error('Your name must fit on one line')
  if (name.length > MAX_USER_NAME_LENGTH) {
    throw new Error(`Your name can be at most ${MAX_USER_NAME_LENGTH} characters long`)
  }
  return name
}

/**
 * How the Speaker "Me" is shown, from the stored "Your name" Setting: the name, or "Me" when it
 * is blank, missing or no longer passes its check.
 */
export function userSpeakerName(stored: unknown): string {
  try {
    return parseUserName(stored) || USER_SPEAKER
  } catch {
    return USER_SPEAKER
  }
}
