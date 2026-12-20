<div align="center">

# voice-agent

**Talk to your web app.** A drop-in voice agent that hears people, answers with an LLM that uses *your app's own functions*, and speaks back, sentence by sentence, while it is still writing.

[![CI](https://github.com/MithunDu404/Voice-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/MithunDu404/Voice-agent/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Runtime dependencies: 0](https://img.shields.io/badge/runtime%20dependencies-0-2ea44f)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Screenshots](#screenshots) · [API](docs/API.md) · [Costs](docs/COSTS.md)

<img src="docs/media/demo.gif" alt="Talking to a task list: the agent adds a task, switches the page to dark mode and reads what is left" width="880">

<sub>The demo app, recorded with every service mocked: "add call mum tomorrow", "switch to dark mode", "what is left".</sub>

</div>

## Why

Most voice SDKs give you a voice. This kit gives your app a voice **that can act**. You hand it three things (who it is, what is on screen, and a list of your functions), and people can run your app by talking.

- **It uses your app.** Tools are plain JavaScript functions in your page: add a task, open a page, filter a table. Risky ones ask "Remove 'Water the plants'?" out loud and on screen first, and a step can offer Undo.
- **Interrupt any time.** Talking over the agent stops it in about 0.6 s. Its own echo is ignored, and "okay" or "haan ji" don't count as an interruption.
- **Fast.** About 1.8 s from the end of your sentence to the first sound ([measured](docs/PIPELINE.md)): the answer is spoken sentence by sentence while the model is still writing.
- **English and Hindi**, and mixed Hinglish, with a second voice for Hindi and captions in Devanagari or Roman letters.
- **Cheap, and it shows it.** About USD 0.15 for a 10-minute conversation with the defaults. A quiet room costs nothing: only audio around speech is sent. Spend is tracked per conversation and per service.
- **Keys stay on your server.** The page gets a 60-second speech token and never sees a key. Requests from other sites are refused, and an `authorize` hook, a rate cap and spending caps guard the paid routes.
- **Pick every model, with its price.** A settings panel lists every OpenRouter model that can use tools, the Deepgram models and 191 Sarvam voices, with prices, side-by-side comparison and voice samples.
- **Small and tested.** TypeScript, ESM, zero runtime dependencies. Unit tests in Node, browser tests in real Chromium with a generated microphone, and end-to-end tests that drive the demo with every service mocked.

## How it works

```mermaid
flowchart LR
  subgraph page["Your web app, in the browser"]
    mic["Microphone"] --> gate["Speech gate<br/>sends only speech"]
    agent["Agent loop<br/>runs your tools"]
    speaker["Speaker<br/>plays each sentence"]
  end
  subgraph server["Your server: the keys stay here"]
    token["/stt-token"]
    chat["/chat"]
    tts["/tts"]
  end
  token -.->|60 s token| gate
  gate -->|audio over WebSocket| stt(["Deepgram<br/>or Gemini"])
  stt -->|words| agent
  agent -->|question and tools| chat --> llm(["OpenRouter<br/>any model"])
  llm -->|"streamed answer<br/>and tool calls"| agent
  agent -->|one sentence| tts --> voice(["Sarvam Bulbul"])
  voice -->|audio| speaker
```

The microphone streams straight to the speech service, with no hop through your server. The model's answer streams back through your server, and each finished sentence goes to the voice while the next one is still being written. That overlap is where the speed comes from. [PIPELINE.md](docs/PIPELINE.md) walks through each stage and its timings.

| Stage | Default | Also |
|---|---|---|
| Hearing | Deepgram Nova-3 Multilingual | Nova-3 in one language, Flux, or Gemini Transcribe Live |
| Answers | OpenRouter, `deepseek/deepseek-v4.1-flash` | Any OpenRouter model that can use tools |
| Voice | Sarvam Bulbul v4 Flash | Bulbul v3, or Gemini Live for hearing, answering and speaking in one |

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/media/live-tool.png" alt="The voice view: the agent added a task and offers Undo"></td>
    <td width="50%"><img src="docs/media/confirm.png" alt="The agent asks before removing a task, with Confirm and Cancel"></td>
  </tr>
  <tr>
    <td align="center"><sub>It runs the app's own tool, shows the step, and offers Undo.</sub></td>
    <td align="center"><sub>Risky actions wait for a spoken or clicked yes.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/hindi-dark.png" alt="A Hindi question and answer in dark mode"></td>
    <td><img src="docs/media/settings.png" alt="Settings: the three services, their models and prices, and a cost estimate"></td>
  </tr>
  <tr>
    <td align="center"><sub>Hindi, with the spoken part highlighted. Dark mode follows the app.</sub></td>
    <td align="center"><sub>Every service, its price, and what 10 minutes cost.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/compare.png" alt="Two OpenRouter models compared side by side"></td>
    <td><img src="docs/media/voices.png" alt="Choosing a Sarvam voice model and voice"></td>
  </tr>
  <tr>
    <td align="center"><sub>Compare models: price, cost of 100 answers, intelligence.</sub></td>
    <td align="center"><sub>191 voices to filter by gender, language and style.</sub></td>
  </tr>
</table>

## Quick start

For a Vite + React app. Next.js, Express, Hono, Bun, Deno and static sites are in [INTEGRATION.md](docs/INTEGRATION.md).

**1. Install** (the kit is not on npm yet, so build it and link it):

```powershell
git clone https://github.com/MithunDu404/Voice-agent.git voice-agent
cd voice-agent; npm install; npm run build
cd <your app>; npm install <path to your voice-agent clone>
```

**2. Add the server routes** in `vite.config.ts`:

```ts
import { voiceAgent } from 'voice-agent/vite';

export default defineConfig({
  plugins: [react(), voiceAgent()],
  resolve: { dedupe: ['react', 'react-dom'] }, // the linked kit has its own React; use the app's
});
```

**3. Add your keys** to `.env.local`, with no `VITE_` prefix so they never reach the page:

```bash
OPENROUTER_API_KEY=...
DEEPGRAM_API_KEY=...
SARVAM_API_KEY=...
# Optional, Google AI Studio: VOICE_AGENT_HEARING=gemini hears with Gemini Transcribe Live,
# VOICE_AGENT_TALKING=live talks through Gemini Live (it hears, answers with your tools and speaks).
GEMINI_API_KEY=...
```

**4. Give the agent your app:**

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
        undo: (_a, task) => removeTask(task.id),
      },
    ],
  }}
/>
```

That's it. People get a **Talk** button and a chat button; a panel with the voice view, the written chat and the settings; and a small floating window that keeps the conversation going while the panel is closed.

> [!IMPORTANT]
> On a site others can reach, pass `authorize` so only your signed-in users spend your keys, and set a spending limit on each key in the provider's dashboard:
>
> ```ts
> voiceAgent({ authorize: (req) => isSignedIn(req.headers.get('cookie')) })
> ```
>
> Out of the box, the server stops at USD 5 of answers, 100,000 spoken characters and 120 requests a minute per server run. See [COSTS.md](docs/COSTS.md).

> [!TIP]
> In Claude Code, the bundled `add-voice-agent` skill does all of the above for you: it reads your app, proposes the tools and wires everything up. Install it with `npm run install-skill`, then say "add my voice agent to this app".

## Try the demo

The demo is a task list you can run by voice: add, finish and remove tasks, switch the theme, in English or Hindi.

```powershell
npm install
npm run demo
```

It opens on http://localhost:5199. Put your keys in `demo/.env.local`, or paste your own keys in its settings.

## Docs

| | |
|---|---|
| [API.md](docs/API.md) | Every export and option: the widget, hooks, the core `VoiceAgent`, server options, routes, styling tokens. |
| [INTEGRATION.md](docs/INTEGRATION.md) | Setup for Vite, Next.js, Express, any web-standard runtime, static hosting and non-React apps. |
| [PIPELINE.md](docs/PIPELINE.md) | How a spoken turn flows, stage by stage, with measured timings. |
| [COSTS.md](docs/COSTS.md) | Prices, what a conversation costs, and the server's limits. |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Why it is built this way, with the alternatives considered. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Commands, tests and the layout of the code. |

## License

[MIT](LICENSE) © Mithun Dutta
