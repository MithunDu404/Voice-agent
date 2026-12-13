import { clampExpressive, clampLoudness, clampPitch, clampSpeed, TTS_SAMPLE_RATE, type TtsModel, VOICES } from '../speech/voices.ts';

/*
 * Sarvam, which speaks the answers: the Bulbul text-to-speech models, what each costs and how each is asked.
 * Sarvam bills each character it turns into speech, in Indian rupees before GST. USD figures use the rate below.
 *
 * Sources, read on 10 December 2026: docs.sarvam.ai/api/getting-started/pricing (pay as you go column) and
 * docs.sarvam.ai/api/api-guides-tutorials/models/bulbul.
 */

export interface TtsModelInfo {
  id: TtsModel;
  name: string;
  /** INR per 1,000 characters, pay as you go, before GST. */
  inrPer1k: number;
  voices: number;
  bestFor: string;
  notes: string;
}

/** Rupees to the US dollar, to add Sarvam to the totals in USD. */
export const INR_PER_USD = 88;
export const SARVAM_PRICES_CHECKED = '10 December 2026';
export const SARVAM_PRICING_URL = 'https://docs.sarvam.ai/api/getting-started/pricing';

export const TTS_MODELS: TtsModelInfo[] = [
  {
    id: 'bulbul:v4-flash',
    name: 'Bulbul v4 Flash',
    inrPer1k: 2,
    voices: VOICES.filter((v) => v.model === 'bulbul:v4-flash').length,
    bestFor: 'Voice agents: made to start speaking fast.',
    notes: 'Each voice is made for one language and style, including Hinglish voices that mix English and Hindi.',
  },
  {
    id: 'bulbul:v3',
    name: 'Bulbul v3',
    inrPer1k: 3,
    voices: VOICES.filter((v) => v.model === 'bulbul:v3').length,
    bestFor: 'Apps already built on its voices.',
    notes: 'The older model: fewer voices, each speaking every language. Half as dear again as v4 Flash.',
  },
];

export function ttsModelInfo(id: TtsModel): TtsModelInfo {
  return TTS_MODELS.find((m) => m.id === id) ?? TTS_MODELS[0];
}

export const usdPer1kChars = (model: TtsModel) => ttsModelInfo(model).inrPer1k / INR_PER_USD;

/** USD for this many characters spoken with a model. */
export function speakingUsd(chars: number, model: TtsModel): number {
  return (chars / 1000) * usdPer1kChars(model);
}

/** How a voice sounds, beyond which voice it is. */
export interface VoiceShape {
  speed: number;
  pitch: number;
  loudness: number;
  /** Sarvam's "temperature": higher varies more from sentence to sentence. */
  expressive: number;
  /** Sarvam reads numbers, dates and mixed scripts the way people say them. */
  preprocess: boolean;
}

/** The request body for Sarvam's streaming endpoint. Shared by the page and the server. */
export function sarvamBody(text: string, model: TtsModel, voice: string, shape: VoiceShape, lang?: 'hi' | 'en') {
  return {
    text,
    // Devanagari goes as Hindi, everything else (English, Hinglish) as Indian English. The streaming endpoint reads
    // language_code; target_language_code is the SDK's name for it and is not read here.
    language_code: lang === 'hi' ? 'hi-IN' : 'en-IN',
    model,
    speaker: voice,
    pace: clampSpeed(shape.speed),
    pitch: clampPitch(shape.pitch),
    loudness: clampLoudness(shape.loudness),
    temperature: clampExpressive(shape.expressive),
    enable_preprocessing: Boolean(shape.preprocess),
    speech_sample_rate: TTS_SAMPLE_RATE,
    output_audio_codec: 'linear16',
  };
}

export const SARVAM_STREAM_URL = 'https://api.sarvam.ai/text-to-speech/stream';
