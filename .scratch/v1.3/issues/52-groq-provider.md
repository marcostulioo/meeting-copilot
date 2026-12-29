# 52: Groq as a direct Summary provider

**What to build:** The User can pick Groq as the Summary provider in Settings, next to OpenRouter and Ollama, with their own Groq API key. Summaries, Ask answers and anything else that calls the Summary provider then go straight to Groq's OpenAI-compatible API. Because the app cannot check Groq's retention setting through the API, Groq stays unusable until the User confirms they turned on Zero Data Retention in the Groq console.

**Blocked by:** None (can start immediately)

**Status:** done

Every ticket: follow the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md). No new SDK and no new process.

- [x] Settings › Summary offers Groq as a third provider; the choice is validated in the engine's Settings like the other two
- [x] The Groq API key is stored only as ciphertext through safeStorage (Keychain), like the OpenRouter key, and is never logged or shown back
- [x] A required checkbox "I turned on Zero Data Retention in the Groq console" (with a link to the console's Data Controls) gates Groq: until it is ticked, nothing is sent to Groq and the UI says why (fail closed)
- [x] The model is configurable, with a default chosen from Groq's current production model list (checked at implementation time, documented with the date) that supports strict JSON Schema output, or a validated fallback if strict mode isn't available
- [x] Summary, Ask and anything else that uses the Summary provider work with Groq; only the text that already leaves the Mac for OpenRouter is sent (no audio, same privacy hint, updated to name Groq)
- [x] Errors (bad key, rate limit, model not found) reach the User in plain words, like the other providers
- [x] Tests run against a fake OpenAI-compatible server; no real Groq call in the test suite
- [x] The Summary eval can target Groq, but it is not run (paid; the User runs it)
- [x] README (stack, privacy, how to run), user guide and an ADR (or an ADR 0003 addendum) explain why Groq and what ZDR does and does not cover

## Answer

**Done on `feat/52-groq-provider`.** Groq is a third Summary provider, behind a Zero Data Retention confirmation that fails closed.

- **Engine API:** `SummaryProviderName` is `'openrouter' | 'groq' | 'ollama'`. New Settings `groqModel` (default `DEFAULT_GROQ_MODEL` = `openai/gpt-oss-120b`) and `groqZdrConfirmed` (default false); `SettingsState.groqApiKey: ApiKeyStatus`. `saveGroqApiKey(key)` / `removeGroqApiKey()` mirror the OpenRouter ones (safeStorage ciphertext only, refused when the Keychain is unavailable, `GROQ_API_KEY` as the development fallback). IPC channels `settings:save-groq-api-key` / `settings:remove-groq-api-key`. `MeetingEngineOptions.summary.groqBaseUrl` / `environmentGroqApiKey` (tests and the eval point the base URL at a fake server or relay).
- **Privacy rules** (`assertProviderUsable` in `summary-provider.ts`, used by Summaries and checked by Ask before any search): only `openrouter.ai`, `api.groq.com` or this Mac; Groq refused until `groqZdrConfirmed` (its key is not even decrypted until then); OpenRouter and Groq refused without a key. Groq requests carry the strict JSON Schema and never OpenRouter's `provider` routing; OpenRouter's routing is unchanged and still not configurable. `providerNameOf` treats any `api.groq.com` URL as Groq, whatever the configured name.
- **Errors:** HTTP 401, 404 and 429 now append a plain hint for every provider (key refused, check the model name, wait a minute).
- **UI:** Settings › Summary radios OpenRouter / Groq / Ollama; Groq shows Model, the ZDR checkbox (red hint linking to https://console.groq.com/settings/data-controls until ticked) and its own API key group (`ApiKeySetting` now takes `provider`). The Ask pane needs a Groq key and the confirmation before it lets the User ask.
- **Default model and why** (checked 2026-12-29 at console.groq.com/docs/models and /docs/structured-outputs): of Groq's production models only `openai/gpt-oss-120b` and `openai/gpt-oss-20b` support strict JSON Schema; the 120B one has a 131k context, is multilingual and costs $0.33/$0.71 per M tokens. Llama 3.3 70B / 3.1 8B have no strict mode; Qwen 3.8 27B and Muse Spark do but are preview models.
- **Eval:** `EVAL_SUMMARY_PROVIDER=groq` (needs `GROQ_API_KEY` and `EVAL_GROQ_ZDR_CONFIRMED=yes`), prices in `GROQ_PRICES`, results to `evals/results/summary-groq.*`. Not run.
- **Docs:** ADR 0007 (and an addendum to ADR 0003), README (pitch, stack, diagram, prerequisites, env vars, evals, decisions, privacy), user guide, architecture, GLOSSARY (Summary provider, Zero Data Retention), `.env.example`, evals/README.
- **No new SDK, process or timer:** idle memory unchanged by construction (one more branch in the request path, a few strings in the renderer).

**Risks / left for later:**

- Not verified against the real Groq API (no call, by rule): that `openai/gpt-oss-120b` accepts our exact schemas in strict mode (`type: ["string","null"]` unions, `description` keywords), that the reasoning model returns the JSON in `message.content`, and its quality on PT/EN Summaries. The User should run the Groq eval once.
- The ZDR confirmation is the User's word; the app cannot detect ZDR being turned off later.
- Groq prices and model lists change; `GROQ_PRICES` and the default need re-checking when they do. Nvidia's late-2025 deal with Groq may change terms.
- README screenshots still show two providers (ticket 51's job).
