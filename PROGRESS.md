# Progress

## Done (10 December 2026): restructure and tooling

- `src/core/` grouped into `pipeline/`, `agent/`, `speech/`, `app/`; `agent.ts` split (types, tool argument checks, speed tool); `VoiceViews.tsx` split into `src/react/views/`; `styles.css` split into `src/react/styles/` (built output unchanged).
- Tests moved next to their modules; `batch3`/`batch4` split by topic; shared fakes in `src/testing/`.
- New tests: 12 browser tests (listener, speaker, AudioContext) in Chromium with a fake microphone; 1 end-to-end test of a spoken turn in the demo, all services mocked.
- Tools: Biome, publint, Are the Types Wrong, Vitest browser mode, Playwright, npm workspace for the demo, GitHub Actions CI, MIT license, LF line endings.
- Lint fixes: duplicate dark-theme tokens removed; the elapsed timer's label now reaches screen readers (`role="timer"`).

## Done (10 December 2026): review of the restructure

- Checked every non-whitespace change from the reformat, that every original test name survived, and a fresh `npm ci` install.
- Moved two helpers the split had put in the wrong file (`tail`, `FollowAlong`).
- Tests now check what their names claim: the microphone is released on stop, and a quiet room sends no audio (shown to fail when the gate is broken).
- e2e test can no longer reach real keys.
- Added: `engines` (Node 20.19+/22.12+, as Vite 8), CI concurrency, Dependabot (npm and Actions, monthly).

## Done (10 December 2026): providers and settings

- ElevenLabs removed everywhere (code, server, settings, docs); Sarvam is the only voice. Old ElevenLabs voice ids in saved settings become the model's default voice.
- Fixed: the Sarvam stream was sent `target_language_code` (SDK-only name), so Hindi was read as en-IN; now `language_code`.
- Provider catalogs in `src/core/providers/`: Deepgram (Nova-3 and Flux, prices dated), Sarvam (Bulbul v4 Flash and v3, 191 + 37 voices), OpenRouter (live public model list, hosts per model).
- Settings: an overview of the three services with a 10-minute cost estimate, and a page per provider to compare and choose models, voices and options (`src/react/settings/`).
- Usage now stores dollars at each model's price when used. Server status returns the chat models it allows; `VOICE_AGENT_MODELS=*` allows any.
- Lint runs locally through Biome's WebAssembly build (`scripts/lint.mjs`).
- Tests: provider unit tests, Flux browser tests, e2e of the settings by mouse and keyboard with screenshots in `.cache/screens`.
- Not yet tried against the real services: Flux with the short-lived token, Sarvam pitch, loudness and temperature on v4 Flash streaming.

## Next

1. Done: on GitHub at MithunDu404/Voice-agent (private), branch `main`.
2. Try Flux and the Sarvam sound settings once with real keys (a few cents).
3. Provider interfaces (speech to text, text to speech, chat model) so Deepgram, Sarvam and OpenRouter become adapters.
4. Latency: measure Flux Multilingual against Nova-3, and Sarvam's WebSocket speech. Measure before and after.
5. A `<voice-agent>` Web Component for non-React apps.

## Decisions

- Keep TypeScript, browser-run cascaded pipeline, one package with subpath exports, `tsc` build (evidence in docs/ARCHITECTURE.md).
- Biome formatter at 160 columns, single quotes; rules off where they fight deliberate idioms (see `biome.json`).
- Biome's native binary is blocked on this PC (Windows Application Control); `npm run lint` uses its WebAssembly build instead.
- Deepgram and Sarvam prices are written in the code with the date checked; OpenRouter's are read live.
