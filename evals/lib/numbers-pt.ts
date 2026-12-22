// Cardinal numbers spelled out in Brazilian Portuguese, for WER normalization.

const UNITS = [
  'zero',
  'um',
  'dois',
  'três',
  'quatro',
  'cinco',
  'seis',
  'sete',
  'oito',
  'nove',
  'dez',
  'onze',
  'doze',
  'treze',
  'catorze',
  'quinze',
  'dezesseis',
  'dezessete',
  'dezoito',
  'dezenove'
]
const TENS = [
  '',
  '',
  'vinte',
  'trinta',
  'quarenta',
  'cinquenta',
  'sessenta',
  'setenta',
  'oitenta',
  'noventa'
]
const HUNDREDS = [
  '',
  'cento',
  'duzentos',
  'trezentos',
  'quatrocentos',
  'quinhentos',
  'seiscentos',
  'setecentos',
  'oitocentos',
  'novecentos'
]
/** Scale words for each group of three digits, singular and plural. */
const SCALES: [string, string][] = [
  ['', ''],
  ['mil', 'mil'],
  ['milhão', 'milhões'],
  ['bilhão', 'bilhões']
]

/** 1 to 999. */
function spellGroup(n: number): string {
  if (n === 100) return 'cem'
  const parts: string[] = []
  const hundreds = Math.floor(n / 100)
  const rest = n % 100
  if (hundreds) parts.push(HUNDREDS[hundreds])
  if (rest >= 20) {
    parts.push(rest % 10 ? `${TENS[Math.floor(rest / 10)]} e ${UNITS[rest % 10]}` : TENS[rest / 10])
  } else if (rest) {
    parts.push(UNITS[rest])
  }
  return parts.join(' e ')
}

/**
 * Spells a whole number from 0 up to 999 bilhões, e.g. 2026 → "dois mil e vinte e seis".
 * Groups are joined with "e" only before the last non-zero group, when that group is under a
 * hundred or a round hundred (1250 → "mil duzentos e cinquenta", 1100 → "mil e cem").
 */
export function spellNumber(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n >= 1e12) throw new Error(`Cannot spell ${n}`)
  if (n === 0) return UNITS[0]
  const groups: number[] = []
  for (let rest = n; rest > 0; rest = Math.floor(rest / 1000)) groups.push(rest % 1000)

  const lastNonZero = groups.findIndex((g) => g > 0)
  const words: string[] = []
  for (let scale = groups.length - 1; scale >= 0; scale--) {
    const group = groups[scale]
    if (!group) continue
    // "mil", not "um mil"; but "um milhão".
    const spelled = scale === 1 && group === 1 ? '' : spellGroup(group)
    const scaleWord = SCALES[scale][group === 1 ? 0 : 1]
    const piece = [spelled, scaleWord].filter(Boolean).join(' ')
    const joinWithE =
      words.length > 0 && scale === lastNonZero && (group < 100 || group % 100 === 0)
    words.push(joinWithE ? `e ${piece}` : piece)
  }
  return words.join(' ')
}
