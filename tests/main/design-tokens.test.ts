import { describe, expect, it } from 'vitest'
import { contrast, designTokens, parseColour, rendererCss, type Mode } from './tokens'

const tokens = designTokens()
const modes: Mode[] = ['light', 'dark']

const token = (mode: Mode, name: string): string => {
  const value = tokens[mode].get(name)
  if (value === undefined) throw new Error(`${name} is not defined in ${mode}`)
  return value
}

/** The opaque surfaces text and controls sit on: the content pane, window chrome and sidebar. */
const surfaces = ['--content-background', '--window-background', '--sidebar-opaque']

describe('design tokens', () => {
  it('uses the purple accent of the plan in light and dark', () => {
    expect(
      Object.fromEntries(
        ['--accent', '--accent-hover', '--accent-tint', '--on-accent'].map((name) => [
          name,
          [token('light', name), token('dark', name)]
        ])
      )
    ).toEqual({
      '--accent': ['#820ad1', '#b57bff'],
      '--accent-hover': ['#6f08b3', '#c597ff'],
      '--accent-tint': ['#820ad11f', '#b57bff2e'],
      '--on-accent': ['#ffffff', '#1a0029']
    })
  })

  it.each(modes)('keeps accent text at 4.5:1 on every surface in %s', (mode) => {
    for (const surface of surfaces) {
      for (const accent of ['--accent', '--accent-hover']) {
        expect(contrast(token(mode, accent), token(mode, surface)), `${accent} on ${surface}`)
          // Accent UI (focus ring, selected tick) needs 3:1; text needs 4.5:1, so this covers both.
          .toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it.each(modes)('keeps text on an accent fill at 4.5:1 in %s', (mode) => {
    for (const fill of ['--accent', '--accent-hover']) {
      expect(contrast(token(mode, '--on-accent'), token(mode, fill))).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each(modes)(
    'keeps every Speaker colour at 3:1 on the sidebar and the content pane in %s',
    (mode) => {
      const speakers = ['--speaker-me', ...[1, 2, 3, 4, 5].map((n) => `--speaker-${n}`)]
      for (const speaker of speakers) {
        for (const surface of ['--content-background', '--sidebar-opaque']) {
          expect(
            contrast(token(mode, speaker), token(mode, surface)),
            `${speaker} on ${surface}`
          ).toBeGreaterThanOrEqual(3)
        }
      }
    }
  )

  it.each(modes)('keeps labels and status text readable on every surface in %s', (mode) => {
    const texts = [
      '--label',
      '--secondary-label',
      '--danger-text',
      '--success-text',
      '--warning-text'
    ]
    for (const text of texts) {
      for (const surface of surfaces) {
        expect(
          contrast(token(mode, text), token(mode, surface)),
          `${text} on ${surface}`
        ).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('redefines every colour token for dark mode', () => {
    const css = rendererCss('tokens.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const start = css.indexOf('@media (prefers-color-scheme: dark)')
    const darkBlock = css.slice(start, css.indexOf('@media', start + 1))
    const colourTokens = [...tokens.light].filter(([, value]) => {
      try {
        parseColour(value)
        return true
      } catch {
        return false
      }
    })
    for (const [name] of colourTokens) expect(darkBlock, name).toContain(`${name}:`)
  })

  it.each(['styles.css', 'speakers.css', 'history.css', 'settings.css'])(
    'leaves no literal colour in the component styles (%s): they all come from tokens',
    (file) => {
      const styles = rendererCss(file).replace(/\/\*[\s\S]*?\*\//g, '')
      expect(styles.match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([])
      expect(styles.match(/\b(?:rgba?|hsla?)\(/gi) ?? []).toEqual([])
      expect(styles.match(/:\s*(?:white|black)\b/gi) ?? []).toEqual([])
    }
  )
})
