/**
 * Finds the full name `say -v` needs for a voice, given `say -v '?'` output. Voices installed
 * in several languages carry a localized suffix, e.g. "Eddy (Português (Brasil))" on a Mac set
 * to Portuguese and "Eddy (Portuguese (Brazil))" on one set to English, so scripts name voices
 * by their base name and locale instead.
 */
export function resolveVoice(sayListing: string, baseName: string, locale: string): string {
  for (const line of sayListing.split('\n')) {
    const match = /^(.*?)\s+([a-z]{2,3}_[A-Z0-9]{2,3})\s+#/.exec(line)
    if (!match || match[2] !== locale) continue
    const name = match[1].trim()
    if (name === baseName || name.startsWith(`${baseName} (`)) return name
  }
  throw new Error(
    `The voice "${baseName}" (${locale}) is not installed. Add it in System Settings > ` +
      'Accessibility > Spoken Content > System Voice > Manage Voices.'
  )
}
