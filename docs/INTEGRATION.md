# Integrating voice-agent

Step-by-step setup for each host, custom route prefixes, tool design, and troubleshooting.

## 1. Vite + React

Install and build the kit, then link it into your app:

```powershell
git clone https://github.com/MithunDu404/Voice-agent.git voice-agent
cd voice-agent; npm install; npm run build
cd <your app>; npm install <path to your voice-agent clone>
```

Add `voiceAgent()` and `resolve.dedupe` in `vite.config.ts`:

```ts
import { voiceAgent } from 'voice-agent/vite';

export default defineConfig({
  plugins: [react(), voiceAgent()],
  resolve: { dedupe: ['react', 'react-dom'] },
});
```

Put your keys in `.env.local` (no `VITE_` prefix):

```env
OPENROUTER_API_KEY=...
DEEPGRAM_API_KEY=...
SARVAM_API_KEY=...
```

Mount `VoiceAgentWidget` in your app:

```tsx
import 'voice-agent/styles.css';
import { VoiceAgentWidget } from 'voice-agent/react';

<VoiceAgentWidget
  title="Helper"
  agent={{
    system: 'You help the user manage their tasks. Be brief.',
    context: () => `On screen: ${currentPage}`,
    tools: [],
  }}
/>
```

## 2. Next.js App Router

Create `app/api/voice-agent/[route]/route.ts`:

```ts
import { voiceAgentRoute } from 'voice-agent/next';

export const { GET, POST } = voiceAgentRoute();
export const runtime = 'nodejs';
```

Put your keys in `.env.local` (or your host's environment variables). In `next.config.ts` (or `next.config.mjs`), transpile the package:

```ts
const nextConfig = {
  transpilePackages: ['voice-agent'],
};
```

If you see an "Invalid hook call" error when linking the kit locally, alias `react` and `react-dom` to your app's `node_modules` in `next.config.*` (via `webpack` `config.resolve.alias` or `turbopack.resolveAlias`).

## 3. Express or Node

Mount `voiceAgentMiddleware` with `optionsFromEnv(process.env)`:

```ts
import express from 'express';
import { optionsFromEnv, voiceAgentMiddleware } from 'voice-agent/server';

const app = express();
app.use(voiceAgentMiddleware(optionsFromEnv(process.env)));
```

## 4. Any web-standard runtime

For Hono, Bun, Deno, or Vercel/Netlify functions, use `createVoiceAgentHandler`. It takes a web-standard `Request` and returns `Response | null` (`null` for any path it does not own):

```ts
import { createVoiceAgentHandler, optionsFromEnv } from 'voice-agent/server';

const handle = createVoiceAgentHandler(optionsFromEnv(process.env));

export async function fetch(req: Request): Promise<Response> {
  const res = await handle(req);
  if (res) return res;
  return new Response('Not found', { status: 404 });
}
```

## 5. Static hosting (bring your own keys)

Static sites have no server routes. On startup, `probeServer()` sees `{ chat: false, stt: false, tts: false, models: [] }`. Users can paste their own OpenRouter, Deepgram and Sarvam keys in the widget's Settings panel. Those keys stay in `localStorage` and go straight to each provider.

## 6. Non-React apps (vanilla JS)

Use `VoiceAgent` from `'voice-agent'` and listen to updates with `subscribe` and `state`:

```ts
import { configureVoiceAgent, VoiceAgent } from 'voice-agent';

configureVoiceAgent({ appName: 'My App' });

const agent = new VoiceAgent({
  system: 'Be brief.',
  context: () => `Page: ${location.pathname}`,
});

agent.subscribe(() => {
  const { turns, busy } = agent.state();
  console.log({ turns, busy });
});

agent.session.subscribe(() => {
  const { phase, heard, error } = agent.session.state();
  console.log({ phase, heard, error });
});

// Start or stop voice from a user click:
await agent.startVoice();
// Or ask in text:
await agent.ask('What is on this page?');
```

## Custom route prefix

If you mount the server routes at a path other than `/api/voice-agent`, pass matching values on both sides:

- Client (once at startup): `configureVoiceAgent({ apiBase: '/custom/voice' })`
- Server: `basePath: '/custom/voice'` in `VoiceAgentServerOptions` (passed to `voiceAgent`, `voiceAgentRoute`, `voiceAgentMiddleware`, or `createVoiceAgentHandler`).

## Writing good tools

- **Keep results small**: Return a short string or compact JSON. Large objects waste tokens and slow down the next model round.
- **Throw `Error` on failure**: Throw `new Error('Plain reason')` when a tool cannot run. The model receives the message and can explain it.
- **Add a past-tense `label`**: Provide `label: (args, result) => 'Added "..."'` so the UI shows what happened under the answer.
- **Read fresh state inside `run`**: Do not close over stale component state. Read from a store, DOM, or ref inside `run` and `context()`.

## Troubleshooting

- **`GET /api/voice-agent/status` returns `false`**: Keys are not loaded on the server. Check `.env.local` (no `VITE_` prefix) and restart your dev server after editing env files.
- **HTTP `403` on `/chat`, `/stt-token`, or `/tts`**: Cross-site requests are blocked (`allowCrossSite` is `false` by default). Make sure the page calls the same host, or set `allowCrossSite: true` only if you intend another origin to call it.
- **Microphone blocked**: The browser denied mic access (`NotAllowedError` or `SecurityError`). Serve the app over HTTPS (or `localhost`) and allow the microphone in site settings.
- **Duplicate React ("Invalid hook call")**: The linked `voice-agent` folder has its own `node_modules/react`. Add `resolve.dedupe: ['react', 'react-dom']` in Vite or alias React in Next.js.
