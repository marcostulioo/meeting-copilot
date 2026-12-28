import { describe, expect, it } from 'vitest'
import { contrast, designTokens, flatten, parseColour, rendererCss, type Mode } from './tokens'

const tokens = designTokens()
const modes: Mode[] = ['light', 'dark']

const token = (mode: Mode, name: string): string => {
  const value = tokens[mode].get(name)
  if (value === undefined) throw new Error(`${name} is not defined in ${mode}`)
  return value
}

/**
 * The opaque surfaces text and controls sit on: the content pane, window chrome, sidebar and
 * popovers.
 */
const surfaces = [
  '--content-background',
  '--window-background',
  '--sidebar-opaque',
  '--popover-background'
]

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
    'keeps every Speaker colour at 3:1 on the sidebar, the content pane and popovers in %s',
    (mode) => {
      const speakers = ['--speaker-me', ...[1, 2, 3, 4, 5].map((n) => `--speaker-${n}`)]
      for (const speaker of speakers) {
        for (const surface of [
          '--content-background',
          '--sidebar-opaque',
          '--popover-background'
        ]) {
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

  /*
   * The HUD material itself is out of the page's reach and depends on what is behind the window,
   * so its tint is checked over a dark and a light stand-in for it: the floating window's labels
   * must read in light mode even if the material shows dark (the risk ticket 36 left), and in dark
   * mode over the dark material.
   */
  it.each([
    ['light', '#1e1e1e'],
    ['light', '#f6f6f6'],
    ['dark', '#1e1e1e']
  ] as const)(
    'keeps the floating window labels readable in %s over a material like %s',
    (mode, material) => {
      const hud = flatten(token(mode, '--hud-background'), material)
      for (const text of ['--label', '--secondary-label']) {
        expect(contrast(token(mode, text), hud), `${text} on the HUD`).toBeGreaterThanOrEqual(4.5)
      }
    }
  )

  it.each(modes)('keeps Speaker colours at 3:1 on the floating window in %s', (mode) => {
    const hud = flatten(token(mode, '--hud-background'), mode === 'light' ? '#f6f6f6' : '#1e1e1e')
    for (const speaker of ['--speaker-me', ...[1, 2, 3, 4, 5].map((n) => `--speaker-${n}`)]) {
      expect(contrast(token(mode, speaker), hud), speaker).toBeGreaterThanOrEqual(3)
    }
  })

  /*
   * Links (the first-run window's Homebrew link) take the accent, not the browser's blue, in
   * every window: the rule lives in styles.css, which every window loads.
   */
  it('colours links with the accent tokens in every window', () => {
    const css = rendererCss('styles.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const declarations = (selector: string): string =>
      [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
        .filter(([, selectors]) => selectors.split(',').some((s) => s.trim() === selector))
        .map(([, , body]) => body)
        .join(';')
    expect(declarations('a')).toMatch(/(?:^|[;\s])color:\s*var\(--accent\)/)
    expect(declarations('a:visited')).toMatch(/(?:^|[;\s])color:\s*var\(--accent\)/)
    expect(declarations('a:hover')).toMatch(/(?:^|[;\s])color:\s*var\(--accent-hover\)/)
    expect(declarations(':focus-visible')).toMatch(/outline:[^;]*var\(--accent\)/)
  })

  it.each([
    'styles.css',
    'speakers.css',
    'history.css',
    'detail.css',
    'action-items.css',
    'ribbon.css',
    'deep-links.css',
    'summary-templates.css',
    'participants.css',
    'settings.css',
    'floating.css',
    'trash.css',
    'command-bar.css'
  ])('leaves no literal colour in the component styles (%s): they all come from tokens', (file) => {
    const styles = rendererCss(file).replace(/\/\*[\s\S]*?\*\//g, '')
    expect(styles.match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([])
    expect(styles.match(/\b(?:rgba?|hsla?)\(/gi) ?? []).toEqual([])
    expect(styles.match(/:\s*(?:white|black)\b/gi) ?? []).toEqual([])
  })
})
