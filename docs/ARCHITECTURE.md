# Architecture decisions

Why the kit is built the way it is. Each decision gives the evidence and what would make us change it. Sources were checked on 10 December 2026. **Official** means the company's own docs, **Measured** a published measurement, **Reported** a third party.

## 1. TypeScript, everywhere

The pipeline runs in the browser and the agent's tools are the host app's own JavaScript functions, so the kit has to be JavaScript or TypeScript. The comparable browser SDKs are all TypeScript: OpenAI's `RealtimeAgent` ([Official](https://openai.github.io/openai-agents-js/guides/voice-agents/build)), ElevenLabs' client tools in `@elevenlabs/react` ([Official](https://elevenlabs.io/docs/eleven-agents/libraries/react)) and Pipecat's client SDKs ([Official](https://docs.pipecat.ai/client/introduction)). Python matters only when the pipeline runs on a server with its own models (Pipecat's server is Python), and even there LiveKit ships a Node version ([livekit/agents-js](https://github.com/livekit/agents-js)). We run no models ourselves.

TypeScript 7 (the native compiler) has been stable since 8 July 2026 ([Official](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)).

## 2. The browser runs the pipeline

The browser holds the microphone, streams to Deepgram over a WebSocket, asks the LLM through our server, runs the app's tools in the page, and plays the speech. The server only holds the keys (four routes).

- **For:** tools that change the page run with no network hop; it works on serverless hosts; no media server. Our earlier research put it at 3 to 10 times cheaper than speech-to-speech models and hosted platforms.
- **Against:** WebSocket audio rides on TCP, so a lost packet holds up what follows; WebRTC conceals loss instead ([Official, LiveKit](https://livekit.com/blog/why-webrtc-beats-websockets-for-voice-ai-agents)). One practitioner measured about the same latency on both, 1.92 s vs 2.06 s ([Reported](https://dev.to/nick_lackman/i-tested-our-websocket-audio-pipeline-with-webrtc-heres-why-i-switched-it-back-3g1j)).
- **Change it when:** many users are on weak mobile networks, or the kit has to run outside a browser (phone calls, native apps).

## 3. Cascaded, not speech-to-speech

Speech to text, then an LLM, then text to speech. It costs less, keeps tool calls reliable, and lets us choose Indian voices (Sarvam) that speech-to-speech models do not offer.

## 4. One package, a framework-free core, React on top

`voice-agent` (core), `voice-agent/react`, `voice-agent/server`, `/vite`, `/next` are subpath exports of one package. Separate packages only pay off once they are published and versioned apart. The core never imports React, so other UIs can sit on it. Zero runtime dependencies: providers are called with plain `fetch` and `WebSocket`.

## 5. Tools

| Tool | Why |
|---|---|
| `tsc` for the build | The package is ESM only and needs no bundling; `tsc` keeps the module layout, so apps tree-shake it. publint and Are the Types Wrong check the result. |
| Vitest, three projects | `unit` in Node, `browser` in Chromium (Web Audio and AudioWorklet need a real browser, [Official](https://vitest.dev/guide/browser/)), `e2e` drives the demo through Playwright with a generated microphone sound ([fake media flags](https://docs.qawolf.com/qawolf/web-audio-injection)). |
| Biome | Lint and format in one tool, no plugins needed. ESLint has far more users, but this project needs none of its plugins ([Reported](https://dev.to/royce_fabbd83cb268312e928/biome-vs-eslint-vs-oxlint-js-linters-2026-408h)). |
| npm workspaces | The demo shares the root's single copy of React. |
| GitHub Actions | Lint, typecheck, all tests, package checks and the demo build on every push. |

## 6. Providers today, and what to test next

| Part | Today | Worth testing |
|---|---|---|
| Hearing | Deepgram Nova-3 Multilingual by default (300 ms endpointing plus an 800 ms silence timer); Nova-3 in one language, Flux Multilingual and Flux English in Settings (`providers/deepgram.ts`) | Measure Flux Multilingual against Nova-3 on real Hinglish: model-based end of turn, Hindi since April 2026 ([Official](https://deepgram.com/learn/introducing-flux-multilingual)). Sarvam Saaras v3 claims better Indian-language accuracy ([Official, unverified](https://www.sarvam.ai/speech-to-text)). |
| Answers | OpenRouter, `deepseek/deepseek-v4.1-flash` by default, fastest 8-bit-or-better host; any model that can use tools in Settings, with the host choice | |
| Speaking | Sarvam Bulbul v4 Flash by default, or v3 | Cartesia Sonic (native Hinglish; 166 ms median first audio in Vapi's test, [Measured](https://humannessindex.vapi.ai/models/cartesia-sonic-3)) |

The usual target is about 800 ms from the end of speech to the first sound, and over 1.5 s feels slow ([Twilio](https://www.twilio.com/en-us/blog/developers/best-practices/guide-core-latency-ai-voice-agents)). We measure about 1.8 s ([PIPELINE.md](PIPELINE.md)).

## Known gaps

- Providers are written into the code (`pipeline/listener.ts` for Deepgram, `speech/tts.ts` for Sarvam, `agent/chat.ts` for OpenRouter). Interfaces for speech to text, text to speech and the chat model would make them swappable.
- Only React has ready-made UI. A `<voice-agent>` Web Component over the core would cover other frameworks.
