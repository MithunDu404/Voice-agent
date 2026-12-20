import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BrowserContextOptions, Page, WebSocketRoute } from 'playwright';
import { afterAll, beforeAll, it } from 'vitest';
import { type Demo, startDemo } from './harness.ts';

/*
 * Makes the README's pictures in docs/media from the demo app: `npm run media` (ffmpeg on PATH for the GIF).
 * Every outside service is mocked as in the e2e tests, so it needs no keys and costs nothing.
 */

const OUT = fileURLToPath(new URL('../docs/media/', import.meta.url));
const VIDEO = fileURLToPath(new URL('../.cache/media-video/', import.meta.url));
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const sse = (chunks: object[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
const words = (t: string) => t.split(/(?<= )/).map((w) => ({ choices: [{ delta: { content: w } }] }));
let calls = 0;
const tool = (name: string, args: object) => ({
  choices: [{ delta: { tool_calls: [{ index: 0, id: `call${calls++}`, function: { name, arguments: JSON.stringify(args) } }] } }],
});

/** A voice-like sound, so the speaking visual moves. Its length follows the text. */
function pcm(seconds: number): Buffer {
  const a = new Int16Array(Math.round(24000 * seconds));
  for (let i = 0; i < a.length; i++) {
    const t = i / 24000;
    a[i] = Math.round(5000 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 3.5 * t)) * Math.sin(2 * Math.PI * 190 * t));
  }
  return Buffer.from(a.buffer);
}

/** What the model does for each thing the user says. */
const SCRIPT: { when: RegExp; call?: [string, object]; say?: string }[] = [
  { when: /call mum/i, call: ['add_task', { title: 'Call mum tomorrow' }] },
  { when: /dark/i, call: ['set_theme', { theme: 'dark' }], say: 'Done, the page is dark now.' },
  { when: /what is left/i, say: 'Three left: reply to the design review, book the train tickets and call mum tomorrow.' },
  { when: /बचा/, say: 'दो काम बचे हैं: डिज़ाइन रिव्यू का जवाब देना और ट्रेन के टिकट बुक करना।' },
  { when: /plants/i, call: ['remove_task', { id: 3 }] },
];

let deepgram: WebSocketRoute | null = null;

async function mock(page: Page) {
  await page.route(/(openrouter\.ai|sarvam\.ai|deepgram\.com)\//, (r) => r.abort());
  await page.route('https://openrouter.ai/api/v1/models?supported_parameters=tools', (r) =>
    r.fulfill({ contentType: 'application/json', body: fixture('openrouter-models.json') }),
  );
  await page.route(/https:\/\/openrouter\.ai\/api\/v1\/models\/.+\/endpoints$/, (r) =>
    r.fulfill({ contentType: 'application/json', body: fixture('openrouter-endpoints.json') }),
  );
  await page.route('**/api/voice-agent/status', (r) => r.fulfill({ json: { chat: true, stt: true, live: false, tts: true, models: ['*'] } }));
  await page.route('**/api/voice-agent/stt-token', (r) => r.fulfill({ json: { token: 'media' } }));
  await page.route('**/api/voice-agent/chat', async (r) => {
    const { messages } = r.request().postDataJSON() as { messages: { role: string; content: string }[] };
    const lastUser = messages.findLastIndex((m) => m.role === 'user');
    const step = SCRIPT.find((s) => s.when.test(messages[lastUser]?.content ?? ''));
    const toolRan = messages.slice(lastUser).some((m) => m.role === 'tool');
    await new Promise((res) => setTimeout(res, 450));
    if (!step) return r.fulfill({ contentType: 'text/event-stream', body: sse(words('Sure.')) });
    if (step.call && !toolRan) return r.fulfill({ contentType: 'text/event-stream', body: sse([tool(...step.call)]) });
    return r.fulfill({ contentType: 'text/event-stream', body: sse(step.say ? words(step.say) : []) });
  });
  await page.route('**/api/voice-agent/tts', (r) => {
    const { text } = r.request().postDataJSON() as { text: string };
    return r.fulfill({ contentType: 'audio/pcm', body: pcm(Math.min(3.2, 0.5 + text.length / 22)) });
  });
  await page.routeWebSocket(/wss:\/\/api\.deepgram\.com\//, (ws) => {
    deepgram = ws;
    ws.onMessage(() => {});
  });
}

const phase = (page: Page, re: RegExp, timeout = 15_000) =>
  page.waitForFunction((src) => new RegExp(src).test(document.querySelector('.va-root')?.textContent ?? ''), re.source, { timeout });

/** The user says `text`: captions word by word, then the end of the turn. */
async function say(page: Page, text: string) {
  await phase(page, /Listening/);
  await page.waitForTimeout(900);
  const parts = text.split(' ');
  for (let i = 1; i <= parts.length; i++) {
    const last = i === parts.length;
    deepgram!.send(
      JSON.stringify({ type: 'Results', is_final: last, speech_final: last, channel: { alternatives: [{ transcript: parts.slice(0, i).join(' ') }] } }),
    );
    await page.waitForTimeout(280);
  }
}

/** The demo turns debug mode on; its timing line is not part of the product. */
const hideDebug = (page: Page) => page.addStyleTag({ content: '.va-debug { display: none !important; }' });

async function open(opts: BrowserContextOptions, settings = false) {
  const context = await demo.browser.newContext({ viewport: { width: 960, height: 600 }, ...opts });
  const page = await context.newPage();
  await mock(page);
  await page.goto(demo.url);
  await hideDebug(page);
  if (settings) await page.getByRole('button', { name: 'Voice settings' }).click();
  return { context, page };
}

async function startTalking(page: Page) {
  await page.locator('.va-launch-talk').click();
  await page.getByRole('button', { name: 'Start talking' }).click();
  await page.getByRole('button', { name: 'Open the voice view' }).click();
}

const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}${name}.png` });

let demo: Demo;
beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  demo = await startDemo();
});
afterAll(async () => demo?.close());

it('records a conversation for the hero GIF', async () => {
  const { context, page } = await open({ colorScheme: 'light', recordVideo: { dir: VIDEO, size: { width: 960, height: 600 } } });
  await page.waitForTimeout(1200);
  await startTalking(page);
  await say(page, 'add call mum tomorrow');
  await say(page, 'switch to dark mode');
  await say(page, 'what is left');
  await phase(page, /Speaking/);
  await phase(page, /Listening/);
  await page.waitForTimeout(1500);
  await context.close();
  const palette =
    'fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle';
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', '1', '-i', await page.video()!.path(), '-vf', palette, '-loop', '0', `${OUT}demo.gif`]);
});

it('takes the screenshots', async () => {
  const hi = { deviceScaleFactor: 2 };

  let { context, page } = await open({ ...hi, colorScheme: 'light' });
  await startTalking(page);
  await say(page, 'add call mum tomorrow');
  await phase(page, /Speaking/);
  await page.waitForTimeout(900);
  await shot(page, 'live-tool');
  await say(page, 'remove water the plants');
  await page.locator('.va-confirm').waitFor();
  await page.waitForTimeout(600);
  await shot(page, 'confirm');
  await context.close();

  ({ context, page } = await open({ ...hi, colorScheme: 'dark' }));
  await startTalking(page);
  await say(page, 'क्या बचा है');
  await phase(page, /Speaking/);
  await page.waitForTimeout(1500);
  await shot(page, 'hindi-dark');
  await context.close();

  ({ context, page } = await open({ ...hi, colorScheme: 'light', viewport: { width: 960, height: 760 } }, true));
  await page.locator('.va-service').nth(0).waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}settings.png`, clip: { x: 160, y: 115, width: 640, height: 420 } });
  await page.locator('.va-service').nth(0).click();
  await page.locator('.va-model-row', { hasText: 'Gemini 4 Neon' }).getByLabel('Compare').check();
  await page.locator('.va-model-row', { hasText: 'Claude Haiku 5.5' }).getByLabel('Compare').check();
  await page.locator('.va-table-compare').scrollIntoViewIfNeeded();
  await page.locator('.va-table-compare').screenshot({ path: `${OUT}compare.png` });
  await page.getByRole('button', { name: 'All settings' }).click();
  await page.locator('.va-service').nth(2).click();
  await page.locator('.va-chooser-hint').first().waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}voices.png`, clip: { x: 160, y: 120, width: 640, height: 540 } });
  await context.close();
});

it('draws the social preview card', async () => {
  const shotUrl = `data:image/png;base64,${readFileSync(`${OUT}live-tool.png`).toString('base64')}`;
  const context = await demo.browser.newContext({ viewport: { width: 1280, height: 640 } });
  const page = await context.newPage();
  await page.setContent(`<!doctype html><html><body style="margin:0;width:1280px;height:640px;display:flex;align-items:center;gap:48px;padding:0 0 0 72px;box-sizing:border-box;background:#f6f5f2;font-family:'Segoe UI',system-ui,sans-serif;color:#15171c;overflow:hidden">
    <div style="flex:0 0 470px">
      <div style="font-size:22px;font-weight:600;color:#2563eb;letter-spacing:.02em">voice-agent</div>
      <h1 style="font-size:56px;line-height:1.05;margin:14px 0 22px;font-weight:750">Talk to your web app.</h1>
      <p style="font-size:24px;line-height:1.4;margin:0;color:#4b5060">A drop-in voice agent that uses your app's own tools. Interruptible, English and Hindi, cost-aware.</p>
      <p style="font-size:19px;margin:28px 0 0;color:#6b7080">TypeScript · React · zero dependencies</p>
    </div>
    <img src="${shotUrl}" style="width:660px;border-radius:18px;box-shadow:0 24px 60px rgba(20,25,40,.18)">
  </body></html>`);
  await page.screenshot({ path: `${OUT}social.png` });
  await context.close();
});
