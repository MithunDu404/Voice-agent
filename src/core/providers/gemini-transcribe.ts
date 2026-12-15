/*
 * Gemini Transcribe Live (gemini-transcribe-live-1): speech to text over Google's Live API WebSocket.
 * The server mints a one-use token locked to this model and hands the page the address and the setup message
 * with it (`GeminiTicket`), so the Google key never reaches the page and the protocol's setup lives on the server.
 * Audio goes as base64 16 kHz PCM. Words come back as `interimInputTranscription` (may still change) and
 * `inputTranscription` (final, one stretch of speech at a time). A session lasts at most 10 minutes, and Google
 * closes one that has had no audio for 120 seconds.
 */

export interface GeminiTicket {
  /** gemini-live: the session also answers and speaks (providers/gemini-live.ts). */
  provider: 'gemini' | 'gemini-live';
  token: string;
  url: string;
  setup: Record<string, unknown>;
}

export const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';
/** Tokens work only on the Constrained address. */
export const GEMINI_LIVE_WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
export const TRANSCRIBE_MODEL = 'gemini-transcribe-live-1';

/** What the session is set up with. No language: Google tells them apart itself, Hindi and English mixed too. */
export const transcribeSetup = (keyterms: string[]) => ({
  model: `models/${TRANSCRIBE_MODEL}`,
  generationConfig: { responseModalities: ['TEXT'] },
  inputAudioTranscription: { mode: 'VERBATIM', languageCodes: [], customVocabulary: keyterms.slice(0, 1000) },
});

/**
 * A token for one session, locked to `setup`. It must be used within a minute and lives half an hour.
 * Throws with Google's words when it is refused.
 */
export async function mintGeminiToken(key: string, setup: Record<string, unknown>, api = GEMINI_API): Promise<string> {
  const now = Date.now();
  const r = await fetch(`${api}/auth_tokens`, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + 30 * 60_000).toISOString(),
      newSessionExpireTime: new Date(now + 60_000).toISOString(),
      bidiGenerateContentSetup: setup,
    }),
  });
  const j = (await r.json().catch(() => ({}))) as { name?: string; error?: { message?: string } };
  if (!r.ok || !j.name) throw new Error(`Google refused a token (${r.status}${j.error?.message ? `: ${j.error.message}` : ''}).`);
  return j.name;
}

export type GeminiEvent = { kind: 'ready' } | { kind: 'words'; text: string; final: boolean } | { kind: 'leaving' } | { kind: 'other' };

/** Sessions are renewed before Google's 10-minute limit, between turns. */
export const GEMINI_SESSION_MS = 9 * 60_000;
/** Google closes a session after 120 s without audio: a tenth of a second of silence every 30 s holds it. */
export const GEMINI_IDLE_MS = 30_000;

export const geminiAddress = (t: GeminiTicket) => `${t.url}${t.url.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(t.token)}`;

function base64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export const geminiAudio = (buf: ArrayBuffer, rate: number) =>
  JSON.stringify({ realtimeInput: { audio: { data: base64(buf), mimeType: `audio/pcm;rate=${rate}` } } });

/** Tells Google the audio has paused, so the words of what was sent come at once. */
export const GEMINI_AUDIO_END = JSON.stringify({ realtimeInput: { audioStreamEnd: true } });

/** Reads one message. Google may send them as text or as binary frames. */
export function readGemini(data: string | ArrayBuffer): GeminiEvent {
  let m: {
    setupComplete?: unknown;
    goAway?: unknown;
    serverContent?: { interimInputTranscription?: { text?: string }; inputTranscription?: { text?: string } };
  };
  try {
    m = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
  } catch {
    return { kind: 'other' };
  }
  if (m.setupComplete) return { kind: 'ready' };
  if (m.goAway) return { kind: 'leaving' };
  const final = m.serverContent?.inputTranscription;
  if (final) return { kind: 'words', text: final.text?.trim() ?? '', final: true };
  const interim = m.serverContent?.interimInputTranscription;
  if (interim) return { kind: 'words', text: interim.text?.trim() ?? '', final: false };
  return { kind: 'other' };
}
