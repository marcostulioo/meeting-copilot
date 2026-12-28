import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup()
  // The detail remembers its tab in the window's sessionStorage; each test starts afresh.
  sessionStorage.clear()
})

// jsdom does not lay out pages, so it has no scrollIntoView; tests spy on this stand-in.
Element.prototype.scrollIntoView ??= function scrollIntoView() {}
