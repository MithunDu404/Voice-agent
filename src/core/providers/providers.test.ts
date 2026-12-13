import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatRouting } from '../agent/chat.ts';
import { DEFAULT_SETTINGS } from '../app/settings.ts';
import { listenUrl, STT_MODELS } from './deepgram.ts';
import { answerUsd, loadChatModels, loadModelHosts, reasoningFor, toChatModel } from './openrouter.ts';

const base = { language: 'en', keyterms: ['task'], sampleRate: 16000 } as const;
const params = (u: string) => new URL(u).searchParams;

describe('Deepgram', () => {
  it('asks Nova-3 on /v1/listen, multilingual or in one language, with the pause that ends a turn', () => {
    const multi = listenUrl({ ...base, model: 'nova-3-multi', wait: 'balanced', endpointingMs: 300 });
    expect(multi.startsWith('wss://api.deepgram.com/v1/listen?')).toBe(true);
    expect(Object.fromEntries(params(multi))).toMatchObject({
      model: 'nova-3',
      language: 'multi',
      endpointing: '300',
      encoding: 'linear16',
      sample_rate: '16000',
    });
    expect(params(multi).getAll('keyterm')).toEqual(['task']);
    const one = listenUrl({ ...base, model: 'nova-3', language: 'hi', wait: 'patient', keyterms: [] });
    expect(params(one).get('language')).toBe('hi');
    expect(params(one).get('endpointing')).toBe('700');
    expect(params(one).has('keyterm')).toBe(false);
    expect(params(listenUrl({ ...base, model: 'nova-3', language: 'xx', wait: 'quick' })).get('language')).toBe('en');
  });

  it('asks Flux on /v2/listen with its own turn settings, and language hints only on the multilingual model', () => {
    const multi = listenUrl({ ...base, model: 'flux-multi', wait: 'patient' });
    expect(multi.startsWith('wss://api.deepgram.com/v2/listen?')).toBe(true);
    expect(Object.fromEntries(params(multi))).toMatchObject({ model: 'flux-general-multi', eot_threshold: '0.85', eot_timeout_ms: '8000' });
    expect(params(multi).getAll('language_hint')).toEqual(['en', 'hi']);
    // Nova's options would be refused by Flux.
    for (const k of ['language', 'endpointing', 'interim_results', 'utterance_end_ms']) expect(params(multi).has(k)).toBe(false);
    const en = listenUrl({ ...base, model: 'flux-en', wait: 'balanced' });
    expect(params(en).get('model')).toBe('flux-general-en');
    expect(params(en).has('language_hint')).toBe(false);
  });

  it('lists each model once, with a price and the Growth price below it', () => {
    expect(new Set(STT_MODELS.map((m) => m.id)).size).toBe(STT_MODELS.length);
    for (const m of STT_MODELS) expect(m.growthPerMinute).toBeLessThan(m.perMinute);
  });
});

const raw = {
  id: 'deepseek/deepseek-v4.1-flash',
  name: 'DeepSeek: DeepSeek V4.1 Flash',
  created: 1789021285,
  context_length: 1048576,
  architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
  pricing: { prompt: '0.00000012', completion: '0.00000048', input_cache_read: '0.0000000024' },
  top_provider: { max_completion_tokens: 393216 },
  supported_parameters: ['tools', 'reasoning', 'temperature'],
  is_open_weight: true,
  reasoning: { mandatory: false },
  benchmarks: { artificial_analysis: { intelligence_index: 41 } },
};

describe('OpenRouter models', () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads a model's prices per million tokens and what it can do", () => {
    const m = toChatModel(raw)!;
    expect(m).toMatchObject({ name: 'DeepSeek V4.1 Flash', maker: 'deepseek', context: 1048576, maxOutput: 393216, reasoning: true, alwaysThinks: false });
    expect(m).toMatchObject({ images: true, openWeights: true, intelligence: 41 });
    expect(m.inPerM).toBeCloseTo(0.12, 10);
    expect(m.outPerM).toBeCloseTo(0.48, 10);
    expect(m.cachedPerM).toBeCloseTo(0.0024, 10);
    expect(answerUsd(m)).toBeCloseTo((3000 * 0.12 + 150 * 0.48) / 1e6, 12);
  });

  it('leaves out models the agent cannot use: no tools, batch only, no fixed price, no text out', () => {
    expect(toChatModel({ ...raw, supported_parameters: ['temperature'] })).toBeNull();
    expect(toChatModel({ ...raw, id: `${raw.id}:batch` })).toBeNull();
    expect(toChatModel({ ...raw, pricing: { prompt: '-1', completion: '-1' } })).toBeNull();
    expect(toChatModel({ ...raw, architecture: { output_modalities: ['image'] } })).toBeNull();
  });

  it('loads the list once, keeps it in this browser, and says plainly when OpenRouter fails', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: [raw, { ...raw, id: 'x/y:batch' }] }));
    const l = await loadChatModels(true);
    expect(l.models.map((m) => m.id)).toEqual(['deepseek/deepseek-v4.1-flash']);
    expect(String(spy.mock.calls[0][0])).toContain('supported_parameters=tools');
    expect((await loadChatModels()).models).toHaveLength(1);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockResolvedValueOnce(new Response('nope', { status: 503 }));
    await expect(loadChatModels(true)).rejects.toThrow(/503/);
    vi.unstubAllGlobals();
  });

  it('lists the companies that run a model, cheapest first', async () => {
    const ep = (provider_name: string, prompt: string, quantization: string) => ({
      provider_name,
      quantization,
      pricing: { prompt, completion: prompt },
      uptime_last_30m: 99.5,
      supported_parameters: ['tools'],
    });
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ data: { endpoints: [ep('B', '0.0000002', 'fp4'), ep('A', '0.0000001', 'fp8')] } }));
    const hosts = await loadModelHosts('deepseek/deepseek-v4.1-flash');
    expect(String(spy.mock.calls[0][0])).toBe('https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash/endpoints');
    expect(hosts.map((h) => [h.name, h.quantization, h.uptime])).toEqual([
      ['A', 'fp8', 99.5],
      ['B', 'fp4', 99.5],
    ]);
  });
});

describe('thinking', () => {
  it('skips it for quick answers, or asks the least a model that always thinks accepts', () => {
    const m = toChatModel(raw)!;
    expect(reasoningFor(m, false)).toEqual({ enabled: false });
    expect(reasoningFor(m, true)).toEqual({ effort: 'medium', exclude: true });
    const always = toChatModel({ ...raw, reasoning: { mandatory: true, supported_efforts: ['xhigh', 'high', 'medium', 'low', 'minimal'] } })!;
    expect(always.alwaysThinks).toBe(true);
    expect(reasoningFor(always, false)).toEqual({ effort: 'minimal', exclude: true });
    expect(reasoningFor({ ...always, efforts: undefined }, false)).toEqual({ effort: 'low', exclude: true });
    // An unknown model (the list never loaded) is asked not to think.
    expect(reasoningFor(undefined, false)).toEqual({ enabled: false });
  });
});

describe('choosing the host', () => {
  it("sends the user's choice: a sort, and full-quality hosts only when asked", () => {
    expect(chatRouting({ ...DEFAULT_SETTINGS, chatSort: 'price', goodHostsOnly: false })).toEqual({ sort: 'price' });
    expect(chatRouting({ ...DEFAULT_SETTINGS, chatSort: 'auto', goodHostsOnly: false })).toBeUndefined();
    expect(chatRouting({ ...DEFAULT_SETTINGS, chatSort: 'throughput', goodHostsOnly: true })).toMatchObject({
      sort: 'throughput',
      quantizations: expect.arrayContaining(['fp8']),
    });
  });
});
