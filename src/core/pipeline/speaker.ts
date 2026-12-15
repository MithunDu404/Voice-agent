import { countSpeech, flushVoiceUsage } from '../app/cost.ts';
import type { VoiceShape } from '../providers/sarvam.ts';
import { requestSpeech, SAVED_HEADER, type SpeechRequest } from '../speech/tts.ts';
import { DEFAULT_TTS_MODEL, TTS_SAMPLE_RATE, type TtsModel } from '../speech/voices.ts';
import { acquireAudio, releaseAudio } from './audio.ts';
import { scriptLanguage } from './sentences.ts';

/*
 * Plays the agent's voice. Each piece of text is sent off (tts.ts) as soon as it is ready, so the next
 * sentence is already loading while this one plays. Audio arrives as raw 16-bit samples and is scheduled
 * on a Web Audio clock chunk by chunk: speech starts on the first chunk, not when the sentence is complete.
 * stop() cuts everything at once, which is what makes interrupting feel instant.
 */

interface Item {
  text: string;
  ctrl: AbortController;
  /** Set when the request is sent. At most AHEAD requests run at once. */
  res?: Promise<Response | null>;
  /** A fixed line said often ("Opened it."): saved after its first use, so later ones play at once and cost nothing. */
  keep?: boolean;
  /** How long the speech service took to answer this piece, in ms. */
  waitMs?: number;
  /** The service did not answer in time, twice: the piece is skipped. */
  slow?: boolean;
}

/** Sentences loading ahead of the one playing. Enough to never wait, few enough to waste little on an interruption. */
const AHEAD = 2;
/** Waiting sentences are joined into one request up to this length: fewer requests, smoother speech. */
const JOIN_UPTO = 320;
/** How long after the voice stops its echo is still expected at the microphone. */
const ECHO_MS = 1500;
/** Sound starts this far ahead of now, so the first chunks do not stutter. Grows after a gap in the audio. */
const LEAD_START = 0.03;
const LEAD_MAX = 0.12;
/** Longest wait for the speech service to start answering a piece; it is asked once more, then the piece is skipped. */
const VOICE_WAIT_MS = 6000;
/** Longest gap in the middle of a piece's sound before the rest of it is given up. */
const VOICE_IDLE_MS = 5000;

export class Speaker {
  readonly ctx: AudioContext;
  private analyser: AnalyserNode;
  private out: GainNode;
  private queue: Item[] = [];
  private sources = new Set<AudioBufferSourceNode>();
  private playhead = 0;
  private gen = 0;
  private running = false;
  private idleTimer = 0;
  private levelBuf: Uint8Array<ArrayBuffer>;
  /** Each piece of this answer and when its sound starts, so the text on screen can follow the voice. */
  private started: { text: string; at: number }[] = [];
  private recent: string[] = [];
  /** What is being said now, used to tell the user's voice apart from the agent's own echo. */
  current = '';
  /** The last words said and when they ended: their echo can still arrive a moment later. */
  private lastSaid = '';
  private endedAt = 0;
  speaking = false;
  voice: string;
  /** Used for sentences written in Hindi; empty means the main voice says them too. */
  hindiVoice = '';
  speed: number;
  model: TtsModel = DEFAULT_TTS_MODEL;
  /** Pitch, loudness, expressiveness and number reading; speed is above. */
  shape: Omit<VoiceShape, 'speed'> = { pitch: 0, loudness: 1, expressive: 0.6, preprocess: false };
  /** Save what is said, to play it again for free: only for the short voice samples in Settings. */
  keep = false;
  onSpeaking: (on: boolean) => void = () => {};
  /** A piece starts to sound, at this performance.now() time. For timing turns. */
  onSound: (at: number, waitMs?: number) => void = () => {};
  private lead = LEAD_START;
  /** Pieces played without the sound running dry since the lead last changed. */
  private clean = 0;
  private dry = false;
  private closed = false;
  onError: (message: string) => void = () => {};

  constructor(voice: string, speed: number) {
    this.voice = voice;
    this.speed = speed;
    this.ctx = acquireAudio();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.levelBuf = new Uint8Array(this.analyser.fftSize);
    this.out = this.ctx.createGain();
    this.out.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
  }

  /** Browsers start audio only after a click; call this from the click that starts voice. */
  async unlock() {
    if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
  }

  say(text: string, opts: { keep?: boolean } = {}) {
    const t = text.trim();
    if (!t) return;
    // The browser can suspend audio in a background tab; without this the voice would stay silent.
    // "interrupted" (a phone call on iOS) needs resuming too, not only "suspended".
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    this.queue.push({ text: t, ctrl: new AbortController(), keep: opts.keep });
    window.clearTimeout(this.idleTimer);
    this.setSpeaking(true);
    this.pump();
    if (!this.running) void this.run(this.gen);
  }

  /** One piece's speech, given up after VOICE_WAIT_MS without an answer and asked for once more. */
  private async fetchSpeech(req: SpeechRequest, item: Item): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort();
      item.ctrl.signal.addEventListener('abort', onAbort);
      let late = false;
      const timer = window.setTimeout(() => {
        late = true;
        ctrl.abort();
      }, VOICE_WAIT_MS);
      const start = performance.now();
      try {
        const res = await requestSpeech(req, ctrl.signal);
        item.waitMs = performance.now() - start;
        return res;
      } catch (e) {
        item.ctrl.signal.removeEventListener('abort', onAbort);
        if (late && attempt === 0 && !item.ctrl.signal.aborted) continue;
        if (late) item.slow = true;
        throw e;
      } finally {
        window.clearTimeout(timer);
      }
    }
  }

  /** Sends requests for the next sentences, joining the ones that are waiting. */
  private pump() {
    let live = this.queue.filter((i) => i.res).length;
    for (let n = 0; n < this.queue.length && live < AHEAD; n++) {
      const item = this.queue[n];
      if (item.res) continue;
      const lang = scriptLanguage(item.text);
      while (
        !item.keep &&
        n + 1 < this.queue.length &&
        !this.queue[n + 1].keep &&
        !this.queue[n + 1].res &&
        item.text.length + this.queue[n + 1].text.length < JOIN_UPTO &&
        scriptLanguage(this.queue[n + 1].text) === lang
      ) {
        item.text = `${item.text} ${this.queue[n + 1].text}`;
        this.queue.splice(n + 1, 1);
      }
      const chars = item.text.length;
      const voice = lang === 'hi' && this.hindiVoice ? this.hindiVoice : this.voice;
      const model = this.model;
      item.res = this.fetchSpeech(
        {
          text: item.text,
          model,
          voice,
          speed: this.speed,
          ...this.shape,
          lang,
          keep: this.keep || item.keep,
        },
        item,
      )
        // A refused request is not billed, and neither is a saved sample; an answered or cut-off one is.
        .then((r) => {
          if (!r.ok || r.headers.get(SAVED_HEADER)) countSpeech(-chars, model);
          return r;
        })
        // Never reached the service (offline): nothing billed. Cut off by an interruption: it may have been.
        .catch(() => {
          if (!item.ctrl.signal.aborted) countSpeech(-chars, model);
          return null;
        });
      countSpeech(chars, model);
      live++;
    }
  }

  /**
   * Plays a piece of speech made elsewhere (Gemini Live): base64 16-bit 24 kHz PCM, straight after the last piece.
   * `stop()` silences it like any other answer.
   */
  play(base64: string) {
    const raw = atob(base64);
    const samples = new Float32Array(raw.length >> 1);
    for (let i = 0; i < samples.length; i++) {
      const v = raw.charCodeAt(2 * i) | (raw.charCodeAt(2 * i + 1) << 8);
      samples[i] = (v >= 0x8000 ? v - 0x10000 : v) / 32768;
    }
    if (!samples.length) return;
    const first = !this.speaking;
    const at = this.schedule(samples, first);
    if (first) this.onSound(performance.now() + Math.max(0, at - this.ctx.currentTime) * 1000);
    this.setSpeaking(true);
    const gen = this.gen;
    window.clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(
      () => {
        if (gen === this.gen && !this.queue.length) this.setSpeaking(false);
      },
      Math.max(0, (this.playhead - this.ctx.currentTime) * 1000) + 80,
    );
  }

  /** Stops speaking at once and drops everything queued. */
  stop() {
    this.gen++;
    for (const item of this.queue) item.ctrl.abort();
    this.queue = [];
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // Already stopped.
      }
      s.disconnect();
    }
    this.sources.clear();
    this.playhead = 0;
    this.running = false;
    if (this.current) this.remember(this.current);
    this.current = '';
    this.recent = [];
    window.clearTimeout(this.idleTimer);
    this.setSpeaking(false);
  }

  /** Loudness of what is playing, 0..1, for the circle on screen. */
  level(): number {
    this.analyser.getByteTimeDomainData(this.levelBuf);
    let sum = 0;
    for (const v of this.levelBuf) sum += ((v - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sum / this.levelBuf.length) * 3);
  }

  /** Frequency levels of what is playing, for the voice picture. */
  spectrum(into: Uint8Array<ArrayBuffer>) {
    this.analyser.getByteFrequencyData(into);
  }

  /** The words heard so far of this answer: every piece whose sound has started. */
  spoken(): string {
    const now = this.ctx.currentTime;
    return this.started
      .filter((s) => s.at <= now)
      .map((s) => s.text)
      .join(' ');
  }

  /** True for a moment after the voice stops, while its echo may still reach the microphone. */
  justSaid(): boolean {
    return !this.speaking && performance.now() - this.endedAt < ECHO_MS;
  }

  /** The words the microphone may be hearing back: what is being said, or what was said a moment ago. */
  echoOf(): string {
    return this.current || (this.justSaid() ? this.lastSaid : '');
  }

  private remember(text: string) {
    this.lastSaid = text;
    this.endedAt = performance.now();
  }

  /** A new answer starts: forget what the last one said. */
  newAnswer() {
    this.started = [];
  }

  close() {
    this.stop();
    flushVoiceUsage();
    if (this.closed) return;
    this.closed = true;
    this.out.disconnect();
    this.analyser.disconnect();
    releaseAudio();
  }

  private setSpeaking(on: boolean) {
    if (this.speaking === on) return;
    this.speaking = on;
    this.onSpeaking(on);
  }

  private schedule(samples: Float32Array<ArrayBuffer>, first: boolean): number {
    const buf = this.ctx.createBuffer(1, samples.length, TTS_SAMPLE_RATE);
    buf.copyToChannel(samples, 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.out);
    const now = this.ctx.currentTime;
    // The audio ran dry in the middle of a piece: the network is slower than playback, so keep more in hand.
    if (!first && this.playhead > 0 && this.playhead < now) {
      this.lead = Math.min(LEAD_MAX, this.lead + 0.03);
      this.dry = true;
    }
    // Starting from silence, keep a few milliseconds in hand so the first chunks do not stutter.
    const at = Math.max(this.playhead, now + this.lead);
    src.start(at);
    this.playhead = at + buf.duration;
    this.sources.add(src);
    // A played piece lets go of its node, so a long session does not keep thousands of them connected.
    src.onended = () => {
      this.sources.delete(src);
      src.disconnect();
    };
    return at;
  }

  private async run(gen: number) {
    this.running = true;
    while (this.queue.length && gen === this.gen) {
      const item = this.queue[0];
      if (!item.res) this.pump();
      const res = await item.res!;
      if (gen !== this.gen) return;
      if (!res?.ok || !res.body) {
        if (!res && item.slow) this.onError('The voice is slow to answer just now: a sentence was skipped.');
        else if (!res) this.onError('Could not reach the speech service. Check the connection.');
        else if (!res.ok) {
          let msg = `Speech failed (${res.status}).`;
          try {
            msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? msg;
          } catch {
            // Not JSON.
          }
          // Stopped while the error was read: it belongs to an answer nobody is waiting for.
          if (gen !== this.gen) return;
          this.onError(msg);
        }
        this.queue.shift();
        this.pump();
        continue;
      }
      // The previous piece may still be playing while this one loads, so the echo test looks at both.
      this.recent = [this.recent[this.recent.length - 1] ?? '', item.text];
      this.current = this.recent.join(' ').trim();
      const reader = res.body.getReader();
      let carry: number | null = null;
      let first = true;
      for (;;) {
        // A stream that stops sending would hold up every later piece: give the rest of it up after a while.
        let idle = 0;
        const stalled = new Promise<{ value: undefined; done: true; stalled: true }>((r) => {
          idle = window.setTimeout(() => r({ value: undefined, done: true, stalled: true }), VOICE_IDLE_MS);
        });
        const next = await Promise.race([reader.read().catch(() => ({ value: undefined, done: true as const })), stalled]);
        window.clearTimeout(idle);
        if (gen !== this.gen) return;
        if ('stalled' in next) {
          void reader.cancel().catch(() => {});
          break;
        }
        const { value, done } = next;
        if (done || !value) break;
        // 16-bit little-endian samples; a chunk can end in the middle of one.
        let bytes = value;
        if (carry !== null) {
          const joined = new Uint8Array(bytes.length + 1);
          joined[0] = carry;
          joined.set(bytes, 1);
          bytes = joined;
          carry = null;
        }
        if (bytes.length % 2) {
          carry = bytes[bytes.length - 1];
          bytes = bytes.subarray(0, bytes.length - 1);
        }
        if (!bytes.length) continue;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        const samples = new Float32Array(bytes.length / 2);
        for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
        const at = this.schedule(samples, first);
        if (first) {
          this.started.push({ text: item.text, at });
          this.onSound(performance.now() + Math.max(0, at - this.ctx.currentTime) * 1000, item.waitMs);
          first = false;
        }
      }
      if (gen !== this.gen) return;
      // A few pieces in a row played without running dry: the network has recovered, so hold less in hand again.
      if (this.dry) {
        this.dry = false;
        this.clean = 0;
      } else if (++this.clean >= 3 && this.lead > LEAD_START) {
        this.lead = Math.max(LEAD_START, this.lead - 0.01);
        this.clean = 0;
      }
      this.queue.shift();
      this.pump();
    }
    this.running = false;
    if (gen !== this.gen) return;
    // Everything is scheduled; say "done speaking" when the last sample has played.
    window.clearTimeout(this.idleTimer);
    const wait = Math.max(0, (this.playhead - this.ctx.currentTime) * 1000);
    this.idleTimer = window.setTimeout(() => {
      if (gen !== this.gen || this.queue.length) return;
      this.remember(this.current);
      this.current = '';
      this.recent = [];
      this.setSpeaking(false);
    }, wait + 80);
  }
}
