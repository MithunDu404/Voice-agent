# voice-agent

A talking agent you can drop into any web app. People speak (or type). Deepgram hears them, an OpenRouter model answers and uses **your app's own tools**, and Sarvam speaks the answer back, sentence by sentence while it is still being written.

It was taken out of the Learnmat voice tutor, so the same proven pipeline is included:

- **English and Hindi**, and mixed speech. Hindi answers can use a second voice.
- **Interrupt any time.** Talking over the agent stops it in about 0.6 s. Its own echo is ignored, and "okay" or "haan ji" don't count as an interruption.
- **About 1.8 s** from the end of your sentence to the first sound.
- **A quiet room costs nothing.** Only audio around speech is sent. The microphone pauses itself after a long silence or a long stretch of noise.
- **Cost tracking.** Spend is counted per browser and per conversation, split into answers, listening and speaking.
- **Keys stay on the server.** The page gets a 60-second Deepgram token and never sees a key. On a static site, users can paste their own keys instead.
- **Choose every model, with its price in front of you.** Settings has a page per service:
  - **Answers (OpenRouter):** every model that can use tools, live from OpenRouter, with prices, the cost of 100 spoken answers, context, intelligence score and abilities. Search, filter, compare up to three side by side, see the companies that run a model, and pick how the host is chosen.
  - **Hearing (Deepgram):** Nova-3 Multilingual, Nova-3 in one language, Flux Multilingual or Flux English, with the price a minute and an hour, the turn wait and key terms.
  - **Voice (Sarvam):** Bulbul v4 Flash (191 voices) or v3 (37), voices to search by gender, language and style with a sample to play, and speed, pitch, loudness and expressiveness.
  - The first page shows the three choices and what a 10-minute conversation costs with them.

Providers: Deepgram (hearing, Nova-3 Multilingual by default), OpenRouter with `deepseek/deepseek-v4.1-flash` by default (answers), and Sarvam Bulbul v4 Flash (speaking).

## Quick start (Vite + React)

```powershell
git clone https://github.com/MithunDu404/Voice-agent.git voice-agent
cd voice-agent; npm install; npm run build
cd <your app>; npm install <path to your voice-agent clone>
```

`vite.config.ts`:

```ts
import { voiceAgent } from 'voice-agent/vite';
export default defineConfig({
  plugins: [react(), voiceAgent()],
  resolve: { dedupe: ['react', 'react-dom'] }, // the linked kit has its own React; use the app's
});
```

`.env.local` (no `VITE_` prefix, so the keys never reach the page):

```
OPENROUTER_API_KEY=...
DEEPGRAM_API_KEY=...
SARVAM_API_KEY=...
# Optional, Google AI Studio: VOICE_AGENT_HEARING=gemini hears with Gemini Transcribe Live,
# VOICE_AGENT_TALKING=live talks through Gemini Live (it hears, answers with your tools and speaks).
GEMINI_API_KEY=...
```

Somewhere in the app:

```tsx
import 'voice-agent/styles.css';
import { VoiceAgentWidget } from 'voice-agent/react';

<VoiceAgentWidget
  title="Helper"
  agent={{
    system: 'You help the user manage their tasks. Be brief.',
    context: () => `On screen: ${currentPage}. Tasks: ${JSON.stringify(tasks)}`,
    tools: [
      {
        name: 'add_task',
        description: 'Add a task.',
        parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
        run: ({ title }) => addTask(title),
        label: (a) => `Added "${a.title}"`,
      },
    ],
    keyterms: ['Kanban', 'standup'],
    suggestions: [{ label: 'What is left today?' }],
  }}
/>
```

That's all. The widget gives you:
- a Talk button and a chat button;
- a panel with three views: the voice screen, the written chat, and the settings (models, voice, your own keys, spend);
- a small floating window that keeps the conversation going while the panel is closed.

On the voice screen: the state in words and colour (Listening, green Hearing you, violet Thinking, blue Speaking, red when the microphone is off), live captions with a CC switch, Stop to cut the answer short, M to mute, and End.

For Next.js, Express and other servers, see [docs/INTEGRATION.md](docs/INTEGRATION.md). In Claude Code, the `add-voice-agent` skill does all of this for you: say "add my voice agent to this app".

## The three things each app gives the agent

| Option | What it is |
|---|---|
| `system` | Who the agent is and how it answers. It can be a string or a function. |
| `context()` | Fresh facts for each question, such as the current page, the selection, or the visible data. It may be async. |
| `tools` | `{ name, description, parameters (JSON Schema), run(args, {spoken, signal}), label?(args, result), running?(args), confirm?, undo?(args, result) }`. `run` returns a string or anything JSON-able, and throws an `Error` on failure (the model is told the reason). |

Tools that delete, send or pay should set `confirm` (`true`, or a function that writes the question, such as ``({ id }) => `Remove task ${id}?` ``). The agent then asks out loud, the screen shows Confirm and Cancel, and the tool runs only when the user says yes or presses Confirm in the very next turn. A tool with `undo` gets an Undo button on its step. While a tool runs, its step shows a spinner and the `running` line. Several tools that need a yes in one round wait under one question (`confirm.all`).

More for tools that reach other systems: `changes` (it changes something: such calls run in order, and the same call is not repeated in a later round), `recall` (the call and its result stay in the history, so later turns know what was really done), `detail(args, result)` (the result in a line, for the step).

Optional settings:
- `keyterms`: words the recognizer should expect, up to 40.
- `suggestions`: buttons on the voice screen.
- `voiceRules`: replaces the spoken-answer rules.
- `maxToolRounds`: default 4.
- `limits`: `{ input, context, result, calls }`, the most characters of a question, the context and a tool's result, and the most calls in a round. `temperature`: for the model.
- `check(text, steps)`: looks at a finished answer; a string sends it back to the model once with that reason.
- `plainYes`: a message that is only a yes or no (English, Hindi, Hinglish) answers the waiting question without the model. `confirmInWords: false`: the model adds no words of its own to the question.
- `maxHistory`: default 12.
- `maxTokens`: `{ typed, spoken }`.
- `onToolDraft({ id, tool, args })`: called while the model writes a tool call, with the JSON so far, so the app can show it growing. `id` is `ctx.callId` when the tool runs.
- `onAnswer(turn)`: called after each finished answer.

## API

**`voice-agent`** (core, no framework)
- `configureVoiceAgent({ apiBase = '/api/voice-agent', appName, storageKey = 'voice-agent', chatModel, defaultVoice, chatRouting, endpointingMs })`: call it once at startup. `chatModel` and `defaultVoice` are the app's defaults; people can choose others in Settings.
  - `chatRouting` (default `{ sort: 'throughput', quantizations: GOOD_QUANTIZATIONS }`) is the default host choice: the fastest company running the model, about 0.5 s to the first words instead of 1 to 1.5 s, and never one that runs it at 4 bits. People can change it in Settings. `false` leaves it to OpenRouter.
  - `debug: true` logs how long each spoken turn took, stage by stage, and shows it under the voice screen (or set `localStorage['voice-agent-debug'] = '1'`).
  - `endpointingMs` (default 300) is the silence that ends a turn on Nova-3 with the Balanced wait. Raise it to 450 if slow speakers get cut off.
- `new VoiceAgent(options)`:
  - methods: `.ask(text, { spoken?, replaceLast? })`, `.startVoice()`, `.stopVoice()`, `.stopAnswer()`, `.clear()`;
  - `.state()` gives `{ turns, busy }`, and `.subscribe(fn)` tells you when it changes;
  - `.session` is the `VoiceSession`: its `.state()` gives `{ phase, heard, error, muted, startedAt, pausedForQuiet, pauseSoon, reconnecting, pushToTalk, holding, paused, deviceChanged }`, plus `.setMuted()`, `.hold(on)` (push-to-talk), `.keepListening()`, `.pause(on)` (hold: no listening and no talking, the conversation stays open), `.levels()`, `.spectrum()` and `.spoken()`.
  - `deviceChanged`: headphones or speakers were unplugged mid-answer, so it went on hold by itself (Chrome and Edge; other browsers don't list outputs).
  - `pauseSoon` turns on 15 s (`PAUSE_WARNING_MS`) before the microphone pauses itself in a quiet or noisy room; `reconnecting` while the speech connection comes back.
- Settings people can change (in the settings panel): push to talk (hold Space or the talk button), sound cues (`earcons`, on by default), Hindi in Roman letters (`romanHindi`, captions and chat only) the microphone (`micId`, switched mid-conversation) and talking over the agent (`bargeIn`, on by default; off for loud rooms, then only Stop or push to talk interrupts).
- Agent options `toolBridge` (default true: when a tool takes over 1.2 s in a spoken answer it says "One moment." once, in English or Hindi; `false`, or your own `{ en, hi }` lines) and `voiceControls` (default true: in spoken answers the model gets a built-in `set_voice_speed` tool, so "speak slower" works).
- Model and voice settings: `chatModel` (`''` is the app's), `chatSort` and `goodHostsOnly` (how OpenRouter picks the host), `sttModel`, `sttLanguage`, `turnWait` (`quick | balanced | patient`), `keyterms`, `ttsModel`, `voice`, `voiceHindi`, `voiceSpeed` (0.5× to 2×, `clampSpeed(speed)`), `voicePitch`, `voiceLoudness`, `voiceExpressive` and `ttsPreprocess`.
- Provider catalogs, for your own settings screens: `STT_MODELS`, `listenUrl` and `listeningUsd` (Deepgram); `TTS_MODELS`, `VOICES`, `sarvamBody` and `speakingUsd` (Sarvam); `loadChatModels()`, `loadModelHosts(id)` and `answerUsd` (OpenRouter's public model list, kept 6 hours in the browser). Deepgram and Sarvam prices are written in the code with the date they were checked (`DEEPGRAM_PRICES_CHECKED`, `SARVAM_PRICES_CHECKED`).
- `toRoman(text)` writes Devanagari as casual Hinglish ("aap kaise hain"); `playEarcon('start' | 'end' | 'stop')`.
- `VoicePhase`: `off | starting | listening | hearing | thinking | speaking | muted | error`.
- Settings and spend: `getSettings()`, `updateSettings()`, `getUsage()`, `resetUsage()`, `subscribe()`.
- Status: `probeServer()`, `routes()` and `voiceAvailable()`.
- `streamChat(messages, onText, { tools, signal })` is the plain OpenRouter stream.
- Tools can give a `reply(args, result, lang)`: what to say after they worked ("Added Call mum."). When every tool in a round has one, it is spoken at once, about a second sooner; the model then adds only what else was asked for. Tools in one round run side by side.
- Tools can give a `last(args, result, ctx)`: true when what it did is the whole answer. When that holds for every tool in a round, the model is not asked again.
- Lower level: `Listener`, `Speaker`, `SpeechGate`, `SentenceSplitter` and the cost helpers (`sttCostUsd`, `ttsCostUsd`, `voiceCostUsd`, `talkCostUsd`).

**`voice-agent/react`**
- `VoiceAgentWidget`: everything in one. Props: `agent`, `title`, `launcher`, `side`, `controller` (for your own "Talk" buttons), `showCost` (default true: the running cost next to the timer), `hotkey` (default `'Alt+Shift+V'` opens it and starts talking, or ends the conversation; `false` turns it off), `intro` (default true: before the first conversation, a short card says what the microphone is for and where the audio goes, before the browser asks) `introNote` (an extra line for that card, such as your privacy note) and `labels` (the words on screen; `HINDI_LABELS` is a ready Hinglish set, or pass only the ones you change).
  - Written answers render simple Markdown (lists, bold, code, http/https links); nothing is inserted as HTML. When talking is not possible (no speech keys, or an old browser) the mic button stays, greyed, and says why.
- `useVoiceAgent(options)` returns `{ turns, busy, confirm, phase, heard, error, muted, pauseSoon, reconnecting, pushToTalk, holding, paused, deviceChanged, pause, on, ask, startVoice, stopVoice, stopAnswer, setMuted, hold, keepListening, clear, answerConfirm, undo, agent }`. Use it to build your own layout, with `Steps` and `ConfirmCard` for tool steps and questions, `VoiceNotice` for the reconnecting and pausing-soon banners, and `useCaptionText()` to show text the way the settings ask (Roman Hindi). Also `Markdown`, `useLabels()`, `LabelsProvider`, `ENGLISH_LABELS`, `HINDI_LABELS` and `useVoiceBlocker()` (why voice can't start, in a sentence).
- Screens: `VoiceLive`, `FloatingVoice`, `VoiceStrip`, `Orb` and `VoiceVisual`.
- `VoiceSettingsPanel` (the overview and the three provider pages), `VoiceChooser` (the Sarvam voice list).
- `SayIt` and `useDictation(onText, keyterms)`: speech to text for any text box, without the voice.
- Hooks: `useVoiceAvailable()`, `useChatReady()`, `useVoiceSettings()`, `useVoiceUsage()`.

**`voice-agent/server`**
- `createVoiceAgentHandler(options)`: web-standard `(Request) => Response | null`.
- `voiceAgentMiddleware(options)`: for Node, Express or Connect.
- `optionsFromEnv(env)`.

**`voice-agent/vite`**: `voiceAgent(overrides?)`. **`voice-agent/next`**: `voiceAgentRoute(overrides?)`.

Server options:
- `openrouterKey`, `deepgramKey`, `sarvamKey`;
- `basePath`;
- `allowedModels` (the chat models the server pays for; `['*']` allows any, `VOICE_AGENT_MODELS=*`), `maxTokens` (2400);
- `authorize` (who may use the paid routes; see below), `maxRequestsPerMinute` (120, everyone together; `VOICE_AGENT_RATE_LIMIT`);
- `budgetUsd` (5), `ttsCharLimit` (100,000): per server run, `0` turns a cap off;
- `sampleDir`, `appName`, `allowCrossSite` (false).

The routes, under `basePath`:

| Route | What it does |
|---|---|
| `GET status` | Returns `{chat, stt, live, tts, models}`: which keys the server has and the chat models it allows. A model it does not allow goes through the user's own key, or the app's model answers and Settings says so. |
| `POST chat` | OpenRouter, streamed through. Only the allowed models, and the length is capped. |
| `POST stt-token` | A Deepgram token that lasts 60 s, or with `hearing: 'gemini'` a one-use Gemini Transcribe Live token with its address and setup. |
| `POST live-token` | With `talking: 'live'`: a one-use Gemini Live token, locked to the page's instructions and tools and the server's `live` voice, language and thinking. |
| `POST tts` | Raw 24 kHz PCM from Sarvam, with the chosen model, voice and sound. Only the kit's voices, at most 600 characters. |

Requests from other websites are refused, but that only stops browsers: anyone can call the routes from a script. On a site others can reach, pass `authorize` so only your signed-in users spend your keys:

```ts
voiceAgent({ authorize: (req) => isSignedIn(req.headers.get('cookie')) })
```

Also set a spending limit on each key in the provider's dashboard: the caps above count one server process, and serverless hosts start many.

## Styling

Every class starts with `va-`. To restyle, override the tokens on `:root` (or on an ancestor) after importing the stylesheet:

```css
:root { --va-font: inherit; --va-speak: #0a7cff; --va-card: #fff; --va-radius: 10px; }
```

| Token | What it colours |
|---|---|
| `--va-ink`, `--va-ink-2`, `--va-muted` | Text. |
| `--va-bg`, `--va-card`, `--va-border`, `--va-border-strong` | Surfaces. |
| `--va-speak` | The agent speaking. |
| `--va-think` | The agent thinking. |
| `--va-error`, `--va-error-ink`, `--va-error-tint` | Errors. |
| `--va-on-accent`, `--va-shadow`, `--va-radius`, `--va-font` | The rest. |

Dark mode follows `prefers-color-scheme`, or set `data-theme="dark"` / `"light"` on `<html>`. The floating window is rendered into `<body>`, so it only follows a theme set on `<html>` or `<body>`.

## Working on the kit

| Command | What it does |
|---|---|
| `npm run check` | Everything below except lint: typecheck, unit and browser tests, build, package checks, end-to-end test. |
| `npm run typecheck` | TypeScript 7 over `src`, `e2e` and the Vitest config. |
| `npm test` | Unit tests in Node, then browser tests in Chromium (the microphone, Deepgram socket, playback and the shared AudioContext), with a generated sound as the microphone. |
| `npm run test:e2e` | Builds the kit and drives the demo app in Chromium: spoken turns (fake microphone, mocked Deepgram, OpenRouter and Sarvam, the app's real tools) and the provider settings by mouse and keyboard, with screenshots in `.cache/screens`. No keys, no cost. |
| `npm run check:package` | Builds, then checks the published package with publint and Are the Types Wrong. |
| `npm run lint` / `lint:fix` | Biome (its WebAssembly build, so it runs where `biome.exe` is blocked): lint and format. `lint:native` uses the binary. |
| `npm run demo` | Builds the kit and starts the demo on http://localhost:5199. |

Node 20.19+ or 22.12+ (CI uses 24). Browser and end-to-end tests need Chromium once: `npx playwright install chromium`. The demo is an npm workspace, so one `npm install` at the root sets up both.

The demo is a task list you can run by voice. It needs its own `demo/.env.local` with the keys. Without them, paste keys in its settings.

### Layout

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
