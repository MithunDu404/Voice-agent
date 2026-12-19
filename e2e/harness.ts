import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Browser, chromium, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { expect } from 'vitest';
import { fakeMicArgs, writeFakeMic } from './fake-mic.ts';

/*
 * The demo app on a Vite dev server with no keys, and Chromium with the generated microphone. Every outside
 * service is mocked in the browser, so the tests cost nothing and need no keys. Run `npm run build` first:
 * the demo uses the built kit.
 */

const demo = fileURLToPath(new URL('../demo/', import.meta.url));
const PROVIDERS = /(api\.)?(openrouter\.ai|sarvam\.ai|deepgram\.com|elevenlabs\.io)\//;
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

export interface Demo {
  url: string;
  browser: Browser;
  close: () => Promise<void>;
}

export async function startDemo(): Promise<Demo> {
  // No real keys reach the demo server, even if a mock below is missed: no env files (the e2e folder has none),
  // and none of the key variables from this shell.
  for (const k of ['OPENROUTER_API_KEY', 'DEEPGRAM_API_KEY', 'SARVAM_API_KEY', 'ELEVENLABS_API_KEY']) delete process.env[k];
  const server: ViteDevServer = await createServer({
    root: demo,
    configFile: `${demo}vite.config.ts`,
    envDir: fileURLToPath(new URL('.', import.meta.url)),
    logLevel: 'error',
    server: { port: 0, strictPort: false },
  });
  await server.listen();
  const url = server.resolvedUrls!.local[0];
  const status = await fetch(new URL('api/voice-agent/status', url)).then((r) => r.json());
  expect(status).toEqual({ chat: false, stt: false, live: false, tts: false, models: [] });
  const browser = await chromium.launch({ args: fakeMicArgs(writeFakeMic()) });
  return {
    url,
    browser,
    close: async () => {
      await browser.close();
      await server.close();
    },
  };
}

const sse = (chunks: object[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
const toolCall = (name: string, args: object) => ({
  choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name, arguments: JSON.stringify(args) } }] } }],
});

function pcm(seconds: number): Buffer {
  const a = new Int16Array(Math.round(24000 * seconds));
  for (let i = 0; i < a.length; i++) a[i] = Math.round(6000 * Math.sin((2 * Math.PI * 220 * i) / 24000));
  return Buffer.from(a.buffer);
}

export interface Seen {
  chat: { model: string; provider?: { sort?: string }; messages: { role: string; content: string }[] }[];
  tts: ({ text: string } & Record<string, unknown>)[];
  deepgram: string[];
  audioFrames: number;
  escaped: string[];
}

/** Mocks the kit's server routes, OpenRouter's public model list and Deepgram, and records what the page sent. */
export async function mockServices(page: Page): Promise<Seen> {
  const seen: Seen = { chat: [], tts: [], deepgram: [], audioFrames: 0, escaped: [] };
  // Registered first, so the routes below win: anything else is a mock this test lacks.
  await page.route('**/api/voice-agent/**', (route) => {
    seen.escaped.push(route.request().url());
    return route.fulfill({ status: 500, json: { error: { message: 'not mocked in the e2e test' } } });
  });
  await page.route(PROVIDERS, (route) => {
    seen.escaped.push(route.request().url());
    return route.abort();
  });
  await page.route('https://openrouter.ai/api/v1/models?supported_parameters=tools', (route) =>
    route.fulfill({ contentType: 'application/json', body: fixture('openrouter-models.json') }),
  );
  await page.route(/https:\/\/openrouter\.ai\/api\/v1\/models\/.+\/endpoints$/, (route) =>
    route.fulfill({ contentType: 'application/json', body: fixture('openrouter-endpoints.json') }),
  );
  await page.route('**/api/voice-agent/status', (route) => route.fulfill({ json: { chat: true, stt: true, tts: true, models: ['*'] } }));
  await page.route('**/api/voice-agent/stt-token', (route) => route.fulfill({ json: { token: 'e2e' } }));
  await page.route('**/api/voice-agent/chat', (route) => {
    seen.chat.push(route.request().postDataJSON());
    const first = seen.chat.length === 1;
    return route.fulfill({ contentType: 'text/event-stream', body: sse(first ? [toolCall('add_task', { title: 'call mum' })] : []) });
  });
  await page.route('**/api/voice-agent/tts', (route) => {
    seen.tts.push(route.request().postDataJSON());
    return route.fulfill({ contentType: 'audio/pcm', body: pcm(0.4) });
  });
  await page.routeWebSocket(/wss:\/\/api\.deepgram\.com\//, (ws) => {
    seen.deepgram.push(ws.url());
    const flux = ws.url().includes('/v2/listen');
    let said = false;
    ws.onMessage((m) => {
      if (typeof m === 'string') return;
      seen.audioFrames++;
      // The first real speech frames: the user said it. Nova and Flux each answer in their own words.
      if (!said && seen.audioFrames > 5) {
        said = true;
        ws.send(
          JSON.stringify(
            flux
              ? { type: 'TurnInfo', event: 'EndOfTurn', turn_index: 0, transcript: 'add call mum' }
              : { type: 'Results', is_final: true, speech_final: true, channel: { alternatives: [{ transcript: 'add call mum' }] } },
          ),
        );
      }
    });
  });
  return seen;
}

/** Talks to the demo once and waits for the task the agent adds. */
export async function talkOnce(page: Page) {
  await page.locator('.va-launch-talk').click();
  await page.getByRole('button', { name: 'Start talking' }).click();
  await expect.poll(() => page.locator('.demo-list li').allTextContents(), { timeout: 20_000 }).toContain('call mum');
}
