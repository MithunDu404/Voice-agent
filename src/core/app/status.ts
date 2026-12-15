import { api, getConfig } from './config.ts';
import { emitChange, getSettings, subscribe, type VoiceSettings } from './settings.ts';

/*
 * Where each service is reached. Each one has two ways in:
 *  - "server": the app's server holds the key (from .env), so it never reaches the page.
 *  - "key": the user pasted their own key into the settings, and the browser calls the service directly.
 * The server wins when it has a key. A static site has no server, so it works only with pasted keys.
 * Answers (OpenRouter), hearing (Deepgram) and speaking (Sarvam) are decided apart.
 *
 * The server only passes on chat models it was told to allow (VOICE_AGENT_MODELS). A model it does not allow
 * goes through the user's own key when there is one; otherwise the app's model answers instead.
 */

export type Route = 'server' | 'key' | 'none';
export interface ServerAbilities {
  chat: boolean;
  stt: boolean;
  tts: boolean;
  /** Chat models the server passes on; ['*'] for any. */
  models: string[];
  /** Talking goes to Gemini Live, which hears, answers and speaks: then chat, stt and tts aren't needed for it. */
  live?: boolean;
}
export interface Routes {
  chat: Route;
  stt: Route;
  tts: Route;
}

let known: ServerAbilities | null = null;
let probing: Promise<ServerAbilities> | null = null;
/** When the server could not be reached at all (not a plain "no"): ask again after a while instead of for good. */
let failedAt = 0;

/** Asks the server what it can do. Cached; a failed probe is retried after 15 seconds. */
export function probeServer(): Promise<ServerAbilities> {
  if (failedAt && Date.now() - failedAt > 15_000) {
    failedAt = 0;
    probing = null;
    known = null;
  }
  if (known !== null) return Promise.resolve(known);
  if (!probing) {
    probing = fetch(api('status'), { headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Partial<ServerAbilities> | null) => ({
        chat: Boolean(j?.chat),
        stt: Boolean(j?.stt),
        tts: Boolean(j?.tts),
        live: Boolean(j?.live),
        // An older server does not say: it allowed the app's default model.
        models: Array.isArray(j?.models) ? j.models.filter((m): m is string => typeof m === 'string') : [getConfig().chatModel],
      }))
      .catch(() => {
        failedAt = Date.now();
        return { chat: false, stt: false, tts: false, models: [], live: false };
      })
      .then((v) => {
        known = v;
        emitChange();
        return v;
      });
  }
  return probing;
}

/** What the server can do, or null while it has not answered yet. */
export function getServerAbilities(): ServerAbilities | null {
  return known;
}

/** True when the server holds an OpenRouter key and passes this model on. */
export function serverAllows(server: ServerAbilities | null, model: string): boolean {
  return Boolean(server?.chat && (server.models.includes('*') || server.models.includes(model)));
}

/** The model the user chose, or the app's own. */
export const chosenChatModel = (s: VoiceSettings = getSettings()) => s.chatModel || getConfig().chatModel;

export function routesFor(server: ServerAbilities | null, s: VoiceSettings): Routes {
  const model = chosenChatModel(s);
  return {
    chat: !s.enabled ? 'none' : serverAllows(server, model) ? 'server' : s.apiKey.trim() ? 'key' : server?.chat ? 'server' : 'none',
    stt: server?.stt ? 'server' : s.deepgramKey.trim() ? 'key' : 'none',
    tts: server?.tts ? 'server' : s.sarvamKey.trim() ? 'key' : 'none',
  };
}

/**
 * The model that will really answer: the chosen one, unless only the server can answer and it does not pass
 * that model on. Then the app's model, or the first one the server allows.
 */
export function usableChatModel(server: ServerAbilities | null = known, s: VoiceSettings = getSettings()): string {
  const model = chosenChatModel(s);
  if (routesFor(server, s).chat !== 'server' || serverAllows(server, model)) return model;
  const own = getConfig().chatModel;
  return serverAllows(server, own) ? own : (server?.models.find((m) => m !== '*') ?? own);
}

/** Where each service goes right now. Call after probeServer() has answered. */
export function routes(): Routes {
  return routesFor(known, getSettings());
}

/**
 * True when talking works: answers and hearing can be reached and the browser can record.
 * Speaking aloud (TTS) is optional; without a Sarvam key, answers still stream as text.
 */
export function voiceAvailable(): boolean {
  const r = routes();
  return getSettings().enabled && (known?.live || (r.chat !== 'none' && r.stt !== 'none')) && typeof AudioWorkletNode !== 'undefined';
}

export { subscribe };
