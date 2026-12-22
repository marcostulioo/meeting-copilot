import { describe, expect, it } from 'vitest'
import { resolveVoice } from '../../evals/lib/voices'

// `say -v '?'` on a Mac whose system language is Portuguese: voice names are localized.
const listing = [
  'Eddy (Inglês (EUA)) en_US    # Hello! My name is Eddy.',
  'Eddy (Português (Brasil)) pt_BR    # Olá, meu nome é Eddy.',
  'Joana               pt_PT    # Olá! Chamo‑me Joana.',
  'Luciana             pt_BR    # Olá, meu nome é Luciana.',
  'Bad News            en_US    # Hello! My name is Bad News.'
].join('\n')

describe('resolveVoice', () => {
  it('finds a voice installed under its plain name', () => {
    expect(resolveVoice(listing, 'Luciana', 'pt_BR')).toBe('Luciana')
  })

  it('finds the localized name of a voice installed in several languages', () => {
    expect(resolveVoice(listing, 'Eddy', 'pt_BR')).toBe('Eddy (Português (Brasil))')
  })

  it('works with names in another system language', () => {
    expect(
      resolveVoice('Eddy (Portuguese (Brazil)) pt_BR    # Olá, meu nome é Eddy.', 'Eddy', 'pt_BR')
    ).toBe('Eddy (Portuguese (Brazil))')
  })

  it('refuses a voice that is missing in that language, saying how to install it', () => {
    expect(() => resolveVoice(listing, 'Joana', 'pt_BR')).toThrow(
      /"Joana" \(pt_BR\) is not installed.*Spoken Content/
    )
  })
})
