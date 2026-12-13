import { getConfig } from '../app/config.ts';

/*
 * OpenRouter, which writes the answers: the chat models the agent can use, read live from OpenRouter's public
 * model list (no key needed), with their prices, limits and features. Only models that can call tools are
 * listed, since the agent acts through tools.
 *
 * Prices are what OpenRouter publishes per million tokens. The list is kept in this browser for six hours.
 * API: https://openrouter.ai/docs/api-reference/list-available-models
 */

export interface ChatModelInfo {
  id: string;
  name: string;
  /** The company that made it, from the id ("deepseek" in deepseek/deepseek-v4.1-flash). */
  maker: string;
  description: string;
  /** USD per million tokens read (the prompt) and written (the answer). */
  inPerM: number;
  outPerM: number;
  /** USD per million prompt tokens read again from the host's cache, when the host offers it. */
  cachedPerM?: number;
  /** Tokens it can read at once. */
  context: number;
  /** Longest answer, in tokens, when OpenRouter says. */
  maxOutput?: number;
  /** It can think before answering (used for careful written answers). */
  reasoning: boolean;
  /** It always thinks, so even quick answers wait for it. */
  alwaysThinks: boolean;
  /** The thinking efforts it accepts, from most to least, when OpenRouter says. */
  efforts?: string[];
  images: boolean;
  openWeights: boolean;
  /** Artificial Analysis Intelligence Index, when OpenRouter lists it. Higher is more capable. */
  intelligence?: number;
  /** When it was added to OpenRouter, in seconds since 1970. */
  created: number;
  /** The date OpenRouter stops serving it, when one is set. */
  expires?: string;
}

/** A typical spoken turn, for comparing prices: the prompt with tools and recent talk, and a short answer. */
export const TYPICAL_ANSWER = { read: 3000, written: 150 };

/** USD for one typical answer. */
export function answerUsd(m: Pick<ChatModelInfo, 'inPerM' | 'outPerM'>): number {
  return (TYPICAL_ANSWER.read * m.inPerM + TYPICAL_ANSWER.written * m.outPerM) / 1e6;
}

export const isFree = (m: Pick<ChatModelInfo, 'inPerM' | 'outPerM'>) => m.inPerM === 0 && m.outPerM === 0;

interface RawModel {
  id: string;
  name: string;
  description?: string;
  created?: number;
  context_length?: number;
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  pricing?: { prompt?: string; completion?: string; input_cache_read?: string };
  top_provider?: { max_completion_tokens?: number | null };
  supported_parameters?: string[];
  is_open_weight?: boolean;
  expiration_date?: string | null;
  reasoning?: { mandatory?: boolean; supported_efforts?: string[] } | null;
  benchmarks?: { artificial_analysis?: { intelligence_index?: number | null } };
}

const perM = (v: string | undefined) => Number(v) * 1e6;

/** One model from OpenRouter's list, or null when the agent cannot use it. */
export function toChatModel(r: RawModel): ChatModelInfo | null {
  const out = r.architecture?.output_modalities ?? ['text'];
  // Batch versions only answer offline jobs; routers like openrouter/auto publish no fixed price.
  if (r.id.endsWith(':batch') || !out.includes('text') || !r.supported_parameters?.includes('tools')) return null;
  const inPerM = perM(r.pricing?.prompt);
  const outPerM = perM(r.pricing?.completion);
  if (!(inPerM >= 0) || !(outPerM >= 0)) return null;
  const cached = perM(r.pricing?.input_cache_read);
  const params = r.supported_parameters;
  const ai = r.benchmarks?.artificial_analysis?.intelligence_index;
  return {
    id: r.id,
    name: r.name.replace(/^[^:]+:\s*/, ''),
    maker: r.id.split('/')[0],
    description: r.description ?? '',
    inPerM,
    outPerM,
    ...(cached >= 0 && cached < inPerM ? { cachedPerM: cached } : {}),
    context: r.context_length ?? 0,
    ...(r.top_provider?.max_completion_tokens ? { maxOutput: r.top_provider.max_completion_tokens } : {}),
    reasoning: params.includes('reasoning') || params.includes('include_reasoning'),
    alwaysThinks: Boolean(r.reasoning?.mandatory),
    ...(r.reasoning?.supported_efforts?.length ? { efforts: r.reasoning.supported_efforts } : {}),
    images: Boolean(r.architecture?.input_modalities?.includes('image')),
    openWeights: Boolean(r.is_open_weight),
    ...(typeof ai === 'number' ? { intelligence: ai } : {}),
    created: r.created ?? 0,
    ...(r.expiration_date ? { expires: r.expiration_date } : {}),
  };
}

const MODELS_URL = 'https://openrouter.ai/api/v1/models?supported_parameters=tools';
const KEEP_MS = 6 * 60 * 60 * 1000;

export interface ModelList {
  models: ChatModelInfo[];
  /** When OpenRouter was asked, in ms since 1970. */
  fetchedAt: number;
}

let list: ModelList | null = null;
let loading: Promise<ModelList> | null = null;
const storeKey = () => `${getConfig().storageKey}-chat-models`;

function saved(anyAge = false): ModelList | null {
  try {
    const raw = localStorage.getItem(storeKey());
    const l = raw ? (JSON.parse(raw) as ModelList) : null;
    return l && Array.isArray(l.models) && (anyAge || Date.now() - l.fetchedAt < KEEP_MS) ? l : null;
  } catch {
    return null;
  }
}

/** The chat models, from this browser's copy when it is recent. `fresh` asks OpenRouter again. */
export function loadChatModels(fresh = false): Promise<ModelList> {
  if (!fresh) {
    list ??= saved();
    if (list) return Promise.resolve(list);
  }
  loading ??= fetch(MODELS_URL, { headers: { accept: 'application/json' } })
    .then(async (r) => {
      if (!r.ok) throw new Error(`OpenRouter's model list answered ${r.status}.`);
      const j = (await r.json()) as { data?: RawModel[] };
      const models = (j.data ?? []).map(toChatModel).filter((m): m is ChatModelInfo => m !== null);
      if (!models.length) throw new Error('OpenRouter sent an empty model list.');
      list = { models, fetchedAt: Date.now() };
      try {
        localStorage.setItem(storeKey(), JSON.stringify(list));
      } catch {
        // Storage full or refused: the list still works for this visit.
      }
      return list;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** The list if it is already here, without asking for it. */
export function chatModelsNow(): ModelList | null {
  list ??= saved();
  return list;
}

/** What is known about a model, from the list in memory or this browser's copy of any age. */
export function chatModelInfo(id: string): ChatModelInfo | undefined {
  return (list ?? saved(true))?.models.find((m) => m.id === id);
}

const EFFORTS_LEAST_FIRST = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/**
 * The "reasoning" request for an answer. Quick: no thinking, or for a model that always thinks, the least it
 * accepts. Careful: medium effort. The thinking itself is never sent back, only the answer.
 */
export function reasoningFor(model: ChatModelInfo | undefined, careful: boolean): Record<string, unknown> {
  if (careful) return { effort: 'medium', exclude: true };
  if (!model?.alwaysThinks) return { enabled: false };
  const least = EFFORTS_LEAST_FIRST.find((e) => e !== 'none' && model.efforts?.includes(e)) ?? 'low';
  return { effort: least, exclude: true };
}

/** One company that runs a model, as OpenRouter's endpoints list reports it. */
export interface ModelHost {
  name: string;
  /** How the model's numbers are stored: fp8, bf16... Lower (fp4, int4) can garble tool calls. */
  quantization: string;
  inPerM: number;
  outPerM: number;
  context: number;
  /** Share of requests answered in the last 30 minutes, 0 to 100, when known. */
  uptime?: number;
  tools: boolean;
}

/** The companies that run a model, cheapest first. */
export async function loadModelHosts(id: string): Promise<ModelHost[]> {
  const r = await fetch(`https://openrouter.ai/api/v1/models/${id.split('/').map(encodeURIComponent).join('/')}/endpoints`, {
    headers: { accept: 'application/json' },
  });
  if (!r.ok) throw new Error(`OpenRouter answered ${r.status} for the hosts of ${id}.`);
  const j = (await r.json()) as {
    data?: {
      endpoints?: {
        provider_name: string;
        quantization?: string | null;
        pricing?: { prompt?: string; completion?: string };
        context_length?: number;
        uptime_last_30m?: number | null;
        supported_parameters?: string[];
      }[];
    };
  };
  return (j.data?.endpoints ?? [])
    .map((e) => ({
      name: e.provider_name,
      quantization: e.quantization ?? 'unknown',
      inPerM: perM(e.pricing?.prompt),
      outPerM: perM(e.pricing?.completion),
      context: e.context_length ?? 0,
      ...(typeof e.uptime_last_30m === 'number' ? { uptime: e.uptime_last_30m } : {}),
      tools: Boolean(e.supported_parameters?.includes('tools')),
    }))
    .sort((a, b) => a.inPerM + a.outPerM - (b.inPerM + b.outPerM));
}
