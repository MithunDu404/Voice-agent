import { api } from '../app/config.ts';
import { getSettings } from '../app/settings.ts';
import { routes } from '../app/status.ts';
import { SARVAM_STREAM_URL, sarvamBody, type VoiceShape } from '../providers/sarvam.ts';
import { TTS_SAMPLE_RATE, type TtsModel } from './voices.ts';

/*
 * One piece of speech, as raw 16-bit audio at 24 kHz, from Sarvam (Bulbul).
 * It goes through the app's server when that holds the provider's key, or straight to the provider with the
 * user's own key. Either way the answer is a stream of samples the speaker plays as they arrive.
 *
 * Voice samples (the play buttons in the settings) are marked "keep". The first play is made and saved in this
 * browser; every later play of the same sample with the same voice settings comes from the saved copy, with no
 * request at all. The server saves them too (in .cache/voice-samples), so other browsers get them free.
 */

export interface SpeechRequest extends VoiceShape {
  text: string;
  model: TtsModel;
  voice: string;
  lang?: 'hi' | 'en';
  /** A short sample worth saving for next time. */
  keep?: boolean;
}

/** The response header set when the sound came from a saved copy, so nothing was billed. */
export const SAVED_HEADER = 'x-voice-saved';

const SAMPLE_CACHE = 'voice-agent-samples-v2';
const KEEP_MAX = 240;

/** Everything that changes the sound, so a saved sample is only reused for exactly the same request. */
export const sampleParts = (r: SpeechRequest) => [
  r.model,
  TTS_SAMPLE_RATE,
  r.voice,
  r.text,
  r.lang ?? '',
  r.speed,
  r.pitch,
  r.loudness,
  r.expressive,
  r.preprocess,
];

async function sampleKey(r: SpeechRequest): Promise<string | null> {
  if (!r.keep || r.text.length > KEEP_MAX || typeof caches === 'undefined' || !crypto?.subtle) return null;
  const data = new TextEncoder().encode(JSON.stringify(sampleParts(r)));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) => b.toString(16).padStart(2, '0')).join('');
  // Cache Storage needs a URL as the name; this one is never fetched.
  return `${location.origin}/__voice-sample/${hash.slice(0, 32)}`;
}

const errorResponse = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { message } }), { status, headers: { 'content-type': 'application/json' } });

async function direct(r: SpeechRequest, signal: AbortSignal): Promise<Response> {
  const res = await fetch(SARVAM_STREAM_URL, {
    method: 'POST',
    signal,
    headers: { 'api-subscription-key': getSettings().sarvamKey.trim(), 'content-type': 'application/json' },
    body: JSON.stringify(sarvamBody(r.text, r.model, r.voice, r, r.lang)),
  }).catch((e: Error) => {
    if (e.name === 'AbortError') throw e;
    return errorResponse(502, 'Could not reach Sarvam. Check the connection.');
  });
  if (res.ok) return res;
  // Turn Sarvam's own error into the same shape the server sends, with a plain reason.
  const detail = await res.text().catch(() => '');
  const message =
    res.status === 401 || res.status === 403
      ? 'Sarvam did not accept the key in the settings.'
      : res.status === 402 || /quota|credit/i.test(detail)
        ? 'The Sarvam account is out of credits.'
        : `Sarvam said ${res.status}: ${detail.slice(0, 160)}`;
  return errorResponse(res.status, message);
}

export async function requestSpeech(r: SpeechRequest, signal: AbortSignal): Promise<Response> {
  const name = await sampleKey(r).catch(() => null);
  if (name) {
    const saved = await caches
      .open(SAMPLE_CACHE)
      .then((c) => c.match(name))
      .catch(() => undefined);
    if (saved) {
      const headers = new Headers(saved.headers);
      headers.set(SAVED_HEADER, '1');
      return new Response(saved.body, { status: 200, headers });
    }
  }

  const route = routes().tts;
  const res =
    route === 'key'
      ? await direct(r, signal)
      : route === 'server'
        ? await fetch(api('tts'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            signal,
            body: JSON.stringify({ ...r, keep: r.keep || undefined }),
          })
        : errorResponse(503, 'No speech key: add SARVAM_API_KEY on the server, or your own Sarvam key in the settings.');

  // Keep a copy of a sample as it plays. A copy that breaks off half way is never saved.
  if (name && res.ok && res.body) {
    const [play, save] = res.body.tee();
    void new Response(save)
      .arrayBuffer()
      .then((buf) =>
        buf.byteLength
          ? caches.open(SAMPLE_CACHE).then((c) => c.put(name, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } })))
          : undefined,
      )
      .catch((e) => console.warn('[voice-agent] could not keep a voice sample:', e));
    return new Response(play, { status: res.status, headers: res.headers });
  }
  return res;
}
