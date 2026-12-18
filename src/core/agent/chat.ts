import { api, GOOD_QUANTIZATIONS, getConfig } from '../app/config.ts';
import { addChatUsage, getSettings, type VoiceSettings } from '../app/settings.ts';
import { probeServer, routes, usableChatModel } from '../app/status.ts';
import { chatModelInfo, reasoningFor } from '../providers/openrouter.ts';

/*
 * Streaming chat through OpenRouter (the model chosen in Settings; DeepSeek V4.1 Flash by default), with tool calls. It goes through the
 * app's server when that holds the key, or straight to OpenRouter with a key the user pasted in.
 */

const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; content: string; tool_call_id: string };

export interface ToolSpec {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export class AgentError extends Error {
  constructor(
    message: string,
    readonly kind: 'setup' | 'auth' | 'budget' | 'rate' | 'network' | 'server',
  ) {
    super(message);
  }
}

async function target(): Promise<{ url: string; headers: Record<string, string> }> {
  await probeServer();
  const route = routes().chat;
  if (route === 'server') return { url: api('chat'), headers: { 'content-type': 'application/json' } };
  if (route === 'key') {
    return {
      url: OPENROUTER,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${getSettings().apiKey.trim()}`, 'X-Title': getConfig().appName },
    };
  }
  throw new AgentError('The agent is not set up. Add OPENROUTER_API_KEY on the server, or an OpenRouter key in the settings.', 'setup');
}

/** How OpenRouter picks the company that runs the model: the user's choice, plus any fixed order the app set. */
export function chatRouting(s: VoiceSettings = getSettings()): Record<string, unknown> | undefined {
  const order = getConfig().chatRouting ? (getConfig().chatRouting as { order?: string[] }).order : undefined;
  const p = {
    ...(order?.length ? { order } : {}),
    ...(s.chatSort !== 'auto' ? { sort: s.chatSort } : {}),
    ...(s.goodHostsOnly ? { quantizations: GOOD_QUANTIZATIONS } : {}),
  };
  return Object.keys(p).length ? p : undefined;
}

async function failure(res: Response): Promise<AgentError> {
  let detail = '';
  try {
    const j = (await res.json()) as { error?: { message?: string } };
    detail = j.error?.message ?? '';
  } catch {
    // The body was not JSON; the status code says enough.
  }
  if (res.status === 401 || res.status === 403) return new AgentError(detail && res.status === 403 ? detail : 'OpenRouter did not accept the key.', 'auth');
  if (res.status === 402) return new AgentError(detail || 'The key has used up its credit or its spending limit.', 'budget');
  if (res.status === 429) return new AgentError('Too many requests just now. Wait a few seconds and try again.', 'rate');
  if (res.status === 404 && /endpoint/i.test(detail))
    return new AgentError(`No company runs this model the way Settings ask (${detail}). Pick another model, or turn off "Full-quality hosts only".`, 'setup');
  return new AgentError(detail ? `The model service said: ${detail}` : `The model service failed (${res.status}).`, 'server');
}

/** Longest wait for the model's first reply, quick and careful (thinking first). */
const FIRST_BYTE_MS = 12_000;
const FIRST_BYTE_CAREFUL_MS = 30_000;
/** Longest silence in the middle of a streamed answer. */
const IDLE_MS = 10_000;

export interface StreamResult {
  text: string;
  costUsd: number;
  stopped: boolean;
  /** Tools the model asked to run, in order. Empty for a plain answer. */
  toolCalls: ToolCall[];
  /** The answer hit the token limit, so its last words or its last tool call may be cut off. */
  truncated?: boolean;
  /** A tool call written as text was cut off before it ended. */
  brokenToolCall?: boolean;
}

const MARKUP = String.raw`<[|｜]\s*DSML\s*[|｜]\s*`;
const MARKUP_START = new RegExp(String.raw`${MARKUP}|<[|｜]\s*D?S?M?L?\s*$`);
const INVOKE = new RegExp(String.raw`${MARKUP}invoke\s+name="([^"]+)"\s*>([\s\S]*?)<\/[|｜]\s*DSML\s*[|｜]\s*invoke\s*>`, 'g');
const PARAM = new RegExp(
  String.raw`${MARKUP}parameter\s+name="([^"]+)"(?:\s+string="(true|false)")?\s*>([\s\S]*?)<\/[|｜]\s*DSML\s*[|｜]\s*parameter\s*>`,
  'g',
);

/** The answer without tool-call markup: what may be shown or spoken. */
export function visibleText(text: string): string {
  const m = MARKUP_START.exec(text);
  return m ? text.slice(0, m.index).trimEnd() : text;
}

/**
 * Some hosts of DeepSeek models send a tool call as DSML markup in the text instead of as a tool call
 * (most often when the call is long). Reads such calls back out of the text.
 */
export function toolCallsFromText(text: string): { text: string; calls: ToolCall[]; broken: boolean } | null {
  const m = new RegExp(MARKUP).exec(text);
  if (!m) return null;
  const markup = text.slice(m.index);
  const calls: ToolCall[] = [];
  let broken = false;
  let n = 0;
  for (const inv of markup.matchAll(INVOKE)) {
    const args: Record<string, unknown> = {};
    for (const p of inv[2].matchAll(PARAM)) {
      const raw = p[3].trim();
      if (p[2] === 'true') {
        args[p[1]] = p[3];
        continue;
      }
      try {
        args[p[1]] = JSON.parse(raw);
      } catch {
        if (p[2] === 'false') broken = true;
        args[p[1]] = p[3];
      }
    }
    calls.push({ id: `text_call_${Date.now()}_${n++}`, type: 'function', function: { name: inv[1], arguments: JSON.stringify(args) } });
  }
  const invokes = (markup.match(new RegExp(String.raw`${MARKUP}invoke\b`, 'g')) ?? []).length;
  if (invokes > calls.length || !invokes) broken = true;
  return { text: visibleText(text), calls, broken };
}

export interface StreamOptions {
  signal?: AbortSignal;
  maxTokens?: number;
  /** Let the model think first. Slower; not used for spoken answers. */
  careful?: boolean;
  tools?: ToolSpec[];
  /** none: the tools are described, as earlier calls need, but may not be called. */
  toolChoice?: 'auto' | 'none';
  temperature?: number;
  /** Gets each tool call as it grows. */
  onToolCall?: (call: ToolCall) => void;
}

/**
 * Streams a chat answer. `onText` gets the whole answer so far each time new words arrive.
 * Aborting the signal keeps what has arrived and resolves with stopped: true.
 */
export async function streamChat(messages: ChatMessage[], onText: (text: string) => void, opts: StreamOptions = {}): Promise<StreamResult> {
  const { signal, maxTokens = 700, careful = getSettings().careful, tools, toolChoice = 'auto', temperature = 0.4 } = opts;
  const { url, headers } = await target();
  const routing = chatRouting();
  const model = usableChatModel();
  // A stalled request never ends by itself: give up when nothing arrives for a while. The service sends
  // keep-alive lines while it works, so a slow model that is still working is not cut off.
  const ctrl = new AbortController();
  let timedOut = false;
  let watchdog = 0;
  const arm = (ms: number) => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, ms) as unknown as number;
  };
  const onAbort = () => ctrl.abort();
  if (signal?.aborted) ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  const tooSlow = () => new AgentError('The model took too long to answer. Try again.', 'network');
  arm(careful ? FIRST_BYTE_CAREFUL_MS : FIRST_BYTE_MS);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      signal: ctrl.signal,
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        max_tokens: careful ? maxTokens + 1200 : maxTokens,
        temperature,
        // Quick answers skip the thinking step: about twice as fast.
        reasoning: reasoningFor(chatModelInfo(model), careful),
        // Which company runs the model matters more than anything else for the wait: see config.ts.
        ...(routing ? { provider: routing } : {}),
        usage: { include: true },
        ...(tools?.length ? { tools, tool_choice: toolChoice } : {}),
      }),
    });
  } catch (e) {
    clearTimeout(watchdog);
    signal?.removeEventListener('abort', onAbort);
    if (timedOut) throw tooSlow();
    if ((e as Error).name === 'AbortError') return { text: '', costUsd: 0, stopped: true, toolCalls: [] };
    throw new AgentError('Could not reach the model service. Check your connection.', 'network');
  }
  if (!res.ok || !res.body) {
    clearTimeout(watchdog);
    signal?.removeEventListener('abort', onAbort);
    throw await failure(res);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let cost = 0;
  let stopped = false;
  let finishReason = '';
  // Tool calls arrive in pieces: the first piece has the id and name, later ones add to the arguments.
  // Some hosts leave out the index, or give every call the same one: a new id then starts a new call.
  const calls: ToolCall[] = [];
  const at = new Map<number, ToolCall>();
  let current: ToolCall | undefined;
  const callFor = (index: number | undefined, id: string | undefined): ToolCall => {
    const known = index === undefined ? current : at.get(index);
    if (known && (!id || !known.id || known.id === id)) return known;
    const made: ToolCall = { id: id ?? '', type: 'function', function: { name: '', arguments: '' } };
    calls.push(made);
    if (index !== undefined) at.set(index, made);
    return made;
  };
  try {
    for (;;) {
      arm(IDLE_MS);
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith('data:')) continue; // ": OPENROUTER PROCESSING" keep-alives
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const j = JSON.parse(data) as {
            choices?: {
              finish_reason?: string | null;
              delta?: {
                content?: string | null;
                tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
              };
            }[];
            usage?: { cost?: number };
            error?: { message?: string };
          };
          if (j.error) throw new AgentError(`The model service said: ${j.error.message ?? 'error'}`, 'server');
          for (const tc of j.choices?.[0]?.delta?.tool_calls ?? []) {
            const c = callFor(tc.index, tc.id);
            current = c;
            if (tc.id) c.id = tc.id;
            if (tc.function?.name) c.function.name += tc.function.name;
            if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
            if (c.function.name) opts.onToolCall?.(c);
          }
          const piece = j.choices?.[0]?.delta?.content;
          if (piece) {
            text += piece;
            onText(visibleText(text));
          }
          const reason = j.choices?.[0]?.finish_reason;
          if (reason) finishReason = reason;
          if (j.usage?.cost !== undefined) cost = j.usage.cost;
        } catch (e) {
          if (e instanceof AgentError) throw e;
          // A partial JSON line; the rest arrives with the next chunk.
        }
      }
    }
  } catch (e) {
    if (timedOut) {
      // Words already shown stay; with none, it is an error the user can retry.
      if (!text && !calls.length) throw tooSlow();
      stopped = true;
    } else if ((e as Error).name === 'AbortError') stopped = true;
    else throw e;
  } finally {
    clearTimeout(watchdog);
    signal?.removeEventListener('abort', onAbort);
    addChatUsage(cost);
  }
  const toolCalls = calls.filter((c) => c.function.name).map((c, i) => (c.id ? c : { ...c, id: `call_${Date.now()}_${i}` }));
  const truncated = finishReason === 'length';
  const fromText = toolCallsFromText(text);
  if (fromText) {
    return {
      text: fromText.text,
      costUsd: cost,
      stopped,
      toolCalls: [...toolCalls, ...fromText.calls],
      truncated,
      brokenToolCall: fromText.broken || truncated,
    };
  }
  return { text, costUsd: cost, stopped, toolCalls, truncated, brokenToolCall: truncated && toolCalls.length > 0 };
}
