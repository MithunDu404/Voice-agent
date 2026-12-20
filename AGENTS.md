# AGENTS.md

Drop-in voice agent kit for web apps: TypeScript, ESM only, zero runtime dependencies. See README.md for the API and docs/ARCHITECTURE.md for why.

## Commands

- `npm install` (root; also installs the `demo` workspace). Once: `npx playwright install chromium`.
- `npm run typecheck`
- `npm test` (unit in Node, then browser tests in Chromium)
- `npm run test:unit`, `npm run test:browser`
- `npm run test:e2e` (builds first; drives the demo with every service mocked)
- `npm run build` (cleans `dist`, runs `tsc`, joins the CSS)
- `npm run check:package` (publint, Are the Types Wrong)
- `npm run check` (all of the above except lint)
- `npm run lint`, `npm run lint:fix` (Biome through its WebAssembly build, `scripts/lint.mjs`; `npm run lint:native` uses `biome.exe`)
- `npm run demo` (http://localhost:5199)
- `npm run media` (redraws the README's GIF and screenshots in `docs/media` from the mocked demo; needs `ffmpeg`)

## Gotchas

- Relative imports carry the `.ts`/`.tsx` extension; `tsc` rewrites them to `.js` (`rewriteRelativeImportExtensions`).
- Tests sit next to the code: `*.test.ts` runs in Node, `*.browser.test.ts` in Chromium. Shared fakes are in `src/testing/` (never published; excluded in `tsconfig.build.json`).
- Browser tests use a generated microphone file (`e2e/fake-mic.ts`, written to `.cache/fake-mic.wav`) through Chromium's fake media flags. They never reach a real provider: `fetch` and `WebSocket` are stubbed.
- The e2e test uses the built kit (`dist`), so build before running it alone. It starts the demo server with no keys (no env files, key variables removed) and fails on any kit route it does not mock, so it can never spend money.
- Stylesheet order matters: `src/react/styles/index.css` lists the parts in order; `scripts/build-css.mjs` joins them.
- Server API keys never get a `VITE_` or `NEXT_PUBLIC_` prefix.
- On this Windows machine, Application Control blocks Biome's native `biome.exe`; `npm run lint` avoids it, `lint:native` fails here.
- Provider facts live in `src/core/providers/`: Deepgram and Sarvam prices are hard-coded with a checked date (update the date with the prices); OpenRouter models and prices come live from its public list. The e2e test serves a saved copy from `e2e/fixtures/`.
- Sarvam's stream endpoint takes `language_code` (not `target_language_code`). Deepgram Flux (`/v2/listen`) closes the socket on `KeepAlive` or `Finalize`.
- The demo stores settings under `voice-agent-demo` (its `storageKey`), not `voice-agent`.
- e2e screenshots of the settings land in `.cache/screens/`.
- `README.md` is the landing page; the full API reference is `docs/API.md`, dev commands and layout are `CONTRIBUTING.md`.
- Line endings are LF (`.gitattributes`, Biome).
