import { DEFAULT_CHAT_MODEL } from '../core/app/config.ts';
import { type LiveChoice, liveTicket, readLiveRequest } from '../core/providers/gemini-live.ts';
import { GEMINI_LIVE_WS, mintGeminiToken, transcribeSetup } from '../core/providers/gemini-transcribe.ts';
import { SARVAM_STREAM_URL, sarvamBody, type VoiceShape } from '../core/providers/sarvam.ts';
import { sampleParts } from '../core/speech/tts.ts';
import { currentVoice, DEFAULT_TTS_MODEL, isTtsModel, TTS_MAX_CHARS } from '../core/speech/voices.ts';

/*
 * The server side of the voice agent: four routes that hold the API keys, so they never reach the page.
 *  - GET  {base}/status     what this server can do: { chat, stt, tts, models }.
 *  - POST {base}/chat       OpenRouter chat, streamed through. Only the allowed models, answers capped.
 *  - POST {base}/stt-token  a Deepgram token that lives 60 seconds, enough to open one listening connection.
 *                           The page then streams the microphone straight to Deepgram, with no hop through here.
 *                           With `hearing: 'gemini'`, a one-use Gemini Transcribe Live token with its address and setup.
 *  - POST {base}/live-token the same for Gemini Live, which hears, answers and speaks, with `talking: 'live'`.
 *                           The page sends its instructions and tools; the voice comes from `live`.
 *  - POST {base}/tts        one sentence in, audio out from Sarvam (Bulbul), streamed through as raw 24 kHz PCM.
 *
 * Written against the web-standard Request and Response, so the same handler runs in Next.js route handlers,
 * Vercel or Netlify functions, Hono, Bun, Deno, and Node (see node.ts for Express, Connect and Vite).
 */

export interface VoiceAgentServerOptions {
  /** The route prefix. Must match configureVoiceAgent({ apiBase }) on the page. Default /api/voice-agent. */
  basePath?: string;
  openrouterKey?: string;
  deepgramKey?: string;
  /** For the voice (Sarvam Bulbul). */
  sarvamKey?: string;
  /** A Google AI Studio key, for hearing with Gemini Transcribe Live. */
  geminiKey?: string;
  /** Who hears the user. Default deepgram. */
  hearing?: 'deepgram' | 'gemini';
  /** 'live': spoken conversations go to Gemini Live (needs geminiKey). Default separate: hear, answer, speak. */
  talking?: 'separate' | 'live';
  /** Gemini Live's voice, language and thinking. */
  live?: LiveChoice;
  /**
   * Chat models the page may ask for. Default: DeepSeek V4.1 Flash only. ['*'] passes any model on: users
   * then choose freely in Settings, on your key, so set budgetUsd too.
   */
  allowedModels?: string[];
  /** Largest answer allowed, in tokens. Default 2,400. */
  maxTokens?: number;
  /** Stop answering after this much OpenRouter spend in one server run (USD). Default 5; 0 = no cap. */
  budgetUsd?: number;
  /** Stop speaking after this many characters in one server run. Default 100,000; 0 = no cap. */
  ttsCharLimit?: number;
  /**
   * Who may use the paid routes (chat, stt-token, live-token, tts). Gets the request, so it can check your app's
   * session cookie or header; return false to refuse with 401. Without it, anyone who can reach the server can
   * spend your keys, from a script as well as a browser: set it on any site others can reach.
   */
  authorize?: (req: Request) => boolean | Promise<boolean>;
  /** Most paid requests per minute, from everyone together. Default 120; 0 = no cap. */
  maxRequestsPerMinute?: number;
  /** A folder to save short voice samples in (the play buttons), so each is paid for once. Node only. */
  sampleDir?: string;
  /** Sent to OpenRouter as the app name. */
  appName?: string;
  /** Let other websites call these routes. Off by default: another page could spend your keys. */
  allowCrossSite?: boolean;
}

function envNumber(env: Record<string, string | undefined>, name: string): number | undefined {
  const v = env[name]?.trim();
  if (!v) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number of 0 or more, not "${v}".`);
  return n;
}

/** Reads the usual environment variables. Pass process.env, or Vite's loadEnv() result. */
export function optionsFromEnv(env: Record<string, string | undefined>): VoiceAgentServerOptions {
  return {
    openrouterKey: env.OPENROUTER_API_KEY,
    deepgramKey: env.DEEPGRAM_API_KEY,
    sarvamKey: env.SARVAM_API_KEY,
    geminiKey: env.GEMINI_API_KEY,
    hearing: env.VOICE_AGENT_HEARING === 'gemini' ? 'gemini' : 'deepgram',
    talking: env.VOICE_AGENT_TALKING === 'live' ? 'live' : 'separate',
    budgetUsd: envNumber(env, 'VOICE_AGENT_BUDGET_USD'),
    ttsCharLimit: envNumber(env, 'VOICE_AGENT_TTS_CHAR_LIMIT'),
    maxRequestsPerMinute: envNumber(env, 'VOICE_AGENT_RATE_LIMIT'),
    allowedModels: env.VOICE_AGENT_MODELS
      ? env.VOICE_AGENT_MODELS.split(',')
          .map((m) => m.trim())
          .filter(Boolean)
      : undefined,
  };
}

const MAX_BODY = 96 * 1024;
/** Only short texts are kept: the samples, never whole answers. */
const KEEP_MAX = 240;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const fail = (status: number, message: string) => json(status, { error: { message } });

/*
 * True for a request sent by another website open in the same browser. A page elsewhere can post plain text
 * to this server without asking first, and the server would add the keys and spend them. Browsers mark where
 * a request comes from (Origin, Sec-Fetch-Site), so those requests are refused.
 */
function crossSite(req: Request): boolean {
  const site = req.headers.get('sec-fetch-site');
  if (site === 'cross-site' || site === 'same-site') return true;
  const origin = req.headers.get('origin');
  if (!origin) return false;
  try {
    const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host;
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

async function readJson<T>(req: Request, most = MAX_BODY): Promise<T | null> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > most) return null;
  const text = await req.text().catch(() => '');
  if (!text || text.length > most) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function sha(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Node's fs, loaded only when sample saving is on, so the handler also runs where there is no file system. */
const fs = () => import('node:fs/promises');
const path = () => import('node:path');

export type VoiceAgentHandler = (req: Request) => Promise<Response | null>;

/**
 * Makes the handler. It answers the four routes under any prefix (it looks at the end of the path) and
 * returns null for anything else, so a middleware can pass the request on.
 */
export function createVoiceAgentHandler(opts: VoiceAgentServerOptions): VoiceAgentHandler {
  const orKey = opts.openrouterKey?.trim() ?? '';
  const dgKey = opts.deepgramKey?.trim() ?? '';
  const svKey = opts.sarvamKey?.trim() ?? '';
  const allowed = new Set(opts.allowedModels?.length ? opts.allowedModels : [DEFAULT_CHAT_MODEL]);
  const maxTokens = opts.maxTokens ?? 2400;
  const base = (opts.basePath ?? '/api/voice-agent').replace(/\/+$/, '');
  const budgetUsd = opts.budgetUsd ?? 5;
  const ttsCharLimit = opts.ttsCharLimit ?? 100_000;
  const perMinute = opts.maxRequestsPerMinute ?? 120;
  let spent = 0;
  let chars = 0;
  let recent: number[] = [];

  function tooMany(): boolean {
    if (!perMinute) return false;
    const now = Date.now();
    recent = recent.filter((t) => now - t < 60_000);
    if (recent.length >= perMinute) return true;
    recent.push(now);
    return false;
  }

  async function chat(req: Request): Promise<Response> {
    if (!orKey) return fail(503, 'No OPENROUTER_API_KEY on the server.');
    if (budgetUsd && spent >= budgetUsd) return fail(402, 'This server reached its AI budget.');
    const body = await readJson<Record<string, unknown>>(req);
    if (!body) return fail(400, 'Bad request body.');
    if (typeof body.model !== 'string' || !(allowed.has('*') || allowed.has(body.model))) return fail(400, 'Model not allowed.');
    body.max_tokens = Math.max(1, Math.min(Number(body.max_tokens) || 700, maxTokens));
    body.usage = { include: true };
    const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: req.signal,
      headers: { authorization: `Bearer ${orKey}`, 'content-type': 'application/json', 'X-Title': opts.appName ?? 'Voice agent' },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (!upstream) return fail(502, 'Could not reach OpenRouter.');
    if (!upstream.body) return new Response(null, { status: upstream.status });
    // Pass the stream through as it arrives, and read the cost from the last chunk to keep a running total.
    const decoder = new TextDecoder();
    let tail = '';
    const tap = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, c) {
        c.enqueue(chunk);
        tail = (tail + decoder.decode(chunk, { stream: true })).slice(-4000);
      },
      flush() {
        const m = tail.match(/"cost":\s*([0-9.eE-]+)/g);
        if (m) spent += Number(m[m.length - 1].split(':')[1]) || 0;
      },
    });
    return new Response(upstream.body.pipeThrough(tap), {
      status: upstream.status,
      headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' },
    });
  }

  async function sttToken(req: Request): Promise<Response> {
    if (opts.hearing === 'gemini') {
      if (!opts.geminiKey) return fail(503, 'No GEMINI_API_KEY on the server.');
      const body = (await readJson<{ keyterms?: unknown }>(req)) ?? {};
      const keyterms = Array.isArray(body.keyterms) ? body.keyterms.filter((k): k is string => typeof k === 'string').slice(0, 100) : [];
      const setup = transcribeSetup(keyterms);
      try {
        return json(200, { provider: 'gemini', token: await mintGeminiToken(opts.geminiKey, setup), url: GEMINI_LIVE_WS, setup });
      } catch (e) {
        return fail(502, (e as Error).message);
      }
    }
    if (!dgKey) return fail(503, 'No DEEPGRAM_API_KEY on the server.');
    // A voice conversation is starting: open the connections to the speech and answer services now, so the
    // first reply does not also pay for the TLS handshakes (about half a second).
    const warmFailed = (e: unknown) => console.warn('[voice-agent] warming up a connection failed:', e);
    if (svKey) void fetch('https://api.sarvam.ai/', { method: 'HEAD' }).catch(warmFailed);
    void fetch('https://openrouter.ai/api/v1/models?limit=1', { method: 'HEAD' }).catch(warmFailed);
    const r = await fetch('https://api.deepgram.com/v1/auth/grant', {
      method: 'POST',
      headers: { authorization: `Token ${dgKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl_seconds: 60 }),
    }).catch(() => null);
    if (!r?.ok) return fail(502, `Deepgram refused a token (${r?.status ?? 'no answer'}).`);
    const j = (await r.json()) as { access_token: string; expires_in: number };
    return json(200, { token: j.access_token, expiresIn: j.expires_in });
  }

  async function liveToken(req: Request): Promise<Response> {
    if (opts.talking !== 'live') return fail(409, 'Talking is not set to Gemini Live.');
    if (!opts.geminiKey) return fail(503, 'No GEMINI_API_KEY on the server.');
    const page = readLiveRequest(await readJson<unknown>(req, 1024 * 1024));
    if (!page) return fail(400, 'Bad request body.');
    try {
      return json(200, await liveTicket(opts.geminiKey, page, opts.live));
    } catch (e) {
      return fail(502, (e as Error).message);
    }
  }

  async function tts(req: Request): Promise<Response> {
    const body = await readJson<Record<string, unknown>>(req);
    if (!body) return fail(400, 'Bad request body.');
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, TTS_MAX_CHARS) : '';
    if (!text) return fail(400, 'No text.');
    if (!svKey) return fail(503, 'No SARVAM_API_KEY on the server.');
    const model = isTtsModel(body.model) ? body.model : DEFAULT_TTS_MODEL;
    // Only the kit's own voices for that model; anything else is the model's first voice.
    const voice = currentVoice(typeof body.voice === 'string' ? body.voice : undefined, model);
    const num = (v: unknown, normal: number) => (typeof v === 'number' && Number.isFinite(v) ? v : normal);
    // Clamped to Sarvam's ranges in sarvamBody().
    const shape: VoiceShape = {
      speed: num(body.speed, 1),
      pitch: num(body.pitch, 0),
      loudness: num(body.loudness, 1),
      expressive: num(body.expressive, 0.6),
      preprocess: body.preprocess === true,
    };
    const lang = body.lang === 'hi' || body.lang === 'en' ? body.lang : undefined;
    const sent = sarvamBody(text, model, voice, shape, lang);

    // A saved sample: play it from disk. Everything that changes the sound is part of its name.
    const keep = Boolean(opts.sampleDir) && body.keep === true && text.length <= KEEP_MAX;
    const file = keep
      ? (await path()).join(
          opts.sampleDir!,
          `${(await sha(JSON.stringify(sampleParts({ text, model, voice, lang, speed: sent.pace, pitch: sent.pitch, loudness: sent.loudness, expressive: sent.temperature, preprocess: sent.enable_preprocessing })))).slice(0, 32)}.pcm`,
        )
      : '';
    if (file) {
      const saved = await (await fs()).readFile(file).catch(() => null);
      if (saved?.length)
        return new Response(new Uint8Array(saved), {
          status: 200,
          headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-voice-saved': '1' },
        });
    }

    if (ttsCharLimit && chars + text.length > ttsCharLimit) return fail(402, 'This server reached its speech limit.');
    chars += text.length;
    // The page stopped listening: stop paying for the rest. A sample being saved is the exception, since
    // the provider bills it anyway: it is finished and saved, so the next play is free.
    const ctrl = new AbortController();
    if (!file) req.signal?.addEventListener('abort', () => ctrl.abort());
    const upstream = await fetch(SARVAM_STREAM_URL, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'api-subscription-key': svKey, 'content-type': 'application/json' },
      body: JSON.stringify(sent),
    }).catch(() => null);
    if (!upstream) {
      chars -= text.length;
      return fail(502, 'Could not reach Sarvam.');
    }
    if (!upstream.ok || !upstream.body) {
      // A refused request is not billed, so it does not count towards the limit either.
      chars -= text.length;
      const detail = await upstream.text().catch(() => '');
      return fail(upstream.status, `Sarvam said ${upstream.status}: ${detail.slice(0, 200)}`);
    }
    const headers = { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' };
    if (!file) return new Response(upstream.body, { status: 200, headers });

    // Save the sample only when all of it arrived. Written to a temporary name first, so a half file is never played.
    const [play, save] = upstream.body.tee();
    void new Response(save)
      .arrayBuffer()
      .then(async (buf) => {
        if (!buf.byteLength) return;
        const f = await fs();
        // Unique per request: two people asking for the same new sample at once must not write one file together.
        const tmp = `${file}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
        await f.mkdir(opts.sampleDir!, { recursive: true });
        await f.writeFile(tmp, new Uint8Array(buf));
        await f.rename(tmp, file);
      })
      .catch((e) => console.error('[voice-agent] could not save a voice sample:', e));
    return new Response(play, { status: 200, headers });
  }

  return async (req) => {
    const p = new URL(req.url, 'http://local').pathname.replace(/\/+$/, '');
    // Must end with the base path and a route, so a site-wide middleware leaves the app's own /status alone.
    // endsWith, not equality, so it also works when the app is served under a sub-path.
    if (!p.slice(0, p.lastIndexOf('/')).endsWith(base)) return null;
    const route = p.split('/').pop();
    if (route !== 'status' && route !== 'chat' && route !== 'stt-token' && route !== 'live-token' && route !== 'tts') return null;
    const live = opts.talking === 'live';
    if (route === 'status')
      return json(200, {
        chat: Boolean(orKey),
        stt: Boolean(opts.hearing === 'gemini' ? opts.geminiKey : dgKey),
        live,
        tts: Boolean(svKey),
        models: orKey ? [...allowed] : [],
      });
    if (!opts.allowCrossSite && crossSite(req)) return fail(403, 'Requests from other sites are not allowed.');
    if (req.method !== 'POST') return fail(405, 'POST only.');
    if (opts.authorize && !(await opts.authorize(req))) return fail(401, 'Not signed in.');
    if (tooMany()) return fail(429, 'Too many requests: try again in a minute.');
    if (route === 'chat') return chat(req);
    if (route === 'stt-token') return sttToken(req);
    if (route === 'live-token') return liveToken(req);
    return tts(req);
  };
}
