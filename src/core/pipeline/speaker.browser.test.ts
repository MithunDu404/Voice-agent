import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { probeServer } from '../app/status.ts';
import { DEFAULT_VOICE, TTS_SAMPLE_RATE } from '../speech/voices.ts';
import { acquireAudio, releaseAudio } from './audio.ts';
import { Speaker } from './speaker.ts';

/* Runs in Chromium with real Web Audio. The speech service is a stubbed fetch that answers with a short tone. */

interface TtsCall {
  body: { text: string; voice: string; lang: string };
  signal: AbortSignal;
}

/** Raw 16-bit mono PCM at the kit's speech rate: what /tts streams back. */
function tone(seconds: number): ArrayBuffer {
  const a = new Int16Array(Math.round(TTS_SAMPLE_RATE * seconds));
  for (let i = 0; i < a.length; i++) a[i] = Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / TTS_SAMPLE_RATE));
  return a.buffer;
}

let calls: TtsCall[] = [];
let answer: (call: TtsCall) => Promise<Response>;
const speakers: Speaker[] = [];

beforeEach(async () => {
  calls = [];
  answer = async () => new Response(tone(0.25), { headers: { 'content-type': 'audio/pcm' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/status')) return Response.json({ chat: true, stt: true, tts: true, models: ['*'] });
      if (url.endsWith('/tts')) {
        const call = { body: JSON.parse(String(init?.body)), signal: init!.signal! };
        calls.push(call);
        return answer(call);
      }
      return new Response('not found', { status: 404 });
    }),
  );
  await probeServer();
});

afterEach(() => {
  for (const s of speakers.splice(0)) s.close();
  vi.unstubAllGlobals();
});

function speaker() {
  const s = new Speaker(DEFAULT_VOICE, 1);
  speakers.push(s);
  s.onSpeaking = vi.fn();
  s.onError = vi.fn();
  return s;
}

/** Never answers; rejects when the request is aborted, like fetch does. */
const hang = (call: TtsCall) =>
  new Promise<Response>((_, reject) => call.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

describe('Speaker in a real browser', () => {
  it('speaks a piece, follows it on screen, and says when it stops', async () => {
    const s = speaker();
    await s.unlock();
    s.say('Hello there.');
    expect(s.onSpeaking).toHaveBeenCalledWith(true);
    await vi.waitFor(() => expect(s.spoken()).toBe('Hello there.'), { timeout: 5000 });
    expect(calls[0].body).toMatchObject({
      text: 'Hello there.',
      model: 'bulbul:v4-flash',
      voice: DEFAULT_VOICE,
      lang: 'en',
      speed: 1,
      pitch: 0,
      loudness: 1,
      expressive: 0.6,
      preprocess: false,
    });
    await vi.waitFor(() => expect(s.onSpeaking).toHaveBeenLastCalledWith(false), { timeout: 5000 });
    expect(s.onError).not.toHaveBeenCalled();
  });

  it('remembers what it just said, so its own echo can be ignored', async () => {
    const s = speaker();
    s.say('Echo test.');
    await vi.waitFor(() => expect(s.onSpeaking).toHaveBeenLastCalledWith(false), { timeout: 5000 });
    expect(s.justSaid()).toBe(true);
    expect(s.echoOf()).toBe('Echo test.');
  });

  it('keeps at most two requests going, and joins what waits into the next one', async () => {
    const replies: ((r: Response) => void)[] = [];
    answer = () => new Promise<Response>((r) => replies.push(r));
    const s = speaker();
    s.say('One.');
    s.say('Two.');
    s.say('Three.');
    s.say('Four.');
    await vi.waitFor(() => expect(calls.length).toBe(2));
    await new Promise((r) => setTimeout(r, 100));
    expect(calls.map((c) => c.body.text)).toEqual(['One.', 'Two.']);
    replies[0](new Response(tone(0.1)));
    await vi.waitFor(() => expect(calls.length).toBe(3), { timeout: 5000 });
    expect(calls[2].body.text).toBe('Three. Four.');
  });

  it('stops at once: every request is cancelled and the voice is off', async () => {
    answer = hang;
    const s = speaker();
    s.say('A long answer.');
    s.say('With more to come.');
    await vi.waitFor(() => expect(calls.length).toBe(2));
    s.stop();
    expect(calls.every((c) => c.signal.aborted)).toBe(true);
    expect(s.speaking).toBe(false);
    expect(s.onSpeaking).toHaveBeenLastCalledWith(false);
  });

  it('reports a refused request in plain words', async () => {
    answer = async () => Response.json({ error: { message: 'Sarvam said 401: bad key' } }, { status: 401 });
    const s = speaker();
    s.say('Hi.');
    await vi.waitFor(() => expect(s.onError).toHaveBeenCalledWith('Sarvam said 401: bad key'));
  });
});

describe('the shared AudioContext', () => {
  it('is one context for everyone, suspended when nobody uses it', async () => {
    const a = acquireAudio();
    const b = acquireAudio();
    expect(a).toBe(b);
    await vi.waitFor(() => expect(a.state).toBe('running'));
    releaseAudio();
    expect(a.state).toBe('running');
    releaseAudio();
    await vi.waitFor(() => expect(a.state).toBe('suspended'));
  });
});
