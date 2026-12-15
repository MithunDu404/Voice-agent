import { GEMINI_API, GEMINI_LIVE_WS, mintGeminiToken } from './gemini-transcribe.ts';

/*
 * Gemini Live (gemini-4-live): one WebSocket that hears the user, answers with the app's tools and speaks.
 * The page sends what only it knows (instructions, tools, a handle to resume) to {base}/live-token; the server adds
 * the model and voice, mints a one-use token locked to that setup and hands both back (a `GeminiTicket`).
 * Audio in is 16 kHz PCM (as for Gemini Transcribe Live), audio out 24 kHz PCM (as the Speaker plays).
 */

export const LIVE_MODEL = 'gemini-4-live';

export interface LiveTool {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

/** What the page sends to {base}/live-token. */
export interface LiveRequest {
  system: string;
  tools: LiveTool[];
  /** From the last session, to carry on where it was cut off. */
  handle?: string;
}

export interface LiveChoice {
  voice?: string;
  /** BCP-47, or nothing to follow the user between languages. */
  language?: string;
  thinking?: 'minimal' | 'low';
}

export interface LiveCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type LiveEvent =
  | { kind: 'ready' }
  | { kind: 'heard'; text: string; final: boolean }
  | { kind: 'said'; text: string }
  | { kind: 'audio'; data: string }
  | { kind: 'interrupted' }
  | { kind: 'done' }
  | { kind: 'tools'; calls: LiveCall[] }
  | { kind: 'cancelled'; ids: string[] }
  | { kind: 'handle'; handle: string }
  | { kind: 'leaving' }
  | { kind: 'usage'; tokens: number };

/** The setup the server locks the token to. */
export function liveSetup(req: LiveRequest, choice: LiveChoice = {}) {
  return {
    model: `models/${LIVE_MODEL}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: choice.voice || 'Zephyr' } },
        ...(choice.language ? { languageCode: choice.language } : {}),
      },
      thinkingConfig: { thinkingLevel: (choice.thinking ?? 'minimal').toUpperCase() },
    },
    systemInstruction: { parts: [{ text: req.system }] },
    ...(req.tools.length
      ? {
          tools: [
            {
              functionDeclarations: req.tools.map((t) => ({
                name: t.name,
                description: t.description,
                parametersJsonSchema: t.parameters ?? { type: 'object', properties: {} },
              })),
            },
          ],
        }
      : {}),
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    realtimeInputConfig: { automaticActivityDetection: { disabled: false }, activityHandling: 'START_OF_ACTIVITY_INTERRUPTS' },
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: req.handle ? { handle: req.handle } : {},
  };
}

/** Reads a request from the page, keeping only what can go into a setup. Null when it is not one. */
export function readLiveRequest(body: unknown): LiveRequest | null {
  const b = body as Partial<Record<keyof LiveRequest, unknown>> | null;
  if (!b || typeof b.system !== 'string' || !Array.isArray(b.tools)) return null;
  const tools = b.tools
    .filter((t): t is LiveTool => !!t && typeof t.name === 'string' && /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(t.name) && typeof t.description === 'string')
    .slice(0, 128)
    .map((t) => ({
      name: t.name,
      description: t.description.slice(0, 4000),
      ...(t.parameters && typeof t.parameters === 'object' ? { parameters: t.parameters } : {}),
    }));
  return { system: b.system.slice(0, 200_000), tools, ...(typeof b.handle === 'string' && b.handle.length < 4000 ? { handle: b.handle } : {}) };
}

export async function liveTicket(key: string, req: LiveRequest, choice: LiveChoice = {}, api = GEMINI_API) {
  const setup = liveSetup(req, choice);
  return { provider: 'gemini-live' as const, token: await mintGeminiToken(key, setup, api), url: GEMINI_LIVE_WS, setup };
}

/** Everything in one message, in the order it should be acted on. */
export function readLive(data: string | ArrayBuffer): LiveEvent[] {
  let m: {
    setupComplete?: unknown;
    goAway?: unknown;
    toolCall?: { functionCalls?: { id?: string; name?: string; args?: Record<string, unknown> }[] };
    toolCallCancellation?: { ids?: string[] };
    sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean };
    usageMetadata?: { totalTokenCount?: number };
    serverContent?: {
      interimInputTranscription?: { text?: string };
      inputTranscription?: { text?: string };
      outputTranscription?: { text?: string };
      modelTurn?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] };
      interrupted?: boolean;
      turnComplete?: boolean;
    };
  };
  try {
    m = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
  } catch {
    return [];
  }
  const out: LiveEvent[] = [];
  if (m.setupComplete) out.push({ kind: 'ready' });
  const c = m.serverContent;
  if (c?.interrupted) out.push({ kind: 'interrupted' });
  if (c?.interimInputTranscription?.text) out.push({ kind: 'heard', text: c.interimInputTranscription.text, final: false });
  if (c?.inputTranscription?.text) out.push({ kind: 'heard', text: c.inputTranscription.text, final: true });
  for (const p of c?.modelTurn?.parts ?? [])
    if (p.inlineData?.data && p.inlineData.mimeType?.startsWith('audio/')) out.push({ kind: 'audio', data: p.inlineData.data });
  if (c?.outputTranscription?.text) out.push({ kind: 'said', text: c.outputTranscription.text });
  const calls = (m.toolCall?.functionCalls ?? []).filter((f) => f.id && f.name).map((f) => ({ id: f.id!, name: f.name!, args: f.args ?? {} }));
  if (calls.length) out.push({ kind: 'tools', calls });
  if (m.toolCallCancellation?.ids?.length) out.push({ kind: 'cancelled', ids: m.toolCallCancellation.ids });
  if (c?.turnComplete) out.push({ kind: 'done' });
  const u = m.sessionResumptionUpdate;
  if (u?.resumable && u.newHandle) out.push({ kind: 'handle', handle: u.newHandle });
  if (m.usageMetadata?.totalTokenCount) out.push({ kind: 'usage', tokens: m.usageMetadata.totalTokenCount });
  if (m.goAway) out.push({ kind: 'leaving' });
  return out;
}

export const liveToolReply = (call: { id: string; name: string }, result: string) =>
  JSON.stringify({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response: { result, scheduling: 'WHEN_IDLE' } }] } });

/** Typed words, or what the app tells the model between turns (`answer` false: it waits for the next turn). */
export const liveText = (text: string, answer: boolean) =>
  JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: answer } });
