/*
 * App-wide setup for the voice agent. Call configureVoiceAgent() once, before anything starts, when the
 * defaults do not fit (another route prefix, another storage name, your app's name for OpenRouter).
 */

export interface VoiceAgentConfig {
  /** Where the server routes live. The page calls `${apiBase}/status`, `/chat`, `/stt-token`, `/tts`. */
  apiBase: string;
  /** Shown to OpenRouter as the app name (X-Title) when the browser calls it with a pasted key. */
  appName: string;
  /** localStorage name for settings; usage is kept under `${storageKey}-usage`. */
  storageKey: string;
  /** The chat model until the user picks another in Settings. The server only passes on the models it was told to allow. */
  chatModel: string;
  /**
   * The default for how OpenRouter picks the company that runs the model (the user can change it in Settings).
   * 'throughput' (the default) measured 0.45 to 0.5 s to
   * the first words on 28 November 2026, against 0.9 to 1.5 s with no preference. 'latency' was usually as fast
   * but once took 8.5 s. false leaves it to OpenRouter.
   */
  chatRouting: { sort?: 'throughput' | 'latency' | 'price'; order?: string[]; quantizations?: string[] } | false;
  /**
   * Milliseconds of silence after which Deepgram Nova-3 ends a turn, when the user keeps the "Balanced" wait.
   * Lower answers sooner but may cut a slow speaker
   * off; words said after the cut join the same question. 300 measured 0.6 to 0.8 s from the last word to the
   * end of the turn; 450 measured 0.8 to 1.2 s.
   */
  endpointingMs: number;
  /** The Sarvam voice for users who have not picked one, e.g. 'aparna_en_companion'. Default: ishita_enhi_companion. */
  defaultVoice?: string;
  /**
   * Log how long each spoken turn took, stage by stage, to the console and show it on the voice screen.
   * Also on when localStorage has "voice-agent-debug" set to "1".
   */
  debug?: boolean;
}

/**
 * Hosts that run open models at 8-bit or better. Some OpenRouter hosts run them at 4 bits, which garbles tool
 * calls. "unknown" keeps first-party hosts (Google, OpenAI...) that do not say.
 */
export const GOOD_QUANTIZATIONS = ['fp8', 'fp16', 'bf16', 'fp32', 'unknown'];

export const DEFAULT_CHAT_MODEL = 'deepseek/deepseek-v4.1-flash';

let config: VoiceAgentConfig = {
  apiBase: '/api/voice-agent',
  appName: 'Voice agent',
  storageKey: 'voice-agent',
  chatModel: DEFAULT_CHAT_MODEL,
  chatRouting: { sort: 'throughput', quantizations: GOOD_QUANTIZATIONS },
  endpointingMs: 300,
};

export function configureVoiceAgent(patch: Partial<VoiceAgentConfig>) {
  config = { ...config, ...patch, apiBase: (patch.apiBase ?? config.apiBase).replace(/\/+$/, '') };
}

export function getConfig(): VoiceAgentConfig {
  return config;
}

/** True when turn timings should be logged and shown. */
export function voiceDebug(): boolean {
  if (config.debug) return true;
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('voice-agent-debug') === '1';
  } catch {
    return false;
  }
}

/** A server route, for example api('tts') → /api/voice-agent/tts. */
export function api(path: 'status' | 'chat' | 'stt-token' | 'live-token' | 'tts'): string {
  return `${config.apiBase}/${path}`;
}
