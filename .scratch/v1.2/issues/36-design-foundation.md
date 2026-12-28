# 36: Window chrome and design foundation

**What to build:** Every window (History, Settings, first-run setup, floating Provisional Transcript) looks like a macOS 26 app with the same features as today: hidden title bar with traffic lights inset into a unified toolbar row, `vibrancy: 'sidebar'` on sidebars and an opaque content pane, `vibrancy: 'hud'` with `visualEffectState: 'active'` on the floating window, SF Pro through `system-ui` with the plan's type scale (Large Title 26/32, Title 3 15/20 sentence case, Body 13/18, Callout 12/15, Caption 10/13, `tabular-nums` on times), the purple accent tokens and the Speaker palette tokens from the plan as CSS variables in light and dark, 4-pt spacing, concentric radii, and no ALL-CAPS headers. Under `prefers-reduced-transparency` or increased contrast everything turns opaque.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Design tokens (colour, type, space, radius, material) live in one place and every window uses them; no stray hex colours left in component styles
- [ ] Purple accent tokens exactly as in the plan; contrast measured (accent text >= 4.5:1, accent UI >= 3:1) in light and dark, values adjusted and recorded in the plan if needed
- [ ] Window options per window type (titleBarStyle, trafficLightPosition, vibrancy, visualEffectState, transparent background where vibrancy shows) set in one tested helper or the existing window module
- [ ] Section headers in sentence case; buttons and controls at native sizes; keyboard focus ring in the accent
- [ ] Reduced transparency, increased contrast and reduced motion honoured
- [ ] Renderer tests still pass; screenshots of each window in light and dark taken from the running app and their paths reported (not committed until ticket 51)
- [ ] Idle memory unchanged (`npm run benchmark:memory` idle phase, or a measured phys_footprint of the idle app)
