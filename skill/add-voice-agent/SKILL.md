---
name: add-voice-agent
description: Add the user's own voice agent kit ({{KIT_DIR}}, package "voice-agent") to a web app, so people can talk to the app hands-free (Deepgram hears, an OpenRouter model answers using the app's own tools, Sarvam speaks; English and Hindi, interruptions, cost tracking). Use when the user says "add my voice agent", "add voice to this app", "make this app talkable", "integrate the voice agent", or names the voice-agent kit, and for later changes to an app that already uses it (new tools, new prompt, restyling, moving routes).
---

# Add the voice agent to an app

The kit lives at `{{KIT_DIR}}`. It is installed by local path. Its own docs are `{{KIT_DIR}}/README.md` and `{{KIT_DIR}}/docs/INTEGRATION.md`. Read the README's API section before writing code, since it is the source of truth if this file and the code ever disagree.

The kit has five entry points:
- `voice-agent` is the core, with no framework: `VoiceAgent`, `VoiceSession`, `configureVoiceAgent`, settings and costs.
- `voice-agent/react` holds `VoiceAgentWidget` (everything in one), `useVoiceAgent` (for your own UI), the screens (`VoiceLive`, `FloatingVoice`, `VoiceStrip`, `Orb`), `VoiceChooser`, `VoiceSettingsPanel`, `SayIt` and `useDictation`.
- `voice-agent/styles.css` holds every style. Restyle by overriding the `--va-*` tokens.
- `voice-agent/vite` is the Vite plugin with the server routes for `vite dev` and `vite preview`.
- `voice-agent/next` is the Next.js route handler. `voice-agent/server` gives a web-standard handler plus Node/Express middleware.

## Steps

1. **Look at the app first.** Find:
   - the framework (Vite + React, Next.js, another React setup, or non-React), and where the root component and the server config live;
   - what a voice agent should be able to do here. Read the app's state and actions (stores, routes, API calls, forms) and list 3 to 8 tools that map to real things a user does, such as navigate, search, create, update, or toggle.
   - what context the agent needs on every question (the current page, the selected item, the user's data that is on screen).

   Propose the tool list and the system prompt to the user in a few lines before writing them. Ask only when a tool would delete or send something, or when the app's purpose is unclear.

2. **Make sure the kit is built.** If `{{KIT_DIR}}/dist` is missing or older than `src`, run `npm run build` in `{{KIT_DIR}}`.

3. **Install by local path.** From the app folder, run `npm install "{{KIT_DIR}}"`. This writes `"voice-agent": "file:../..."` into package.json.
   - The linked folder has its own copy of React, so the app must use only its own copy:
     - Vite: add `resolve: { dedupe: ['react', 'react-dom'] }`.
     - Next.js: add `transpilePackages: ['voice-agent']` and, if hooks error with "Invalid hook call", `webpack: (c) => { c.resolve.alias = { ...c.resolve.alias, react: require.resolve('react'), 'react-dom': require.resolve('react-dom') }; return c; }` (or the Turbopack `resolveAlias` equivalent).

4. **Add the server routes** (they keep the keys off the page):
   - **Vite:** in `vite.config.ts`, import `voiceAgent` from `voice-agent/vite` and add `voiceAgent()` to `plugins`.
   - **Next.js App Router:** create `app/api/voice-agent/[route]/route.ts` containing:
     ```ts
     import { voiceAgentRoute } from 'voice-agent/next';
     export const { GET, POST } = voiceAgentRoute();
     export const runtime = 'nodejs';
     ```
   - **Express / Node:** `app.use(voiceAgentMiddleware(optionsFromEnv(process.env)))` from `voice-agent/server`.
   - **Anything with web Request/Response** (Hono, Bun, Deno, Workers): `createVoiceAgentHandler(optionsFromEnv(env))`. It returns `null` for paths it does not own.
   - **Who may use them:** if the app has sign-in and others can reach it, pass `authorize: (req) => <is this request from a signed-in user>` (the plugin, route or handler options), using the app's own session check. Without it anyone can spend the keys from a script.
   - **Static hosting with no server:** skip this step. Users paste their own keys in `VoiceSettingsPanel`, which is bring-your-own-key mode.

5. **Keys.** Add these to the app's `.env.example`, with no `VITE_`/`NEXT_PUBLIC_` prefix ever:
   `OPENROUTER_API_KEY`, `DEEPGRAM_API_KEY`, and for speaking `SARVAM_API_KEY`, plus optionally `VOICE_AGENT_BUDGET_USD` and `VOICE_AGENT_TTS_CHAR_LIMIT`.
   Make sure `.env.local` and `.cache/` are in `.gitignore`. Never print, copy or commit key values. If the user wants the keys from another of their projects, tell them which file to copy. Copy it yourself only if they ask.

6. **Add the UI.** At the app root:
   ```tsx
   import 'voice-agent/styles.css';
   import { configureVoiceAgent } from 'voice-agent';
   configureVoiceAgent({ appName: '<App name>', storageKey: '<app>-voice' });
   ```
   Then render the widget once, inside whatever gives it access to the app's state and actions:
   ```tsx
   import { VoiceAgentWidget } from 'voice-agent/react';
   <VoiceAgentWidget
     title="<short name>"
     agent={{
       system: '<who the agent is, what it helps with, tone>',
       context: () => '<fresh facts: current page, selection, visible data>',
       tools,                       // AgentTool[]: { name, description, parameters (JSON Schema), run(args), label? }
       keyterms: ['<product names>', '<jargon>'],
       suggestions: [{ label: '<a thing to say>' }],
     }}
   />
   ```
   Optional props: `hotkey` (default Alt+Shift+V; pick another if the app already uses it, or `false`), `intro` / `introNote` (the first-run microphone card; add the app's privacy line to `introNote` if it has one), `showCost`, `labels={HINDI_LABELS}` for an app whose users read Hinglish. Agent options `toolBridge` and `voiceControls` are on by default; turn `toolBridge` off only if the app's own prompt already says something before slow tools. Push to talk, sound cues, Roman Hindi and the microphone are the user's own settings; don't hard-code them.
   Follow these rules for tools:
   - `run` returns a small JSON-able result or a string, and throws an `Error` with a plain message on failure.
   - Tools that change things do only what was asked. Tools that delete, send or pay set `confirm` (true, or `(args) => 'Remove X?'`), so the user is asked first. Give `undo(args, result)` to tools whose action can be taken back. Give `reply(args, result, lang)` to tools whose result can be said in a fixed sentence ("Added X.", with a Hindi version for lang 'hi'): it is then spoken at once, about a second sooner, and the model only adds what else was asked.
   - The `label` is a past-tense line shown under the answer ("Opened Settings").
   - Read current state inside `run` from a ref or the store, never from a stale closure, if the widget is rendered once.

   For a custom UI, use `useVoiceAgent(options)`. It returns `{ turns, busy, phase, heard, error, muted, on, ask, startVoice, stopVoice, setMuted, stopAnswer, agent }`, and you can compose `VoiceLive`, `FloatingVoice`, `VoiceStrip` and `VoiceChooser` from it.
   For dictation into a text box, use `<SayIt onText={...} keyterms={[...]} />`.

7. **Match the look.** Override the tokens in the app's CSS, for example `:root { --va-font: inherit; --va-speak: <brand blue>; --va-card: <surface>; }`. The full list is at the `{{KIT_DIR}}/src/react/styles/tokens.css`. For a dark theme, set `data-theme="dark"` on an ancestor or rely on `prefers-color-scheme`.

8. **Verify.**
   - Run the app's typecheck and build.
   - Start its dev server and open the page. `GET /api/voice-agent/status` should return `{chat, stt, tts}`, all true when keys are set.
   - Type a question in the widget, then try one tool by text ("add …"), and check that the app changed.
   - Voice needs a real microphone, so if you cannot test it, say so and leave it for the user.
   - Report the files changed, the tools added, and what was not verified.

## Things to keep

- The kit's providers are fixed: Deepgram (hearing: Nova-3 Multilingual by default, or Nova-3 in one language, Flux Multilingual, Flux English), OpenRouter with `deepseek/deepseek-v4.1-flash` by default (answers), and Sarvam Bulbul v4 Flash or v3 (speaking). People choose the models and voice in the widget's Settings, with prices shown. Do not add provider adapters inside the app. To change the app's default chat model, set `configureVoiceAgent({ chatModel })` **and** `VOICE_AGENT_MODELS` on the server; `VOICE_AGENT_MODELS=*` lets the server pay for any model people choose (set `VOICE_AGENT_BUDGET_USD` with it).
- Do not copy kit source into the app. Fix or extend the kit in `{{KIT_DIR}}`, rebuild it, and every app picks up the change.
- Prices and limits are in `{{KIT_DIR}}/docs/COSTS.md`. The voice is most of the cost, about USD 1.5 to 2.6 per 100 minutes of talk.
