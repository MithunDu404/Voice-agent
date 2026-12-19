import { afterEach, describe, expect, it, vi } from 'vitest';
import { updateSettings } from '../core/app/settings.ts';
import { DEFAULT_VOICE, DEFAULT_VOICE_FOR } from '../core/speech/voices.ts';
import { createVoiceAgentHandler, optionsFromEnv } from './handler.ts';

const url = (p: string) => `http://localhost:5173${p}`;
const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url(p), { method: 'POST', headers: { 'content-type': 'application/json', host: 'localhost:5173', ...headers }, body: JSON.stringify(body) });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  updateSettings({ apiKey: '', deepgramKey: '', sarvamKey: '' });
});

describe('voice agent server', () => {
  const h = createVoiceAgentHandler({ openrouterKey: 'or', deepgramKey: '', sarvamKey: 'sv' });

  it('reports what it can do, and which chat models it passes on', async () => {
    const r = await h(new Request(url('/api/voice-agent/status')));
    expect(await r!.json()).toEqual({ chat: true, stt: false, live: false, tts: true, models: ['deepseek/deepseek-v4.1-flash'] });
    const none = await createVoiceAgentHandler({})(new Request(url('/api/voice-agent/status')));
    expect(await none!.json()).toEqual({ chat: false, stt: false, live: false, tts: false, models: [] });
  });

  it("leaves other paths alone, including the app's own /status", async () => {
    expect(await h(new Request(url('/status')))).toBeNull();
    expect(await h(new Request(url('/api/other/chat')))).toBeNull();
    expect(await h(new Request(url('/api/voice-agent/nope')))).toBeNull();
  });

  it('works under a sub-path and a custom base', async () => {
    expect(await h(new Request(url('/myapp/api/voice-agent/status')))).not.toBeNull();
    const custom = createVoiceAgentHandler({ basePath: '/voice/' });
    expect(await custom(new Request(url('/voice/status')))).not.toBeNull();
    expect(await custom(new Request(url('/api/voice-agent/status')))).toBeNull();
  });

  it('refuses requests from other websites', async () => {
    const a = await h(post('/api/voice-agent/chat', {}, { 'sec-fetch-site': 'cross-site' }));
    expect(a!.status).toBe(403);
    const b = await h(post('/api/voice-agent/chat', {}, { origin: 'https://evil.example' }));
    expect(b!.status).toBe(403);
  });

  it('hands out a one-use Gemini token with its address and setup when Gemini hears', async () => {
    const g = createVoiceAgentHandler({ geminiKey: 'gk', hearing: 'gemini' });
    expect((await (await g(new Request(url('/api/voice-agent/status'))))!.json()).stt).toBe(true);
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ name: 'auth_tokens/one-use' }));
    const r = await g(post('/api/voice-agent/stt-token', { keyterms: ['Kanban', 3] }));
    const got = await r!.json();
    expect(got).toMatchObject({ provider: 'gemini', token: 'auth_tokens/one-use' });
    expect(got.url).toMatch(/BidiGenerateContentConstrained$/);
    expect(got.setup.inputAudioTranscription.customVocabulary).toEqual(['Kanban']);
    const [to, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(to).toBe('https://generativelanguage.googleapis.com/v1beta/auth_tokens');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('gk');
    const sent = JSON.parse(String(init.body));
    expect(sent.uses).toBe(1);
    expect(sent.bidiGenerateContentSetup).toEqual(got.setup);
  });

  it("passes on Google's words when it refuses a token, and says when there is no key", async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: { message: 'API key not valid.' } }, { status: 400 }));
    const r = await createVoiceAgentHandler({ geminiKey: 'bad', hearing: 'gemini' })(post('/api/voice-agent/stt-token', {}));
    expect(r!.status).toBe(502);
    expect((await r!.json()).error.message).toMatch(/API key not valid/);
    const none = await createVoiceAgentHandler({ hearing: 'gemini' })(post('/api/voice-agent/stt-token', {}));
    expect((await none!.json()).error.message).toMatch(/GEMINI_API_KEY/);
  });

  it('hands out a Gemini Live token locked to the page tools and the chosen voice, only when Live talks', async () => {
    const page = { system: 'Be brief.', tools: [{ name: 'show_visual', description: 'd' }] };
    expect((await h(post('/api/voice-agent/live-token', page)))!.status).toBe(409);
    const g = createVoiceAgentHandler({ geminiKey: 'gk', talking: 'live', live: { voice: 'Kore' } });
    expect((await (await g(new Request(url('/api/voice-agent/status'))))!.json()).live).toBe(true);
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ name: 'auth_tokens/live' }));
    const got = await (await g(post('/api/voice-agent/live-token', page)))!.json();
    expect(got).toMatchObject({ provider: 'gemini-live', token: 'auth_tokens/live' });
    expect(got.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Kore');
    expect(JSON.parse(String((spy.mock.calls[0][1] as RequestInit).body)).bidiGenerateContentSetup).toEqual(got.setup);
    expect((await g(post('/api/voice-agent/live-token', { system: 3 })))!.status).toBe(400);
  });

  it('says plainly when a key is missing', async () => {
    const r = await h(post('/api/voice-agent/stt-token', {}));
    expect(r!.status).toBe(503);
    expect((await r!.json()).error.message).toMatch(/DEEPGRAM_API_KEY/);
  });

  it('only allows the listed models, and caps the answer length', async () => {
    const bad = await h(post('/api/voice-agent/chat', { model: 'openai/gpt-9', messages: [] }));
    expect(bad!.status).toBe(400);
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const ok = await h(post('/api/voice-agent/chat', { model: 'deepseek/deepseek-v4.1-flash', messages: [], max_tokens: 99999 }));
    expect(ok!.status).toBe(200);
    await ok!.text();
    const sent = JSON.parse(String((spy.mock.calls[0][1] as RequestInit).body));
    expect(sent.max_tokens).toBe(2400);
    expect((spy.mock.calls[0][1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer or' });
  });

  it("passes any model on with allowedModels ['*']", async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('data: [DONE]\n\n', { status: 200 }));
    const any = createVoiceAgentHandler({ openrouterKey: 'or', allowedModels: ['*'] });
    const r = await any(post('/api/voice-agent/chat', { model: 'google/gemini-4-neon', messages: [] }));
    expect(r!.status).toBe(200);
    await r!.text();
    expect(optionsFromEnv({ VOICE_AGENT_MODELS: '*' }).allowedModels).toEqual(['*']);
  });

  it('only speaks with its own voices and keeps text short', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array([1, 2]), { status: 200 }));
    const r = await h(post('/api/voice-agent/tts', { text: 'x'.repeat(5000), voice: 'not-a-voice' }));
    expect(r!.status).toBe(200);
    const [, init] = spy.mock.calls[0] as [string, RequestInit];
    const sent = JSON.parse(String(init.body));
    expect(sent.speaker).toBe(DEFAULT_VOICE);
    expect(sent.text.length).toBe(600);
  });

  it('reads the usual environment variables', () => {
    const o = optionsFromEnv({ OPENROUTER_API_KEY: 'a', DEEPGRAM_API_KEY: 'b', SARVAM_API_KEY: 'c', VOICE_AGENT_MODELS: 'x/y, z/w' });
    expect(o).toMatchObject({ openrouterKey: 'a', deepgramKey: 'b', sarvamKey: 'c', allowedModels: ['x/y', 'z/w'] });
  });
});

const sarvamPost = (body: unknown) =>
  new Request('http://localhost:5199/api/voice-agent/tts', {
    method: 'POST',
    headers: { 'content-type': 'application/json', host: 'localhost:5199' },
    body: JSON.stringify(body),
  });
const pcm = () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'audio/pcm' } });

describe('server /tts with Sarvam', () => {
  it("sends the chosen model, voice and sound to Sarvam's stream with the key in its header", async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(pcm());
    const h = createVoiceAgentHandler({ sarvamKey: 'sv' });
    const r = await h(
      sarvamPost({
        text: 'Hello there.',
        model: 'bulbul:v3',
        voice: 'ritu',
        speed: 1.2,
        pitch: 0.1,
        loudness: 1.5,
        expressive: 0.3,
        preprocess: true,
        lang: 'en',
      }),
    );
    expect(r!.status).toBe(200);
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.sarvam.ai/text-to-speech/stream');
    expect(init.headers).toMatchObject({ 'api-subscription-key': 'sv' });
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: 'bulbul:v3',
      speaker: 'ritu',
      language_code: 'en-IN',
      pace: 1.2,
      pitch: 0.1,
      loudness: 1.5,
      temperature: 0.3,
      enable_preprocessing: true,
    });
  });

  it("swaps a voice of the other model (or an old ElevenLabs id) for the model's first voice", async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(pcm());
    const h = createVoiceAgentHandler({ sarvamKey: 'sv' });
    await h(sarvamPost({ text: 'Hi.', model: 'bulbul:v3', voice: 'ritu_en_edtech' }));
    await h(sarvamPost({ text: 'Hi.', voice: 'OZ0L6eISlOejga3XjDFt' }));
    expect(JSON.parse(String((spy.mock.calls[0][1] as RequestInit).body)).speaker).toBe(DEFAULT_VOICE_FOR['bulbul:v3']);
    expect(JSON.parse(String((spy.mock.calls[1][1] as RequestInit).body))).toMatchObject({ model: 'bulbul:v4-flash', speaker: DEFAULT_VOICE });
  });

  it('says plainly when there is no Sarvam key', async () => {
    const r = await createVoiceAgentHandler({})(sarvamPost({ text: 'Hi.' }));
    expect(r!.status).toBe(503);
    expect((await r!.json()).error.message).toMatch(/SARVAM_API_KEY/);
  });

  it('reads SARVAM_API_KEY from the environment', () => {
    expect(optionsFromEnv({ SARVAM_API_KEY: 'x' }).sarvamKey).toBe('x');
  });

  it('reads the limits from the environment, leaves them to the defaults when unset, and refuses a bad value', () => {
    expect(optionsFromEnv({ VOICE_AGENT_BUDGET_USD: '0', VOICE_AGENT_TTS_CHAR_LIMIT: '500', VOICE_AGENT_RATE_LIMIT: '10' })).toMatchObject({
      budgetUsd: 0,
      ttsCharLimit: 500,
      maxRequestsPerMinute: 10,
    });
    expect(optionsFromEnv({}).budgetUsd).toBeUndefined();
    expect(() => optionsFromEnv({ VOICE_AGENT_BUDGET_USD: 'five' })).toThrow(/VOICE_AGENT_BUDGET_USD/);
  });

  it('refuses the paid routes when authorize says no, and leaves status open', async () => {
    const seen: string[] = [];
    const g = createVoiceAgentHandler({
      sarvamKey: 'sv',
      authorize: (req) => {
        seen.push(new URL(req.url).pathname);
        return req.headers.get('cookie') === 'session=ok';
      },
    });
    expect((await g(new Request(url('/api/voice-agent/status'))))!.status).toBe(200);
    expect((await g(post('/api/voice-agent/tts', { text: 'Hi' })))!.status).toBe(401);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array([1, 2])));
    expect((await g(post('/api/voice-agent/tts', { text: 'Hi' }, { cookie: 'session=ok' })))!.status).toBe(200);
    expect(seen).toEqual(['/api/voice-agent/tts', '/api/voice-agent/tts']);
  });

  it('caps paid requests per minute from everyone together', async () => {
    const g = createVoiceAgentHandler({ maxRequestsPerMinute: 2 });
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await g(post('/api/voice-agent/tts', { text: 'Hi' })))!.status);
    expect(codes).toEqual([503, 503, 429]);
    expect((await g(new Request(url('/api/voice-agent/status'))))!.status).toBe(200);
  });

  it('stops speaking at 100,000 characters by default', async () => {
    const g = createVoiceAgentHandler({ sarvamKey: 'sv', maxRequestsPerMinute: 0 });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Uint8Array([1])));
    const text = 'a'.repeat(500);
    let last = 0;
    for (let i = 0; i < 201; i++) last = (await g(post('/api/voice-agent/tts', { text })))!.status;
    expect(last).toBe(402);
  });
});
