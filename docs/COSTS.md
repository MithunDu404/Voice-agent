# Voice Agent Costs and Limits

This document covers estimated usage costs, published rates, browser spend tracking, and server-side caps.

## Estimate per 100 minutes of talking

With the defaults (Nova-3 Multilingual with key terms, DeepSeek V4.1 Flash, Bulbul v4 Flash), pay-as-you-go prices:

| Part | Usage in 100 minutes | Rate | Cost |
|---|---|---|---|
| Deepgram Nova-3 Multilingual, streaming | 30 to 45 minutes of audio (speech plus pre-roll and hold) | USD 0.0058/min (sale; usual USD 0.0092) + USD 0.0013/min for key terms | USD 0.21 to 0.32 |
| Sarvam Bulbul v4 Flash | Agent speaks about a third of the time: 30,000 to 45,000 characters | INR 2 per 1,000 characters before GST (about USD 0.023) | USD 0.68 to 1.02 |
| DeepSeek V4.1 Flash on OpenRouter | About 150 to 200 answers, many with tool rounds | USD 0.12 per million tokens read, 0.48 written | USD 0.05 to 0.30 |
| **Total** | | | **about USD 0.95 to 1.65** |

Speaking is most of the cost. Other choices in Settings change it:

- Hearing: Nova-3 in one language USD 0.0048/min, Flux English 0.0065, Flux Multilingual 0.0078 (each plus 0.0013 with key terms). Deepgram's Growth plan (prepaid yearly) is about 12% less.
- Voice: Bulbul v3 costs INR 3 per 1,000 characters (about USD 0.034), half as much again as v4 Flash.
- Answers: OpenRouter prices range from free to over USD 10 per million tokens. The settings page shows each model's cost for 100 spoken answers (3,000 tokens read and 150 written each).

The settings overview shows the cost of a 10-minute conversation with the current choices.

## Where the prices come from

- **OpenRouter**: live, from its public model list (`https://openrouter.ai/api/v1/models?supported_parameters=tools`), kept 6 hours in the browser (`src/core/providers/openrouter.ts`).
- **Deepgram**: `STT_MODELS` in `src/core/providers/deepgram.ts`, checked on deepgram.com/pricing on **10 December 2026** (`DEEPGRAM_PRICES_CHECKED`).
- **Sarvam**: `TTS_MODELS` in `src/core/providers/sarvam.ts`, checked on docs.sarvam.ai/api/getting-started/pricing on **10 December 2026** (`SARVAM_PRICES_CHECKED`). Rupees become dollars at `INR_PER_USD` (88). New accounts get INR 100 of free credit.

Deepgram and Sarvam change prices from time to time: check their pages and update those two files.

## How spend is counted in the browser

OpenRouter returns the exact `cost` on each streamed chat response (`costUsd` in `VoiceUsage`). Deepgram and Sarvam do not return per-request prices, so the browser estimates them in `src/core/app/cost.ts`, at the price of the model in use at that moment:

- **Listening (`countListening`)**: Counts seconds of microphone audio actually sent past `SpeechGate` (`gate.ts`), and their price for the chosen Deepgram model and key terms (`sttSeconds`, `sttUsd`). Quiet rooms and muted mics send nothing and add zero cost.
- **Speaking (`countSpeech`)**: Counts characters sent to Sarvam and their price for the chosen model (`ttsChars`, `ttsUsd`). If Sarvam refuses a request, or if the audio came from a saved sample (`x-voice-saved` header), `Speaker` subtracts those characters back.
- **Batching**: Counts accumulate in memory and flush to `localStorage` (under `${storageKey}-usage`) every 4 seconds and on `pagehide`.
- **Helpers**: Use `getUsage()`, `resetUsage()`, `sttCostUsd()`, `ttsCostUsd()`, `voiceCostUsd()`, `startTalkCost()`, and `talkCostUsd()` to read or reset totals.

Short voice samples played in Settings (`keep: true`) are cached in the browser (`voice-agent-samples-v2` Cache Storage) and on the Node server (`sampleDir`, default `.cache/voice-samples` in Vite). Later plays of the same model, voice and sound settings cost nothing.

## Server caps and environment variables

When using `optionsFromEnv(env)` (`src/server/handler.ts`), these environment variables control spend and access per server run:

| Env var | Server option | What it does |
|---|---|---|
| `OPENROUTER_API_KEY` | `openrouterKey` | Key for `POST /chat`. |
| `DEEPGRAM_API_KEY` | `deepgramKey` | Key used by `POST /stt-token` to mint 60 s tokens. |
| `SARVAM_API_KEY` | `sarvamKey` | Key for `POST /tts`. |
| `VOICE_AGENT_BUDGET_USD` | `budgetUsd` | Max OpenRouter USD spend per server run (default `5`, `0` = no cap). Returns HTTP 402 when reached. |
| `VOICE_AGENT_TTS_CHAR_LIMIT` | `ttsCharLimit` | Max speech characters per server run (default `100000`, `0` = no cap). Returns HTTP 402 when reached. |
| `VOICE_AGENT_RATE_LIMIT` | `maxRequestsPerMinute` | Max paid requests per minute from everyone together (default `120`, `0` = no cap). Returns HTTP 429. |
| `VOICE_AGENT_MODELS` | `allowedModels` | Comma-separated OpenRouter model IDs the server pays for (default: `deepseek/deepseek-v4.1-flash` only). `*` allows any model; set a budget with it. |

In addition, `createVoiceAgentHandler` caps each chat request at `maxTokens` (default `2400`) and each TTS request at 600 characters (`TTS_MAX_CHARS`).

## Key safety advice

- **Set a spending limit** on each provider key (OpenRouter, Deepgram and Sarvam) in their dashboards so a bug or abuse cannot run up an unbounded bill.
- **Pass `authorize` on any site others can reach.** The routes refuse other websites, not scripts: without it anyone who finds the URL can spend your keys. The caps above count one server process, so on serverless hosts they are a backstop, not a limit.
- **Never prefix server keys with `VITE_` or `NEXT_PUBLIC_`**. Keep them on the server so they never reach the browser bundle.
