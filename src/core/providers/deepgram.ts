/*
 * Deepgram, which hears the user: the speech-to-text models the agent can stream to, what each costs, and how
 * each is asked. Deepgram publishes no price list a program can read, so prices are copied here with the date.
 *
 * Two families, with different ways of knowing when the user has finished:
 *  - Nova-3 (/v1/listen) ends a turn after a pause of a set length. Fast and cheap, but a long pause mid-thought
 *    can cut the speaker off.
 *  - Flux (/v2/listen) is built for voice agents: a model listens for the end of a turn, so it waits through a
 *    thinking pause and answers sooner after a finished sentence. A little dearer.
 *
 * Sources, read on 10 December 2026: deepgram.com/pricing (pay as you go, streaming) and
 * developers.deepgram.com/docs/models-languages-overview, /docs/flux/quickstart, /docs/flux/feature-overview.
 */

export type SttModelId = 'nova-3-multi' | 'nova-3' | 'flux-multi' | 'flux-en';

export interface SttModel {
  id: SttModelId;
  name: string;
  /** The `model` Deepgram is asked for. */
  model: string;
  family: 'nova' | 'flux';
  /** USD per minute of audio streamed, pay as you go. */
  perMinute: number;
  /** The usual price, when perMinute is a sale price. */
  listPerMinute?: number;
  /** USD per minute on Deepgram's Growth plan (prepaid yearly). */
  growthPerMinute: number;
  /** Which languages it hears, in plain words. */
  languages: string;
  hindi: boolean;
  /** Hears two languages mixed in one sentence ("kal ka meeting cancel karo"). */
  mixed: boolean;
  /** How it decides that the user has finished. */
  turns: string;
  bestFor: string;
}

export const STT_MODELS: SttModel[] = [
  {
    id: 'nova-3-multi',
    name: 'Nova-3 Multilingual',
    model: 'nova-3',
    family: 'nova',
    perMinute: 0.0058,
    listPerMinute: 0.0092,
    growthPerMinute: 0.005,
    languages: '56 languages, Hindi and English among them, switching mid-sentence',
    hindi: true,
    mixed: true,
    turns: 'After a pause of a set length',
    bestFor: 'English and Hindi mixed (Hinglish). The cheapest way to hear both.',
  },
  {
    id: 'nova-3',
    name: 'Nova-3, one language',
    model: 'nova-3',
    family: 'nova',
    perMinute: 0.0048,
    listPerMinute: 0.0077,
    growthPerMinute: 0.0042,
    languages: 'One language you choose below',
    hindi: true,
    mixed: false,
    turns: 'After a pause of a set length',
    bestFor: 'Users who speak only one language. The cheapest model.',
  },
  {
    id: 'flux-multi',
    name: 'Flux Multilingual',
    model: 'flux-general-multi',
    family: 'flux',
    perMinute: 0.0078,
    growthPerMinute: 0.0068,
    languages: 'English, Hindi, Spanish, French, German, Russian, Portuguese, Japanese, Italian, Dutch',
    hindi: true,
    mixed: true,
    turns: 'A model hears when you have finished',
    bestFor: 'Natural turn-taking in English and Hindi: waits through thinking pauses.',
  },
  {
    id: 'flux-en',
    name: 'Flux English',
    model: 'flux-general-en',
    family: 'flux',
    perMinute: 0.0065,
    listPerMinute: 0.0077,
    growthPerMinute: 0.0057,
    languages: 'English, every accent',
    hindi: false,
    mixed: false,
    turns: 'A model hears when you have finished',
    bestFor: 'English-only agents that should feel the most natural to talk to.',
  },
];

/** Key term prompting (names and jargon the app tells Deepgram to expect), added per minute while it is on. */
export const KEYTERM_PER_MINUTE = 0.0013;
export const KEYTERM_GROWTH_PER_MINUTE = 0.0011;
export const DEEPGRAM_PRICES_CHECKED = '10 December 2026';
export const DEEPGRAM_PRICING_URL = 'https://deepgram.com/pricing';

export const DEFAULT_STT_MODEL: SttModelId = 'nova-3-multi';

export function sttModel(id: string | undefined): SttModel {
  return STT_MODELS.find((m) => m.id === id) ?? STT_MODELS[0];
}

/** Languages for "Nova-3, one language": the English variants and the Indian languages Nova-3 hears. */
export const NOVA_LANGUAGES: { code: string; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'en-IN', name: 'English (India)' },
  { code: 'en-US', name: 'English (US)' },
  { code: 'en-GB', name: 'English (UK)' },
  { code: 'en-AU', name: 'English (Australia)' },
  { code: 'hi', name: 'Hindi' },
  { code: 'bn', name: 'Bengali' },
  { code: 'gu', name: 'Gujarati' },
  { code: 'kn', name: 'Kannada' },
  { code: 'ml', name: 'Malayalam' },
  { code: 'mr', name: 'Marathi' },
  { code: 'pa', name: 'Punjabi' },
  { code: 'ta', name: 'Tamil' },
  { code: 'te', name: 'Telugu' },
  { code: 'ur', name: 'Urdu' },
];

/**
 * How long to wait before deciding the user has finished.
 *  - Nova-3: the pause that ends a turn (`endpointing`), and the pause after which the page ends it itself.
 *  - Flux: how sure the model must be (`eot_threshold`, Deepgram's default 0.7) and the longest silence before
 *    a turn ends anyway (`eot_timeout_ms`, default 5000).
 */
export type TurnWait = 'quick' | 'balanced' | 'patient';
export const TURN_WAIT: Record<TurnWait, { label: string; hint: string; novaMs: number; quietMs: number; fluxThreshold: number; fluxTimeoutMs: number }> = {
  quick: {
    label: 'Quick',
    hint: 'Answers the moment you pause. May cut in on a slow speaker.',
    novaMs: 200,
    quietMs: 600,
    fluxThreshold: 0.6,
    fluxTimeoutMs: 3000,
  },
  balanced: { label: 'Balanced', hint: 'Waits a short moment after you stop.', novaMs: 300, quietMs: 800, fluxThreshold: 0.7, fluxTimeoutMs: 5000 },
  patient: {
    label: 'Patient',
    hint: 'Lets you pause to think mid-sentence. Answers a little later.',
    novaMs: 700,
    quietMs: 1500,
    fluxThreshold: 0.85,
    fluxTimeoutMs: 8000,
  },
};

export interface ListenOptions {
  model: SttModelId;
  /** For Nova-3 one language: the language code. */
  language: string;
  wait: TurnWait;
  keyterms: readonly string[];
  /** 16 kHz. */
  sampleRate: number;
  /** The app's own `endpointingMs` for a balanced wait, when it set one. */
  endpointingMs?: number;
}

/** The WebSocket address for a model, with every option in the query. */
export function listenUrl(o: ListenOptions): string {
  const m = sttModel(o.model);
  const w = TURN_WAIT[o.wait] ?? TURN_WAIT.balanced;
  if (m.family === 'flux') {
    const p = new URLSearchParams({
      model: m.model,
      encoding: 'linear16',
      sample_rate: String(o.sampleRate),
      eot_threshold: String(w.fluxThreshold),
      eot_timeout_ms: String(w.fluxTimeoutMs),
    });
    // Biases the multilingual model towards the agent's two languages; the English model refuses hints.
    if (m.id === 'flux-multi') for (const l of ['en', 'hi']) p.append('language_hint', l);
    for (const k of o.keyterms.slice(0, 40)) p.append('keyterm', k);
    return `wss://api.deepgram.com/v2/listen?${p}`;
  }
  const p = new URLSearchParams({
    model: m.model,
    language: m.id === 'nova-3-multi' ? 'multi' : NOVA_LANGUAGES.some((l) => l.code === o.language) ? o.language : 'en',
    interim_results: 'true',
    smart_format: 'true',
    punctuate: 'true',
    endpointing: String(o.wait === 'balanced' && o.endpointingMs ? o.endpointingMs : w.novaMs),
    utterance_end_ms: '1200',
    vad_events: 'true',
    encoding: 'linear16',
    sample_rate: String(o.sampleRate),
    channels: '1',
  });
  for (const k of o.keyterms.slice(0, 40)) p.append('keyterm', k);
  return `wss://api.deepgram.com/v1/listen?${p}`;
}

/** USD for this many seconds of audio on a model, with key terms or without. */
export function listeningUsd(seconds: number, model: SttModelId, keyterms: boolean): number {
  return (seconds / 60) * (sttModel(model).perMinute + (keyterms ? KEYTERM_PER_MINUTE : 0));
}
