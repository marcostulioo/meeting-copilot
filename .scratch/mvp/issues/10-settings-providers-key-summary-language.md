# 10: Settings: providers, API key and summary language

**What to build:** a Settings window where the User enters the OpenRouter API key (stored in the macOS Keychain via Electron `safeStorage`), picks the summary provider (OpenRouter or Ollama offline mode) and model, and chooses the summary language (Meeting's main language by default, or a fixed one). Each Summary shows which provider and model produced it.

**Blocked by:** 03 (Summary with evidence for a Meeting).

**Status:** done

- [x] Settings window, created on open and destroyed on close
- [x] API key stored encrypted via `safeStorage`, never in plain files; environment variable still works in dev
- [x] Provider switch: OpenRouter (default) or Ollama base URL + model; privacy parameters still enforced for OpenRouter
- [x] Summary language setting applied to the Summary request
- [x] Meeting detail shows provider and model of its Summary
- [x] Engine tests cover provider selection and summary language via the fake HTTP server

## Answer

Done on `feat/10-settings-providers`. Settings window (renderer `#settings`, created on open, destroyed on close) opened from the history window: provider OpenRouter/Ollama (localhost only) + model, OpenRouter key save/remove, summary language (main language or fixed), auto-export (09's control moved here). Engine: `getSettings()` (key state `saved|environment|missing`, never the key), `updateSettings(changes)` (validated on write and read; one bad value refuses the change), `saveOpenRouterApiKey(key)`, `removeOpenRouterApiKey()`; settings stored as JSON per key in 09's `settings` table; provider config rebuilt per Summary. Key: `SecretEncryptor` interface over async `safeStorage`; ciphertext only, in a `secrets` table; saving refused if encryption is unavailable; `OPENROUTER_API_KEY` env stays as dev/test fallback; base-URL/model env vars removed. Fixed: `127.example.com` passed as localhost. Open: `shouldReEncrypt` ignored; every window gets the full preload API (key is write-only); real-Keychain save not exercised in the running app.
