import { DEFAULT_STT_MODEL, NOVA_LANGUAGES, STT_MODELS, type SttModelId, TURN_WAIT, type TurnWait } from '../providers/deepgram.ts';
import {
  clampExpressive,
  clampLoudness,
  clampPitch,
  clampSpeed,
  currentVoice,
  DEFAULT_TTS_MODEL,
  DEFAULT_VOICE,
  findVoice,
  isTtsModel,
  type TtsModel,
} from '../speech/voices.ts';
import { getConfig } from './config.ts';

/*
 * The user's voice-agent settings and what they have spent, kept in this browser. Framework-free: React
 * reads them with useVoiceSettings() and useVoiceUsage() (react/hooks.ts), anything else with subscribe().
 * Keys pasted here stay in this browser only and are never sent anywhere but their own service.
 */

/** How OpenRouter picks the company that runs the model: fastest output, quickest start, cheapest, or its own choice. */
export type ChatSort = 'throughput' | 'latency' | 'price' | 'auto';

export interface VoiceSettings {
  /** The user can switch the whole agent off. */
  enabled: boolean;
  /** An OpenRouter key the user pasted in. Empty when the server holds the key. */
  apiKey: string;
  /** A Deepgram key the user pasted in, for hearing speech. Empty when the server has one. */
  deepgramKey: string;
  /** A Sarvam key the user pasted in, for the voice. Empty when the server has one. */
  sarvamKey: string;

  /** The OpenRouter model, or '' for the app's own (configureVoiceAgent({ chatModel })). */
  chatModel: string;
  /** Careful: the model thinks first, slower and a little dearer. Spoken answers are always quick. */
  careful: boolean;
  chatSort: ChatSort;
  /** Skip hosts that run the model at 4 bits, which garbles tool calls. */
  goodHostsOnly: boolean;

  /** The Deepgram model. */
  sttModel: SttModelId;
  /** The language, for "Nova-3, one language". */
  sttLanguage: string;
  /** How long to wait before deciding the user has finished. */
  turnWait: TurnWait;
  /** Send the app's key terms (names, jargon) so Deepgram expects them. A small extra charge. */
  keyterms: boolean;

  /** The Sarvam model. */
  ttsModel: TtsModel;
  /** The voice, one of VOICES for ttsModel. */
  voice: string;
  /** A second voice for answers written in Hindi, or '' to use the main voice for both. */
  voiceHindi: string;
  /** 0.5 to 2; 1 is normal. */
  voiceSpeed: number;
  /** -0.5 to 0.5; 0 is the voice's own. */
  voicePitch: number;
  /** 0.5 to 2; 1 is the voice's own. */
  voiceLoudness: number;
  /** 0.01 to 1; 0.6 is Sarvam's default. Higher varies more between sentences. */
  voiceExpressive: number;
  /** Sarvam rewrites numbers and English words the way people say them before speaking. */
  ttsPreprocess: boolean;

  /** Soft sounds when the microphone opens, when a turn ends and when voice stops. */
  earcons: boolean;
  /** Hold Space (or the talk button) to talk, instead of an open microphone. For noisy rooms and screen readers. */
  pushToTalk: boolean;
  /** Show Hindi in Roman letters in captions and chat ("aap kaise hain"). Speech is not affected. */
  romanHindi: boolean;
  /** The microphone to use (a deviceId), or '' for the browser's default. */
  micId: string;
  /** Speaking while the agent talks stops it. Off for loud rooms: then only the Stop button (or push-to-talk) does. */
  bargeIn: boolean;
}

export interface VoiceUsage {
  requests: number;
  /** What OpenRouter reported for this browser, in USD. */
  costUsd: number;
  since: string;
  /** Seconds of microphone audio sent to Deepgram. */
  sttSeconds: number;
  /** Their cost at the model's price when they were sent (USD). */
  sttUsd: number;
  /** Characters sent to Sarvam to be spoken. */
  ttsChars: number;
  ttsUsd: number;
}

const NO_USAGE = (): VoiceUsage => ({ requests: 0, costUsd: 0, since: new Date().toISOString(), sttSeconds: 0, sttUsd: 0, ttsChars: 0, ttsUsd: 0 });

export const DEFAULT_SETTINGS: VoiceSettings = {
  enabled: true,
  apiKey: '',
  deepgramKey: '',
  sarvamKey: '',
  chatModel: '',
  careful: false,
  chatSort: 'throughput',
  goodHostsOnly: true,
  sttModel: DEFAULT_STT_MODEL,
  sttLanguage: 'en',
  turnWait: 'balanced',
  keyterms: true,
  ttsModel: DEFAULT_TTS_MODEL,
  voice: DEFAULT_VOICE,
  voiceHindi: '',
  voiceSpeed: 1,
  voicePitch: 0,
  voiceLoudness: 1,
  voiceExpressive: 0.6,
  ttsPreprocess: false,
  earcons: true,
  pushToTalk: false,
  romanHindi: false,
  micId: '',
  bargeIn: true,
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as T) } : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private windows can refuse storage; the setting then lasts for this visit only.
  }
}

const SORTS: ChatSort[] = ['throughput', 'latency', 'price', 'auto'];

/** Every value made valid: saved settings from older versions, or a patch with something out of range. */
function upgrade(s: VoiceSettings): VoiceSettings {
  const { elevenKey: _key, voiceTone: _tone, ...rest } = s as VoiceSettings & { elevenKey?: string; voiceTone?: string };
  const ttsModel = isTtsModel(s.ttsModel) ? s.ttsModel : DEFAULT_TTS_MODEL;
  const hindi = s.voiceHindi ? findVoice(s.voiceHindi.replace(/^sarvam:/, '')) : undefined;
  return {
    ...rest,
    chatModel: typeof s.chatModel === 'string' ? s.chatModel.trim() : '',
    chatSort: SORTS.includes(s.chatSort) ? s.chatSort : 'throughput',
    sttModel: STT_MODELS.some((m) => m.id === s.sttModel) ? s.sttModel : DEFAULT_STT_MODEL,
    sttLanguage: NOVA_LANGUAGES.some((l) => l.code === s.sttLanguage) ? s.sttLanguage : 'en',
    turnWait: s.turnWait in TURN_WAIT ? s.turnWait : 'balanced',
    ttsModel,
    voice: currentVoice(s.voice, ttsModel),
    // A Hindi voice that is not on this model (or no longer exists) means "the same voice".
    voiceHindi: hindi?.model === ttsModel ? hindi.id : '',
    voiceSpeed: clampSpeed(Number(s.voiceSpeed)),
    voicePitch: clampPitch(Number(s.voicePitch)),
    voiceLoudness: clampLoudness(Number(s.voiceLoudness)),
    voiceExpressive: clampExpressive(Number(s.voiceExpressive)),
  };
}

// Read lazily, so configureVoiceAgent({ storageKey }) called at startup is respected.
let settings: VoiceSettings | null = null;
let usage: VoiceUsage | null = null;
const listeners = new Set<() => void>();
export const emitChange = () => listeners.forEach((l) => l());

export function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getSettings(): VoiceSettings {
  const c = getConfig();
  const routing = c.chatRouting || {};
  return (settings ??= upgrade(
    read(c.storageKey, {
      ...DEFAULT_SETTINGS,
      voice: c.defaultVoice ?? DEFAULT_SETTINGS.voice,
      chatSort: c.chatRouting === false ? 'auto' : (routing.sort ?? 'auto'),
      goodHostsOnly: c.chatRouting !== false && Boolean(routing.quantizations?.length),
    }),
  ));
}

export function updateSettings(patch: Partial<VoiceSettings>) {
  settings = upgrade({ ...getSettings(), ...patch });
  write(getConfig().storageKey, settings);
  emitChange();
}

/** Rates in use before prices were kept per model, to turn old counts into money once. */
const OLD_RATES = { sttPerMinute: 0.0058, keytermPerMinute: 0.0013, elevenPer1k: 0.04, sarvamPer1k: 0.023 };

export function getUsage(): VoiceUsage {
  if (usage) return usage;
  const u = read(`${getConfig().storageKey}-usage`, NO_USAGE()) as VoiceUsage & { keytermSeconds?: number; sarvamChars?: number };
  if (u.sttUsd === undefined || u.ttsUsd === undefined) {
    // Saved by an older version, which kept counts only (ttsChars then meant ElevenLabs).
    const eleven = u.ttsChars ?? 0;
    const sarvam = u.sarvamChars ?? 0;
    u.sttUsd = ((u.sttSeconds ?? 0) / 60) * OLD_RATES.sttPerMinute + ((u.keytermSeconds ?? 0) / 60) * OLD_RATES.keytermPerMinute;
    u.ttsUsd = (eleven / 1000) * OLD_RATES.elevenPer1k + (sarvam / 1000) * OLD_RATES.sarvamPer1k;
    u.ttsChars = eleven + sarvam;
  }
  const { keytermSeconds: _k, sarvamChars: _s, ...clean } = u;
  usage = clean;
  return usage;
}

function saveUsage(next: VoiceUsage) {
  usage = next;
  write(`${getConfig().storageKey}-usage`, next);
  emitChange();
}

/** One answer from OpenRouter, with the cost it reported. */
export function addChatUsage(costUsd: number) {
  const u = getUsage();
  saveUsage({ ...u, requests: u.requests + 1, costUsd: u.costUsd + (Number.isFinite(costUsd) ? costUsd : 0) });
}

/** Voice use, counted in the browser (see cost.ts). */
export function addVoiceUsage(add: Pick<VoiceUsage, 'sttSeconds' | 'sttUsd' | 'ttsChars' | 'ttsUsd'>) {
  const u = getUsage();
  saveUsage({
    ...u,
    sttSeconds: u.sttSeconds + add.sttSeconds,
    sttUsd: u.sttUsd + add.sttUsd,
    ttsChars: Math.max(0, u.ttsChars + add.ttsChars),
    ttsUsd: Math.max(0, u.ttsUsd + add.ttsUsd),
  });
}

export function resetUsage() {
  saveUsage(NO_USAGE());
}
