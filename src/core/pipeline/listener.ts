import { api, getConfig } from '../app/config.ts';
import { countGeminiListening, countListening, flushVoiceUsage } from '../app/cost.ts';
import { getSettings } from '../app/settings.ts';
import { probeServer, routes } from '../app/status.ts';
import { listenUrl, type SttModelId, sttModel, TURN_WAIT, type TurnWait } from '../providers/deepgram.ts';
import { type LiveEvent, type LiveRequest, readLive } from '../providers/gemini-live.ts';
import {
  GEMINI_AUDIO_END,
  GEMINI_IDLE_MS,
  GEMINI_SESSION_MS,
  type GeminiTicket,
  geminiAddress,
  geminiAudio,
  readGemini,
} from '../providers/gemini-transcribe.ts';
import { acquireAudio, releaseAudio } from './audio.ts';
import { SpeechGate } from './gate.ts';

/** Shared contexts the microphone processor is already registered on. */
const WITH_TAP = new WeakSet<BaseAudioContext>();
/** Tries to reconnect after a drop before giving up. */
const RETRIES = 5;
/** A connection open this long counts as working, and the try count starts again. */
const STABLE_MS = 5000;
/** Flux closes a connection that has had no audio for 60 seconds, and takes no KeepAlive: a little silence instead. */
const FLUX_IDLE_MS = 30_000;
/** Audio waiting to go out beyond this (about 8 s of it) means the network has fallen behind. */
const BACKED_UP_BYTES = 256 * 1024;

/*
 * Hears the user. The microphone streams to Deepgram over a WebSocket, to the model chosen in Settings
 * (providers/deepgram.ts): Nova-3, which ends a turn after a pause, or Flux, which hears when the user has finished. With the local server it opens with a 60-second token from /api/voice/stt-token, so the server's
 * Deepgram key never reaches the page. Without one, it opens with the user's own key from the settings.
 * Deepgram sends words as they are spoken (shown live) and marks the end of a turn when the speaker pauses.
 * The microphone stays open while the agent speaks, so the user can interrupt it.
 * Only audio around speech is sent (gate.ts): Deepgram bills each second it is sent, so a quiet room costs nothing.
 * When the server's settings choose Gemini, its token reply is a `GeminiTicket` instead, and the same audio goes to
 * Gemini Transcribe Live (providers/gemini-transcribe.ts).
 */

export interface ListenerEvents {
  /** Everything heard in this turn so far, including words that may still change. */
  onHearing: (text: string) => void;
  /** The user finished a turn. */
  onTurn: (text: string) => void;
  onOpen: () => void;
  onError: (message: string) => void;
  /** The connection dropped and is being opened again. onOpen follows when it is back. */
  onReconnecting?: () => void;
  /** Gemini Live only: everything the session hears and says. onHearing and onTurn are not used then. */
  onLive?: (e: LiveEvent) => void;
}

const RATE = 16000;
/** At most 8 seconds of speech kept while the connection is down (frames are 40 ms). */
const BACKLOG_FRAMES = 200;

/*
 * Raw 16 kHz, 16-bit audio in 40 ms frames, whatever the microphone hears. A MediaRecorder sends nothing
 * during digital silence, and then Deepgram cannot tell that the speaker has stopped, so the turn never ends.
 * This runs on the audio thread and resamples from the device rate (often 48 kHz).
 */
const WORKLET = `
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / ${RATE};
    this.pos = 0;
    this.out = new Int16Array(${RATE / 25});
    this.n = 0;
    this.paused = false;
    this.port.onmessage = (e) => { this.paused = e.data === 'pause'; };
  }
  process(inputs) {
    // Muted: no work and no messages 25 times a second.
    if (this.paused) return true;
    const ch = inputs[0] && inputs[0][0];
    const len = ch ? ch.length : 128;
    while (this.pos < len) {
      const i = Math.floor(this.pos);
      const f = this.pos - i;
      const a = ch ? ch[i] || 0 : 0;
      const b = ch ? (i + 1 < len ? ch[i + 1] : a) : 0;
      const v = Math.max(-1, Math.min(1, a + (b - a) * f));
      this.out[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      if (this.n === this.out.length) {
        this.port.postMessage(this.out.buffer.slice(0));
        this.n = 0;
      }
      this.pos += this.ratio;
    }
    this.pos -= len;
    return true;
  }
}
registerProcessor('pcm-tap', PcmTap);
`;

async function ticket(route: 'stt-token' | 'live-token', body: object): Promise<{ token: string } | GeminiTicket> {
  const r = await fetch(api(route), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    let msg = `Speech recognition is not available (${r.status}).`;
    try {
      msg = ((await r.json()) as { error?: { message?: string } }).error?.message ?? msg;
    } catch {
      // Not JSON.
    }
    throw new Error(msg);
  }
  return (await r.json()) as { token: string } | GeminiTicket;
}

export class Listener {
  private stream: MediaStream | null = null;
  private tap: AudioWorkletNode | null = null;
  private opened = false;
  private quietTimer = 0;
  private ws: WebSocket | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private levelBuf = new Uint8Array(512);
  private finals: string[] = [];
  private interim = '';
  private active = false;
  private retries = 0;
  private useKeyterms = true;
  /** The model, language and wait chosen when listening started; a change in Settings applies to the next conversation. */
  private model: SttModelId = 'nova-3-multi';
  private language = 'en';
  private wait: TurnWait = 'balanced';
  private flux = false;
  /** This connection goes to Gemini Transcribe Live. */
  private gemini: GeminiTicket | null = null;
  /** The Gemini session is near its 10-minute limit: open a new one once the turn is over. */
  private renewSoon = false;
  /** Closed on purpose to open a new Gemini session: reconnect at once, without saying so. */
  private renewing = false;
  private sessionTimer = 0;
  /** Gemini Live's handle for carrying on the same conversation in a new session. */
  private handle = '';
  /** Why Deepgram last refused, when it said. */
  private refusal = '';
  private lastKeepAlive = 0;
  private mutedTimer = 0;
  private source: MediaStreamAudioSourceNode | null = null;
  /** This connection uses the key pasted into Settings, not the local server. */
  private ownKey = false;
  /** The connection opened at least once, so a key that fails now is not the problem. */
  private everOpened = false;
  private gate = new SpeechGate();
  /** Speech heard while the connection was not open, sent as soon as it is. */
  private backlog: ArrayBuffer[] = [];
  /** When audio was last sent to Deepgram. */
  lastSentAt = 0;
  /** When the user's voice was last heard (performance.now()), to time how long the end of a turn takes. */
  lastVoiceAt = 0;
  private sink: GainNode | null = null;
  /** Push-to-talk: true while the talk key is not held. Nothing is sent, but words already sent still arrive. */
  private released = false;
  private releaseTimer = 0;
  private micId = '';
  private retryTimer = 0;
  /** Resets the try count once a connection has stayed up a while (one that opens and dies at once does not). */
  private stableTimer = 0;
  /** The network came back: try at once instead of waiting out the gap. */
  private readonly onOnline = () => {
    if (!this.active || this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) return;
    window.clearTimeout(this.retryTimer);
    this.retries = 0;
    void this.connect().catch(() => this.retry());
  };
  /** Words are on screen, so the screen must be told when they turn out to be nothing. */
  private showing = false;
  muted = false;

  /** `live`: talk with Gemini Live, which also answers; it gives what the page sends for each session. */
  constructor(
    private events: ListenerEvents,
    private keyterms: string[] = [],
    private live?: () => Promise<LiveRequest>,
  ) {}

  /** Gemini Live: sends a message (a tool's result, typed words). False when the connection isn't open. */
  sendLive(message: string): boolean {
    if (!this.live || this.ws?.readyState !== WebSocket.OPEN || !this.opened) return false;
    this.ws.send(message);
    return true;
  }

  private mic() {
    return navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        // "ideal", not "exact": a chosen microphone that was unplugged falls back to the default one.
        ...(this.micId ? { deviceId: { ideal: this.micId } } : {}),
      },
    });
  }

  /** Switches to another microphone ('' for the default) without ending the conversation. */
  async useMic(id: string) {
    if (id === this.micId) return;
    this.micId = id;
    if (this.stream) await this.replaceMic();
  }

  /**
   * Push-to-talk. held true: send the microphone. held false: stop sending and end the turn now, with the words
   * already sent, instead of waiting for a pause.
   */
  hold(held: boolean) {
    this.released = !held;
    window.clearTimeout(this.releaseTimer);
    if (held) return;
    this.gate.clear();
    this.backlog = [];
    if (this.ws?.readyState === WebSocket.OPEN)
      this.ws.send(this.gemini ? GEMINI_AUDIO_END : JSON.stringify({ type: this.flux ? 'ForceEndTurn' : 'Finalize' }));
    // Whatever arrived by now is the turn, even if the last words are still interim.
    this.releaseTimer = window.setTimeout(() => {
      if (this.interim) this.finals.push(this.interim);
      this.interim = '';
      this.endTurn();
    }, 900);
  }

  /** Feeds a microphone stream into the meter and the audio tap. */
  private attach(stream: MediaStream) {
    if (!this.ctx || !this.analyser) return;
    this.source?.disconnect();
    this.stream = stream;
    this.source = this.ctx.createMediaStreamSource(stream);
    this.source.connect(this.analyser);
    if (this.tap) this.source.connect(this.tap);
    // Headphones unplugged, or the mic taken away: switch to whatever microphone is there now.
    for (const t of stream.getAudioTracks()) t.addEventListener('ended', () => void this.replaceMic(), { once: true });
  }

  private async replaceMic() {
    if (!this.active) return;
    try {
      const next = await this.mic();
      if (!this.active) return next.getTracks().forEach((t) => t.stop());
      this.stream?.getTracks().forEach((t) => t.stop());
      this.attach(next);
    } catch {
      if (this.active) this.events.onError('The microphone was disconnected.');
    }
  }

  async start(opts: { micId?: string; pushToTalk?: boolean } = {}) {
    this.active = true;
    this.micId = opts.micId ?? '';
    this.released = Boolean(opts.pushToTalk);
    const s = getSettings();
    this.model = s.sttModel;
    this.language = s.sttLanguage;
    this.wait = s.turnWait;
    this.flux = sttModel(s.sttModel).family === 'flux';
    this.useKeyterms = s.keyterms && this.keyterms.length > 0;
    const stream = await this.mic();
    // stop() may have run while the browser asked for the microphone.
    if (!this.active) return stream.getTracks().forEach((t) => t.stop());
    this.ctx = acquireAudio();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.attach(stream);
    // The context is shared and lives on: the processor is registered on it only once.
    if (!WITH_TAP.has(this.ctx)) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await this.ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      WITH_TAP.add(this.ctx);
    }
    if (!this.active || !this.ctx) return this.stop();
    this.tap = new AudioWorkletNode(this.ctx, 'pcm-tap');
    if (this.muted) this.tap.port.postMessage('pause');
    this.tap.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
      // Deepgram bills each second of audio it is sent, silence too. Muted, nothing is sent; otherwise the gate
      // (gate.ts) lets through only the audio around speech. A KeepAlive every few seconds holds the connection
      // open in between, and costs nothing.
      if (this.muted || this.released) {
        this.gate.clear();
        this.backlog = [];
        return this.keepAlive();
      }
      // The gate listens even before the connection opens, so it already knows the room's noise.
      const { send, closed } = this.gate.push(e.data, this.finals.length > 0 || this.interim !== '');
      if (this.gate.loud) this.lastVoiceAt = performance.now();
      const ws = this.ws;
      // Gemini reads its setup first: until it says it is ready, audio waits like on a closed connection.
      if (ws?.readyState !== WebSocket.OPEN || !this.opened) {
        // Talking while the connection opens or comes back after a drop: keep the words for when it is open.
        this.backlog.push(...send);
        if (this.backlog.length > BACKLOG_FRAMES) this.backlog.splice(0, this.backlog.length - BACKLOG_FRAMES);
        return;
      }
      // The connection cannot keep up (a weak network): what waits to be sent would arrive far too late. Start again.
      if (ws.bufferedAmount > BACKED_UP_BYTES) {
        ws.close();
        return;
      }
      for (const b of send) this.send(ws, b);
      if (send.length) this.lastSentAt = Date.now();
      // The gate shut: ask Nova for the words of the audio already sent now, instead of waiting for more.
      // Flux takes no Finalize (it would close the connection); it ends the turn itself.
      if (closed && !this.flux) ws.send(this.gemini ? GEMINI_AUDIO_END : JSON.stringify({ type: 'Finalize' }));
      if (!this.gate.open) this.keepAlive();
    };
    this.source?.connect(this.tap);
    // The tap must be pulled by the graph to run; a silent gain keeps it out of the speakers.
    const sink = this.ctx.createGain();
    sink.gain.value = 0;
    this.sink = sink;
    this.tap.connect(sink).connect(this.ctx.destination);
    try {
      await this.connect();
    } catch {
      // A token request can fail once on a shaky connection: try again before giving up.
      await new Promise((r) => window.setTimeout(r, 700));
      await this.connect();
    }
  }

  /** Sends audio and counts what it costs. */
  private send(ws: WebSocket, b: ArrayBuffer) {
    if (this.gemini) {
      ws.send(geminiAudio(b, RATE));
      return countGeminiListening(b.byteLength / 2 / RATE);
    }
    ws.send(b);
    countListening(b.byteLength / 2 / RATE, this.model, this.useKeyterms);
  }

  /**
   * Holds the connection open while no audio is sent. Nova closes it after 10 seconds without audio or a
   * KeepAlive (which is free). Flux takes no KeepAlive and closes after 60 seconds, so it gets a tenth of a second
   * of silence every 30 seconds: about 0.3% more audio than the speech itself.
   */
  private keepAlive() {
    const ws = this.ws;
    if (ws?.readyState !== WebSocket.OPEN || !this.opened) return;
    if (this.flux || this.gemini) {
      if (Date.now() - Math.max(this.lastKeepAlive, this.lastSentAt) < (this.gemini ? GEMINI_IDLE_MS : FLUX_IDLE_MS)) return;
      this.lastKeepAlive = Date.now();
      return this.send(ws, new Int16Array(RATE / 10).buffer);
    }
    if (Date.now() - this.lastKeepAlive < 4000) return;
    this.lastKeepAlive = Date.now();
    ws.send(JSON.stringify({ type: 'KeepAlive' }));
  }

  /** True while audio is being sent to Deepgram, which is what costs. */
  sending(): boolean {
    return this.active && !this.muted && !this.released && this.gate.open && this.ws?.readyState === WebSocket.OPEN;
  }

  private async connect() {
    if (!this.active) return;
    window.removeEventListener('online', this.onOnline);
    window.addEventListener('online', this.onOnline);
    await probeServer();
    this.ownKey = routes().stt === 'key';
    const got = this.live
      ? await ticket('live-token', { ...(await this.live()), ...(this.handle ? { handle: this.handle } : {}) })
      : this.ownKey
        ? null
        : await ticket('stt-token', { keyterms: this.useKeyterms ? this.keyterms : [] });
    if (!this.active) return;
    this.gemini = got && 'provider' in got ? (got as GeminiTicket) : null;
    // Deepgram reads the credentials from the WebSocket protocol list: a short-lived token, or a key.
    const ws = this.gemini
      ? new WebSocket(geminiAddress(this.gemini))
      : new WebSocket(
          listenUrl({
            model: this.model,
            language: this.language,
            wait: this.wait,
            keyterms: this.useKeyterms ? this.keyterms : [],
            sampleRate: RATE,
            endpointingMs: getConfig().endpointingMs,
          }),
          got ? ['bearer', got.token] : ['token', getSettings().deepgramKey.trim()],
        );
    this.refusal = '';
    this.ws = ws;
    this.opened = false;
    this.renewSoon = false;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      // Gemini is ready once it has read the setup the server wrote (setupComplete).
      if (this.gemini) return ws.send(JSON.stringify({ setup: this.gemini.setup }));
      // Nova keeps a connection open on KeepAlive messages only once it has had some audio. A tenth of a
      // second of silence is that audio, at a cost too small to count.
      if (!this.flux) this.send(ws, new Int16Array(RATE / 10).buffer);
      this.ready(ws);
    };
    ws.onmessage = (e) => (this.gemini ? this.onGemini(ws, e.data as string | ArrayBuffer) : this.onMessage(e.data as string));
    ws.onclose = (e) => {
      window.clearTimeout(this.stableTimer);
      window.clearTimeout(this.sessionTimer);
      if (!this.active) return;
      if (this.renewing) {
        this.renewing = false;
        return void this.connect().catch(() => this.retry());
      }
      if (this.gemini && e?.code !== 1000 && e?.reason) this.refusal = e.reason;
      // Words heard before the connection dropped still count as a turn.
      if (this.finals.length || this.interim) {
        if (this.interim) this.finals.push(this.interim);
        this.endTurn();
      }
      // Refused before it opened, with key terms: try again without them.
      if (!this.opened && this.useKeyterms) this.useKeyterms = false;
      if (this.everOpened) this.events.onReconnecting?.();
      this.retry();
    };
  }

  private ready(ws: WebSocket) {
    this.lastSentAt = Date.now();
    for (const b of this.backlog.splice(0)) this.send(ws, b);
    this.opened = true;
    this.everOpened = true;
    window.clearTimeout(this.stableTimer);
    this.stableTimer = window.setTimeout(() => (this.retries = 0), STABLE_MS);
    if (this.gemini) {
      window.clearTimeout(this.sessionTimer);
      this.sessionTimer = window.setTimeout(() => this.renew(), GEMINI_SESSION_MS);
    }
    this.events.onOpen();
  }

  /** A new Gemini session before Google ends this one, between turns so no words are lost. */
  private renew() {
    if (this.finals.length || this.interim) {
      this.renewSoon = true;
      return;
    }
    this.renewing = true;
    this.ws?.close();
  }

  private onGemini(ws: WebSocket, data: string | ArrayBuffer) {
    if (this.gemini?.provider === 'gemini-live') {
      for (const e of readLive(data)) {
        if (e.kind === 'ready') this.ready(ws);
        else if (e.kind === 'handle') this.handle = e.handle;
        // A new session carries on from the handle, so it need not wait for a quiet moment.
        else if (e.kind === 'leaving') this.renew();
        else if (!this.muted || e.kind !== 'heard') this.events.onLive?.(e);
      }
      return;
    }
    const m = readGemini(data);
    if (m.kind === 'ready') return this.ready(ws);
    if (m.kind === 'leaving') return this.renew();
    if (m.kind === 'words' && !this.muted) this.words(m.text, m.final, false);
  }

  /** Opens the connection again after a drop. A failed token request counts as one more try, not the end. */
  private retry() {
    if (!this.active) return;
    // A pasted key that has never worked gets one more try (without key terms), not three: it is most likely wrong.
    const tries = this.ownKey && !this.everOpened ? 1 : RETRIES;
    if (this.retries++ >= tries) {
      const why = this.refusal ? ` ${this.gemini ? 'Google' : 'Deepgram'} said: ${this.refusal}` : '';
      return this.events.onError(
        this.ownKey && !this.everOpened
          ? `Deepgram did not accept the key in Settings, or could not be reached.${why}`
          : `Lost the connection to speech recognition.${why}`,
      );
    }
    window.clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(
      () => {
        void this.connect().catch((err: Error) => {
          // Stopped while the token was being fetched: nobody is listening any more.
          if (!this.active) return;
          if (this.retries >= tries) this.events.onError(err.message);
          else this.retry();
        });
        // Exponential gaps with random spread (about 15-20 s in all), so a blip in the network is ridden out.
      },
      Math.max(300, Math.random() * Math.min(8000, 500 * 2 ** this.retries)),
    );
  }

  private heard() {
    return [...this.finals, this.interim].filter(Boolean).join(' ').trim();
  }

  private endTurn() {
    window.clearTimeout(this.quietTimer);
    const text = this.finals.join(' ').trim();
    this.finals = [];
    this.interim = '';
    const wasShowing = this.showing;
    this.showing = false;
    if (text) this.gate.closeAfterTurn();
    if (text) this.events.onTurn(text);
    if (this.renewSoon) this.renew();
    // Half-heard words that came to nothing (a noise Deepgram first took for a word): clear them from the screen.
    else if (wasShowing) this.events.onHearing('');
  }

  private onMessage(raw: string) {
    let m: {
      type?: string;
      /** Flux: Update, StartOfTurn, EagerEndOfTurn, TurnResumed or EndOfTurn. */
      event?: string;
      transcript?: string;
      description?: string;
      code?: string;
      is_final?: boolean;
      speech_final?: boolean;
      channel?: { alternatives?: { transcript?: string }[] };
    };
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (m.type === 'Error') {
      this.refusal = m.description || m.code || '';
      return;
    }
    // Words of audio sent just before the microphone was muted: muted means not heard.
    if (this.muted) return;
    if (m.type === 'TurnInfo') return this.onTurnInfo(m.event ?? '', m.transcript?.trim() ?? '');
    if (m.type === 'Results') this.words(m.channel?.alternatives?.[0]?.transcript?.trim() ?? '', Boolean(m.is_final), Boolean(m.speech_final));
    else if (m.type === 'UtteranceEnd') {
      // The pause was noticed from the word timings rather than the audio: end the turn if words are waiting.
      if (this.finals.length) this.endTurn();
    }
  }

  /** Words from Nova or Gemini. `speechFinal`: the service heard the end of the turn. */
  private words(text: string, isFinal: boolean, speechFinal: boolean) {
    if (text) window.clearTimeout(this.quietTimer);
    if (isFinal) {
      if (text) this.finals.push(text);
      this.interim = '';
    } else {
      this.interim = text;
    }
    const all = this.heard();
    if (all) {
      this.showing = true;
      this.events.onHearing(all);
    } else if (this.showing && isFinal) {
      this.showing = false;
      this.events.onHearing('');
    }
    // Push-to-talk released: the first final words after that are the end of the turn.
    if (this.released && isFinal && this.finals.length && !this.interim) {
      window.clearTimeout(this.releaseTimer);
      this.endTurn();
    } else if (speechFinal) this.endTurn();
    // A final segment without an end-of-turn mark (it ended on a comma, say; Gemini never marks one) and then
    // quiet: end the turn after a short silence here.
    else if (isFinal && this.finals.length && !this.interim) {
      window.clearTimeout(this.quietTimer);
      this.quietTimer = window.setTimeout(() => {
        if (this.finals.length && !this.interim) this.endTurn();
      }, TURN_WAIT[this.wait].quietMs);
    }
  }

  /**
   * Flux reports the whole turn so far with each message: Update while the user talks, EndOfTurn when its model
   * hears they have finished (or after ForceEndTurn). Its words are never final before that.
   */
  private onTurnInfo(event: string, text: string) {
    if (event === 'EndOfTurn') {
      window.clearTimeout(this.releaseTimer);
      this.interim = '';
      this.finals = text ? [text] : [];
      return this.endTurn();
    }
    if (event === 'EagerEndOfTurn') return;
    this.interim = text;
    if (text) {
      this.showing = true;
      this.events.onHearing(text);
    }
  }

  setMuted(on: boolean) {
    this.muted = on;
    if (on) this.reset();
    // The microphone processor rests while muted; a timer keeps the connection alive instead.
    this.tap?.port.postMessage(on ? 'pause' : 'run');
    window.clearInterval(this.mutedTimer);
    if (on) this.mutedTimer = window.setInterval(() => this.keepAlive(), 4000);
    else this.gate.clear();
  }

  /** Clears half-heard words, for example after an interruption was handled. */
  reset() {
    window.clearTimeout(this.quietTimer);
    this.finals = [];
    this.interim = '';
    this.showing = false;
  }

  /** Microphone loudness, 0..1. */
  level(): number {
    if (!this.analyser || this.muted) return 0;
    this.analyser.getByteTimeDomainData(this.levelBuf);
    let sum = 0;
    for (const v of this.levelBuf) sum += ((v - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sum / this.levelBuf.length) * 4);
  }

  /** Frequency levels of the microphone, for the voice picture. */
  spectrum(into: Uint8Array<ArrayBuffer>) {
    if (!this.analyser || this.muted) return into.fill(0);
    this.analyser.getByteFrequencyData(into);
  }

  stop() {
    this.active = false;
    window.removeEventListener('online', this.onOnline);
    window.clearTimeout(this.stableTimer);
    window.clearInterval(this.mutedTimer);
    window.clearTimeout(this.quietTimer);
    window.clearTimeout(this.releaseTimer);
    window.clearTimeout(this.retryTimer);
    window.clearTimeout(this.sessionTimer);
    this.renewing = false;
    this.handle = '';
    this.gate.clear();
    this.backlog = [];
    this.finals = [];
    this.interim = '';
    this.tap?.disconnect();
    this.tap = null;
    this.source?.disconnect();
    this.source = null;
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) {
      try {
        if (!this.gemini) this.ws.send(JSON.stringify({ type: 'CloseStream' }));
      } catch {
        // Not open yet.
      }
      this.ws.close();
    }
    this.ws = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.sink?.disconnect();
    this.sink = null;
    if (this.ctx) releaseAudio();
    this.ctx = null;
    flushVoiceUsage();
  }
}
