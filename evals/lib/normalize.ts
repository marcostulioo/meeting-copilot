import { spellNumber } from './numbers-pt'

export interface NormalizeOptions {
  /** Also fold "é" to "e", "ç" to "c"… Off by default: in Portuguese accents tell words apart. */
  removeDiacritics?: boolean
}

/** A number as written in pt-BR: "19", "1.500" (thousands), "3,5" (decimal). */
const NUMERAL = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?`
const SCALE_WORDS = String.raw`mil|milhão|milhões|bilhão|bilhões`

/**
 * Words with more than one accepted spelling or a feminine form, folded to one form on both
 * sides. Digits carry no gender ("2 pessoas" is read "duas pessoas"), so the cardinal's gender
 * is not compared; the cost is that "um"/"uma" as articles are not told apart either.
 */
const SAME_WORD: Record<string, string> = {
  quatorze: 'catorze',
  uma: 'um',
  duas: 'dois',
  duzentas: 'duzentos',
  trezentas: 'trezentos',
  quatrocentas: 'quatrocentos',
  quinhentas: 'quinhentos',
  seiscentas: 'seiscentos',
  setecentas: 'setecentos',
  oitocentas: 'oitocentos',
  novecentas: 'novecentos'
}

const spellDigits = (digits: string): string =>
  [...digits].map((d) => spellNumber(Number(d))).join(' ')

/** Spells a numeral the way it is read: "1.500" → "mil e quinhentos", "0,05" → "zero vírgula zero cinco". */
/** Runs longer than twelve digits (phone numbers, IDs) are read digit by digit. */
const spellRun = (digits: string): string =>
  digits.length > 12 ? spellDigits(digits) : spellNumber(Number(digits))

function spellNumeral(numeral: string): string {
  const [whole, decimals] = numeral.replace(/\./g, '').split(',')
  const spelled = spellRun(whole)
  if (decimals === undefined) return spelled
  const leadingZeros = decimals.match(/^0*/)![0]
  const rest = decimals.slice(leadingZeros.length)
  return [spelled, 'vírgula', spellDigits(leadingZeros), rest && spellRun(rest)]
    .filter(Boolean)
    .join(' ')
}

/**
 * Turns a transcript into the words WER compares, so differences that are formatting and
 * not recognition errors do not count: case, punctuation, hyphens, Unicode composition,
 * numbers in digits vs words (including "%" and "R$"), and the gender of cardinals.
 * Diacritics are kept unless `removeDiacritics` is set.
 */
export function normalizeForWer(text: string, options: NormalizeOptions = {}): string[] {
  let normalized = text
    .normalize('NFC')
    .toLocaleLowerCase('pt-BR')
    .replace(
      new RegExp(String.raw`r\$\s*(${NUMERAL})(?:\s+(${SCALE_WORDS})\b)?`, 'gu'),
      (_, numeral: string, scale?: string) => {
        const currency = numeral === '1' && !scale ? 'real' : 'reais'
        // "cinquenta mil reais", but "um milhão de reais".
        const of = scale && scale !== 'mil' ? 'de ' : ''
        return ` ${spellNumeral(numeral)} ${scale ?? ''} ${of}${currency} `
      }
    )
    .replace(
      new RegExp(String.raw`(${NUMERAL})\s*%`, 'g'),
      (_, numeral: string) => ` ${spellNumeral(numeral)} por cento `
    )
    .replace(new RegExp(NUMERAL, 'g'), (numeral) => ` ${spellNumeral(numeral)} `)
  if (options.removeDiacritics) normalized = normalized.normalize('NFD').replace(/\p{M}/gu, '')
  return normalized
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => SAME_WORD[word] ?? word)
}

/** How transcripts are normalized before scoring, for the results' header. */
export const NORMALIZATION_SUMMARY =
  'Unicode NFC, lowercase, punctuation and hyphens removed, numbers spelled out in pt-BR ' +
  '("19" → "dezenove", "10%" → "dez por cento", "R$ 50 mil" → "cinquenta mil reais"), ' +
  'feminine cardinals folded to masculine ("duas" → "dois"); diacritics kept in WER and ' +
  'folded only in "WER without diacritics"'
