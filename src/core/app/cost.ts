import { listeningUsd, type SttModelId } from '../providers/deepgram.ts';
import { speakingUsd } from '../providers/sarvam.ts';
import type { TtsModel } from '../speech/voices.ts';
import { addVoiceUsage, getUsage, type VoiceUsage } from './settings.ts';

/*
 * What voice costs, estimated in the browser. OpenRouter reports the cost of each answer, but the speech
 * services do not, so the app counts what it sends them and prices it with the chosen model's published
 * pay-as-you-go rate at that moment (providers/deepgram.ts, providers/sarvam.ts):
 *  - Deepgram bills each second of audio streamed. Only audio around speech is sent (gate.ts), so quiet costs nothing.
 *  - Sarvam bills each character it turns into speech.
 */

export const sttCostUsd = (u: Pick<VoiceUsage, 'sttUsd'>) => u.sttUsd;
export const ttsCostUsd = (u: Pick<VoiceUsage, 'ttsUsd'>) => u.ttsUsd;
export const voiceCostUsd = (u: Pick<VoiceUsage, 'sttUsd' | 'ttsUsd'>) => u.sttUsd + u.ttsUsd;

// Audio arrives every 40 ms, so counts are gathered here and saved every few seconds, not on every chunk.
const pending = { sttSeconds: 0, sttUsd: 0, ttsChars: 0, ttsUsd: 0 };
let timer = 0;

export function flushVoiceUsage() {
  window.clearTimeout(timer);
  timer = 0;
  if (!pending.sttSeconds && !pending.ttsChars) return;
  addVoiceUsage({ ...pending });
  pending.sttSeconds = 0;
  pending.sttUsd = 0;
  pending.ttsChars = 0;
  pending.ttsUsd = 0;
}

function later() {
  if (!timer) timer = window.setTimeout(flushVoiceUsage, 4000);
}

/** Seconds of microphone audio sent to Deepgram on a model; `keyterms` when the stream carries key terms. */
export function countListening(seconds: number, model: SttModelId, keyterms: boolean) {
  pending.sttSeconds += seconds;
  pending.sttUsd += listeningUsd(seconds, model, keyterms);
  later();
}

/** Seconds of microphone audio sent to Gemini Transcribe Live: free on Google's free tier, so counted but not priced. */
export function countGeminiListening(seconds: number) {
  pending.sttSeconds += seconds;
  later();
}

/** Characters sent to be spoken with a model. A refused request is taken back with a negative count. */
export function countSpeech(chars: number, model: TtsModel) {
  pending.ttsChars += chars;
  pending.ttsUsd += speakingUsd(chars, model);
  later();
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushVoiceUsage);

/*
 * The cost of the conversation running now: everything spent since it started, answers and voice together.
 * Measured from the running total, so it needs no counting of its own.
 */
let talkFrom = 0;
const spentSoFar = () => {
  const u = getUsage();
  return u.costUsd + voiceCostUsd(u) + voiceCostUsd(pending);
};

export function startTalkCost() {
  talkFrom = spentSoFar();
}

export function talkCostUsd(): number {
  const now = spentSoFar();
  // The totals were reset in Settings during the talk: count from the reset.
  if (now < talkFrom) talkFrom = 0;
  return now - talkFrom;
}
