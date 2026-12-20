# Working on the kit

| Command | What it does |
|---|---|
| `npm run check` | Everything below except lint: typecheck, unit and browser tests, build, package checks, end-to-end test. |
| `npm run typecheck` | TypeScript 7 over `src`, `e2e` and the Vitest config. |
| `npm test` | Unit tests in Node, then browser tests in Chromium (the microphone, Deepgram socket, playback and the shared AudioContext), with a generated sound as the microphone. |
| `npm run test:e2e` | Builds the kit and drives the demo app in Chromium: spoken turns (fake microphone, mocked Deepgram, OpenRouter and Sarvam, the app's real tools) and the provider settings by mouse and keyboard, with screenshots in `.cache/screens`. No keys, no cost. |
| `npm run check:package` | Builds, then checks the published package with publint and Are the Types Wrong. |
| `npm run lint` / `lint:fix` | Biome (its WebAssembly build, so it runs where `biome.exe` is blocked): lint and format. `lint:native` uses the binary. |
| `npm run demo` | Builds the kit and starts the demo on http://localhost:5199. |
| `npm run media` | Builds the kit and redraws the README's GIF and screenshots in `docs/media` from the demo, every service mocked (needs `ffmpeg`). |

Node 20.19+ or 22.12+ (CI uses 24). Browser and end-to-end tests need Chromium once: `npx playwright install chromium`. The demo is an npm workspace, so one `npm install` at the root sets up both.

The demo is a task list you can run by voice. It needs its own `demo/.env.local` with the keys. Without them, paste keys in its settings.

## Layout

```
src/
  core/          the pipeline, no framework (export "voice-agent")
    pipeline/    microphone, speech gate, Deepgram listener, session, sentence splitter, speaker, sound cues
    agent/       the LLM loop, tools, confirmation, prompts, OpenRouter stream
    speech/      text to speech requests, the voice list, Hindi in Roman letters
    providers/   model lists and prices: Deepgram, OpenRouter, Sarvam
    app/         configuration, saved settings, server status, cost tracking
  react/         the widget and its parts (export "voice-agent/react")
    settings/    the provider pages of the settings panel
    views/       the voice screen, the strip, the floating window, steps, captions
    styles/      the stylesheet in parts, joined into dist/react/styles.css
  server/        the four routes, plus Vite, Next.js and Node adapters
  testing/       test helpers, never published
e2e/             end-to-end tests of the demo, the fake microphone sound, OpenRouter fixtures
demo/            the demo app (npm workspace)
docs/            pipeline, integration, costs, architecture decisions
skill/           the Claude Code skill that adds the kit to an app
```

Tests sit next to the code they test: `*.test.ts` runs in Node, `*.browser.test.ts` in Chromium.

After changing `src/`, run `npm run build`. Apps that link the kit pick up the change on their next reload (restart their dev server after a server-side change).

- Costs and limits: [docs/COSTS.md](docs/COSTS.md).
- How the pipeline works: [docs/PIPELINE.md](docs/PIPELINE.md).
- Why it is built this way: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
