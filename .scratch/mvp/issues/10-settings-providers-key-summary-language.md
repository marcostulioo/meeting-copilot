# 10: Settings: providers, API key and summary language

**What to build:** a Settings window where the User enters the OpenRouter API key (stored in the macOS Keychain via Electron `safeStorage`), picks the summary provider (OpenRouter or Ollama offline mode) and model, and chooses the summary language (Meeting's main language by default, or a fixed one). Each Summary shows which provider and model produced it.

**Blocked by:** 03 (Summary with evidence for a Meeting).

**Status:** ready-for-agent

- [ ] Settings window, created on open and destroyed on close
- [ ] API key stored encrypted via `safeStorage`, never in plain files; environment variable still works in dev
- [ ] Provider switch: OpenRouter (default) or Ollama base URL + model; privacy parameters still enforced for OpenRouter
- [ ] Summary language setting applied to the Summary request
- [ ] Meeting detail shows provider and model of its Summary
- [ ] Engine tests cover provider selection and summary language via the fake HTTP server
