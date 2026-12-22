import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(() => cleanup())

// jsdom does not lay out pages, so it has no scrollIntoView; tests spy on this stand-in.
Element.prototype.scrollIntoView ??= function scrollIntoView() {}
