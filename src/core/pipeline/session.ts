import { getSettings, subscribe } from '../app/settings.ts';
import { type Earcon, playEarcon } from './earcons.ts';

/** A soft sound for a change of turn, when the user has them on. */
function cue(kind: Earcon) {
  if (getSettings().earcons) playEarcon(kind);
}

import { voiceDebug } from '../app/config.ts';
import { startTalkCost } from '../app/cost.ts';
import { routes } from '../app/status.ts';
import type { LiveEvent, LiveRequest } from '../providers/gemini-live.ts';
import { Listener } from './listener.ts';
import { SentenceSplitter } from './sentences.ts';
import { Speaker } from './speaker.ts';

/*
 * One spoken conversation: the microphone (Deepgram), the answer (written by whoever handles onTurn), and the
 * voice (Sarvam). It decides whose turn it is:
 *  - listening: waiting for the user;
 *  - hearing: the user is talking (their words show as they come);
 *  - thinking: the turn ended and the answer is being written;
 *  - speaking: the answer is being said, sentence by sentence, while the rest is still being written.
 * Talking over the agent stops it at once. Its own voice coming back through the speakers is ignored by
 * comparing what was heard with what is being said.
 *
 * With Gemini Live (start's `live`), one Google session hears, answers and speaks: its words and audio come
 * through the listener, the user's turn is what it heard before it began to answer, and talking over it is
 * noticed by Google itself (`interrupted`).
 *
 * Framework-free. React uses it through useVoiceAgent(); anything else can subscribe() and read state().
 */

/** What a Gemini Live session tells whoever answers. `turn` is the user's words, once the answer to them starts. */
export type LiveAnswer = Extract<LiveEvent, { kind: 'said' | 'tools' | 'cancelled' | 'interrupted' | 'done' | 'usage' }> | { kind: 'turn'; text: string };

/** Copies the user's voice settings onto a speaker. Changes apply from the next sentence. */
export function applyVoiceSettings(sp: Speaker) {
  const s = getSettings();
  sp.voice = s.voice;
  sp.hindiVoice = s.voiceHindi;
  sp.speed = s.voiceSpeed;
  sp.model = s.ttsModel;
  sp.shape = { pitch: s.voicePitch, loudness: s.voiceLoudness, expressive: s.voiceExpressive, preprocess: s.ttsPreprocess };
}

export type VoicePhase = 'off' | 'starting' | 'listening' | 'hearing' | 'thinking' | 'speaking' | 'muted' | 'error';

const norm = (t: string) =>
  t
    .toLowerCase()
    // \p{M} keeps Hindi vowel signs (the ा in हाँ) inside their word instead of splitting it.
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

const FILLERS = new Set(['uh', 'um', 'umm', 'uhm', 'hmm', 'hm', 'mm', 'mmm', 'ah', 'er', 'erm', 'huh']);
/** Words a listener says to show they are following, in English and Hindi. */
const BACKCHANNEL = new Set([
  ...FILLERS,
  'mhm',
  'ok',
  'okay',
  'yeah',
  'yes',
  'yep',
  'right',
  'sure',
  'got',
  'it',
  'i',
  'see',
  'cool',
  'nice',
  'haan',
  'han',
  'ha',
  'ji',
  'achha',
  'accha',
  'acha',
  'theek',
  'thik',
  'hai',
  'हाँ',
  'हां',
  'जी',
  'अच्छा',
  'ठीक',
  'है',
]);

/**
 * True for "okay", "yeah, right", "haan ji": the user showing they follow, not asking the agent to stop.
 * While the agent talks these are let pass, the way a person keeps talking when someone nods along.
 */
export function isBackchannel(heard: string): boolean {
  const words = norm(heard);
  return words.length > 0 && words.length <= 3 && words.every((w) => BACKCHANNEL.has(w));
}

/**
 * True when what the microphone heard is the user, not the agent's own voice from the speakers.
 * `echo` is the share of heard words that were also said, at or above which it counts as an echo. Just after
 * the agent stops, a stricter value is used, so a reply that reuses its words ("yes, an example") still counts.
 */
export function isBargeIn(heard: string, beingSaid: string, echo = 0.6): boolean {
  const words = norm(heard);
  if (!words.length) return false;
  // A lone filler sound ("uh", "hmm") is not worth stopping for. A short word is: "no", "why", "wait".
  if (words.length === 1 && FILLERS.has(words[0])) return false;
  if (!beingSaid) return true;
  const said = new Set(norm(beingSaid));
  const echoed = words.filter((w) => said.has(w)).length;
  return echoed / words.length < echo;
}

export function micMessage(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'The microphone is blocked for this site. Allow it in the browser’s site settings, then try again.';
  if (name === 'NotFoundError') return 'No microphone was found.';
  return (e as Error)?.message || 'Could not start the microphone.';
}

/**
 * A quiet room sends no audio, so it costs nothing and the microphone can stay on. A noisy one does send audio
 * (the gate takes the noise for speech) without anyone saying a word: after this long of that, it pauses itself.
 */
export const QUIET_PAUSE_MS = 120_000;
/** And after this long with no words at all, it pauses anyway: a microphone left on by mistake. */
export const IDLE_PAUSE_MS = 600_000;

export interface AnswerSink {
  /** The answer so far (the whole text of this round). */
  text: (full: string) => void;
  /** A tool round ended: say what was written before it ("Let me check."). */
  round: () => void;
  /** The answer is complete. */
  end: () => void;
  /** Says a short line now if nothing is being said ("One moment."), for a slow tool. */
  aside: (line: string) => void;
  /** A fixed line from the app ("Added it."), said now and saved for next time. */
  fixed: (line: string) => void;
}

export interface SessionHandlers {
  /** The user finished speaking. `merge` is true when they added to a question that was still being answered. */
  onTurn: (text: string, merge: boolean) => void;
  /** The user talked over the agent: stop writing the answer. */
  onInterrupt: () => void;
  /** Gemini Live only. */
  onLive?: (e: LiveAnswer) => void;
}

/** Voice failures in a row before answers go on as text only. */
const VOICE_FAILS_TO_STOP = 3;

export interface SessionState {
  phase: VoicePhase;
  /** Words heard in the current turn, still changing. */
  heard: string;
  error: string;
  muted: boolean;
  /** When the microphone opened (ms), 0 when off. */
  startedAt: number;
  /** The microphone paused itself after a long quiet (or noise with no words). */
  pausedForQuiet: boolean;
  /** It will pause itself in a few seconds unless someone speaks or presses Keep listening. */
  pauseSoon: boolean;
  /** The connection to speech recognition dropped and is coming back. Words said meanwhile are kept. */
  reconnecting: boolean;
  /** Push-to-talk is on for this conversation. */
  pushToTalk: boolean;
  /** Push-to-talk: the talk key or button is held down. */
  holding: boolean;
  /** On hold: the microphone is off and nothing is said aloud, but the conversation stays open. */
  paused: boolean;
  /** It went on hold by itself because headphones or speakers were unplugged mid-answer. */
  deviceChanged: boolean;
  /** How long the last spoken turn took, stage by stage. */
  lastTurn: TurnTiming | null;
  /** The voice failed several times in a row: answers are shown as text only until retryVoice(). */
  voiceOff: boolean;
}

/** How long one spoken turn took, stage by stage, in milliseconds. */
export interface TurnTiming {
  /** From the last sound of the user's voice to the end of the turn: waiting for the final words. */
  hearMs: number;
  /** End of the turn to the model's first words, tool rounds included. */
  modelMs: number;
  /** The model's first words to the first piece handed to the voice. */
  pieceMs: number;
  /** That piece to its first sound: the speech request and playback. */
  voiceMs: number;
  /** The last sound of the user's voice to the agent's first sound. */
  totalMs: number;
  /** Time spent inside tools, and model rounds that ended in a tool call. */
  toolMs: number;
  toolRounds: number;
  /** Part of voiceMs: how long the speech service took to start answering that piece. */
  voiceWaitMs?: number;
}

interface TurnClock {
  speechEnd: number;
  turnEnd: number;
  model?: number;
  piece?: number;
  claimed?: boolean;
  toolMs: number;
  toolRounds: number;
}

/** How long before the automatic pause the warning shows. */
export const PAUSE_WARNING_MS = 15_000;

export class VoiceSession {
  private s: SessionState = {
    phase: 'off',
    heard: '',
    error: '',
    muted: false,
    startedAt: 0,
    pausedForQuiet: false,
    pauseSoon: false,
    reconnecting: false,
    pushToTalk: false,
    holding: false,
    paused: false,
    deviceChanged: false,
    lastTurn: null,
    voiceOff: false,
  };
  private clock: TurnClock | null = null;
  private recent: TurnTiming[] = [];
  /** Undone when the conversation ends: watching the settings and the audio devices. */
  private cleanups: (() => void)[] = [];
  private subs = new Set<() => void>();
  private lastActivity = 0;
  private listener: Listener | null = null;
  private speaker: Speaker | null = null;
  private answering = false;
  private cancelled = false;
  private mergeNext = false;
  // Bumped by every start and stop: a start that was overtaken while it waited for the mic gives up.
  private startGen = 0;
  // Bumped by every interruption and every new answer: an older answer that is still finishing stays silent.
  private answerGen = 0;
  private quietTimer = 0;
  /** Voice failures in a row; a piece that sounds resets it. */
  private voiceFails = 0;
  /** This conversation is with Gemini Live. */
  private live = false;
  /** Gemini Live: the user's final words since the last answer began. */
  private liveHeard = '';
  /** Gemini Live: the answer to the current turn has begun. */
  private liveAnswer = false;
  /** Gemini Live: the answer was stopped here; the rest of it that still arrives is dropped. */
  private liveDrop = false;

  constructor(public handlers: SessionHandlers) {}

  subscribe = (l: () => void) => {
    this.subs.add(l);
    return () => this.subs.delete(l);
  };

  state = (): SessionState => this.s;

  private set(patch: Partial<SessionState>) {
    this.s = { ...this.s, ...patch };
    if (patch.phase !== undefined) this.watchQuiet();
    this.subs.forEach((l) => l());
  }

  private get phase() {
    return this.s.phase;
  }

  private setPhase(p: VoicePhase) {
    if (this.s.phase !== p) this.set({ phase: p });
  }

  private active() {
    return !['off', 'error', 'starting'].includes(this.phase);
  }

  /** True while a conversation runs. */
  isOn = () => this.phase !== 'off' && this.phase !== 'error';

  // After an answer: back to listening once nothing is being written or said.
  private settle() {
    if (!this.active()) return;
    if (this.phase === 'hearing') return;
    if (!this.answering && !this.speaker?.speaking) this.setPhase(this.listener?.muted ? 'muted' : 'listening');
  }

  interrupt = () => {
    if (this.live && this.liveAnswer) this.liveDrop = true;
    const wasThinking = this.phase === 'thinking' && !this.speaker?.speaking;
    this.cancelled = true;
    this.answerGen++;
    this.speaker?.stop();
    if (this.answering) {
      this.answering = false;
      // Nothing was said yet, so the new words most likely finish the same question.
      this.mergeNext = wasThinking;
      this.handlers.onInterrupt();
    }
  };

  stop = () => {
    if (this.isOn() && this.phase !== 'starting') cue('stop');
    this.cleanups.forEach((f) => f());
    this.cleanups = [];
    this.startGen++;
    this.answerGen++;
    this.cancelled = true;
    if (this.answering) this.handlers.onInterrupt();
    this.answering = false;
    this.listener?.stop();
    this.listener = null;
    this.speaker?.close();
    this.speaker = null;
    this.set({
      heard: '',
      startedAt: 0,
      pausedForQuiet: false,
      pauseSoon: false,
      reconnecting: false,
      holding: false,
      paused: false,
      deviceChanged: false,
      muted: false,
      phase: 'off',
    });
  };

  /**
   * Hold (true): stop talking, turn the microphone off and say nothing more, without ending the conversation.
   * Resume (false) opens the microphone again.
   */
  pause = (on: boolean) => {
    if (!this.active() || this.s.paused === on) return;
    if (on) {
      this.interrupt();
      this.setMuted(true);
      this.set({ paused: true, pauseSoon: false });
    } else this.setMuted(false);
  };

  /** Push-to-talk: the talk key or button went down (true) or up (false). Pressing it stops the agent talking. */
  hold = (on: boolean) => {
    const l = this.listener;
    if (!l || !this.s.pushToTalk || this.s.holding === on || !this.active()) return;
    if (on && (this.phase === 'speaking' || this.phase === 'thinking' || this.speaker?.speaking)) this.interrupt();
    if (on && this.s.muted) this.setMuted(false);
    l.hold(on);
    this.lastActivity = Date.now();
    this.set({ holding: on });
  };

  /** The user wants the microphone to stay on: forget the quiet so far. */
  /** Turns the voice back on after it failed several times in a row. */
  retryVoice = () => {
    this.voiceFails = 0;
    this.set({ voiceOff: false, error: '' });
  };

  keepListening = () => {
    this.lastActivity = Date.now();
    if (this.s.pauseSoon) this.set({ pauseSoon: false });
  };

  /** True while a Gemini Live conversation runs. */
  isLive = () => this.live && this.isOn();

  /** Gemini Live: sends a message to the session. False when it isn't open. */
  sendLive = (message: string) => this.listener?.sendLive(message) ?? false;

  /**
   * Opens the microphone and the voice. `keyterms` are words the recognizer should expect (names, jargon).
   * `live`: talk with Gemini Live instead; it gives what the page sends for each session.
   */
  start = async (keyterms: string[] = [], live?: () => Promise<LiveRequest>) => {
    if (this.phase !== 'off' && this.phase !== 'error') return;
    const gen = ++this.startGen;
    this.live = Boolean(live);
    this.liveHeard = '';
    this.liveAnswer = false;
    this.liveDrop = false;
    startTalkCost();
    this.lastActivity = Date.now();
    const st = getSettings();
    this.set({
      error: '',
      heard: '',
      pausedForQuiet: false,
      pauseSoon: false,
      reconnecting: false,
      holding: false,
      paused: false,
      deviceChanged: false,
      voiceOff: false,
      pushToTalk: st.pushToTalk,
      phase: 'starting',
    });
    this.voiceFails = 0;
    const speaker = new Speaker(st.voice, st.voiceSpeed);
    applyVoiceSettings(speaker);
    speaker.onSpeaking = (on) => {
      if (this.speaker !== speaker) return;
      this.lastActivity = Date.now();
      if (on) {
        if (this.phase === 'thinking' || this.phase === 'listening') this.setPhase('speaking');
      } else this.settle();
    };
    speaker.onError = (m) => {
      if (this.speaker !== speaker) return;
      // Several failures in a row: stop trying for now and go on in text, instead of failing on every sentence.
      if (++this.voiceFails >= VOICE_FAILS_TO_STOP && !this.s.voiceOff) {
        speaker.stop();
        this.set({ voiceOff: true, error: 'The voice is not working just now, so answers are shown as text. Press Try again to hear them.' });
      } else if (!this.s.voiceOff) this.set({ error: m });
    };
    speaker.onSound = (at, waitMs) => {
      if (this.speaker !== speaker) return;
      this.voiceFails = 0;
      this.finishClock(at, waitMs);
    };
    // Set before the audio is unlocked: an answer asked for with a button can start arriving meanwhile.
    this.speaker = speaker;
    await speaker.unlock();
    // Ended (or ended and started again) while the audio was starting: do not open the microphone after all.
    if (gen !== this.startGen || (this.phase as VoicePhase) !== 'starting') {
      speaker.close();
      if (this.speaker === speaker) this.speaker = null;
      return;
    }

    // What the microphone may be hearing of the agent's own voice, and how much of it makes an echo.
    // Decided by the voice itself, not the phase: an answer can be playing before the phase says "speaking".
    const echo = () => (speaker.speaking || speaker.justSaid() ? speaker.echoOf() : '');
    const echoShare = () => (speaker.speaking ? 0.6 : 0.85);
    const mine = () => this.listener === listener;
    // The agent is in the middle of an answer: playing, or between two sentences of it.
    const holdsFloor = () => speaker.speaking || this.phase === 'speaking';
    const listener: Listener = new Listener(
      {
        onOpen: () => {
          if (!mine()) return;
          if (this.s.reconnecting) this.set({ reconnecting: false });
          if (this.phase !== 'starting') return;
          if (!this.s.startedAt) this.set({ startedAt: Date.now() });
          cue('start');
          if (speaker.speaking) this.setPhase('speaking');
          else if (this.answering) this.setPhase('thinking');
          else this.setPhase(listener.muted ? 'muted' : 'listening');
        },
        onHearing: (text) => {
          if (!mine()) return;
          const p = this.phase;
          // The words came to nothing: back to whatever was happening before.
          if (!text) {
            this.set({ heard: '' });
            if (p === 'hearing') this.setPhase(speaker.speaking ? 'speaking' : this.answering ? 'thinking' : listener.muted ? 'muted' : 'listening');
            return;
          }
          this.lastActivity = Date.now();
          const said = echo();
          // The agent's own voice from the speakers: forget those words so they never become a turn.
          if (said && !isBargeIn(text, said, echoShare())) return listener.reset();
          // "Okay", "yeah" while the agent talks: the user is following, so it keeps going.
          if (holdsFloor() && isBackchannel(text)) return listener.reset();
          // Talking over the agent is turned off (a loud room): it finishes, and the words are dropped.
          if (holdsFloor() && !getSettings().bargeIn) return listener.reset();
          if (p === 'speaking' || p === 'thinking') {
            if (!isBargeIn(text, '')) return;
            this.interrupt();
          }
          this.set({ heard: text });
          this.setPhase('hearing');
        },
        onTurn: (text) => {
          if (!mine()) return;
          const p = this.phase;
          // The last words of an answer can come back through the speakers just after it ends.
          const said = echo();
          if (said && !isBargeIn(text, said, echoShare())) return;
          if (holdsFloor() && isBackchannel(text)) return;
          if (holdsFloor() && !getSettings().bargeIn) return;
          // A lone "uh" is not a question.
          if (!isBargeIn(text, '')) return;
          // A finished phrase can arrive without any half-heard words first: stop the answer here too.
          if (p === 'speaking' || p === 'thinking' || speaker.speaking) this.interrupt();
          const merge = this.mergeNext;
          this.mergeNext = false;
          this.cancelled = false;
          this.answering = true;
          const now = performance.now();
          this.clock = { speechEnd: Math.min(now, listener.lastVoiceAt || now), turnEnd: now, toolMs: 0, toolRounds: 0 };
          cue('end');
          this.set({ heard: '', error: '', phase: 'thinking' });
          this.handlers.onTurn(text, merge);
        },
        onReconnecting: () => {
          if (mine()) this.set({ reconnecting: true });
        },
        onLive: (e) => {
          if (mine()) this.onLive(e, speaker, listener);
        },
        onError: (m) => {
          // An old conversation's microphone failing late must not end the one running now.
          if (!mine()) return;
          this.stop();
          this.set({ error: m, phase: 'error' });
        },
      },
      keyterms,
      live,
    );
    this.listener = listener;
    this.cleanups.forEach((f) => f());
    // A different microphone chosen in the settings mid-conversation: switch to it.
    this.cleanups = [
      subscribe(() => {
        if (mine()) void listener.useMic(getSettings().micId).catch((e) => console.warn('[voice-agent] could not switch the microphone:', e));
      }),
      this.watchOutputs(speaker, mine),
    ];
    try {
      await listener.start({ micId: st.micId, pushToTalk: st.pushToTalk });
      // Ended while the browser asked for the microphone.
      if (gen !== this.startGen) {
        listener.stop();
        speaker.close();
      }
    } catch (e) {
      listener.stop();
      speaker.close();
      if (gen !== this.startGen) return;
      this.listener = null;
      this.speaker = null;
      this.set({ error: micMessage(e), phase: 'error' });
    }
  };

  private onLive(e: LiveEvent, speaker: Speaker, listener: Listener) {
    const answer = () => {
      if (this.liveAnswer) return;
      this.liveAnswer = true;
      this.answering = true;
      const text = this.liveHeard;
      this.liveHeard = '';
      const now = performance.now();
      this.clock = { speechEnd: Math.min(now, listener.lastVoiceAt || now), turnEnd: now, toolMs: 0, toolRounds: 0 };
      if (text) cue('end');
      this.set({ heard: '', error: '', phase: speaker.speaking ? 'speaking' : 'thinking' });
      this.handlers.onLive?.({ kind: 'turn', text });
    };
    const over = () => {
      this.answering = false;
      this.liveAnswer = false;
      this.liveDrop = false;
    };
    switch (e.kind) {
      case 'heard': {
        if (!e.text.trim()) return;
        this.lastActivity = Date.now();
        if (e.final) this.liveHeard = `${this.liveHeard} ${e.text}`.trim();
        this.set({ heard: e.final ? this.liveHeard : `${this.liveHeard} ${e.text}`.trim() });
        if (!speaker.speaking) this.setPhase('hearing');
        return;
      }
      case 'audio':
        if (this.liveDrop) return;
        answer();
        if (!this.s.paused && !this.s.voiceOff) speaker.play(e.data);
        return;
      case 'said':
      case 'tools':
        if (this.liveDrop) return;
        answer();
        return this.handlers.onLive?.(e);
      case 'interrupted':
        speaker.stop();
        over();
        this.handlers.onLive?.(e);
        return this.settle();
      case 'done':
        over();
        this.handlers.onLive?.(e);
        return this.settle();
      case 'cancelled':
      case 'usage':
        return this.handlers.onLive?.(e);
    }
  }

  /** For an answer asked for in words (typed, a button, or a spoken turn). Feed it the text as it streams. */
  beginAnswer = (): AnswerSink => {
    this.cancelled = false;
    this.answering = true;
    const gen = ++this.answerGen;
    const mine = () => gen === this.answerGen;
    this.lastActivity = Date.now();
    if (this.s.error) this.set({ error: '' });
    // A typed question while the last answer is still being said: the new one replaces it,
    // instead of waiting in line behind it.
    if (this.speaker?.speaking) this.speaker.stop();
    this.speaker?.newAnswer();
    if (this.active()) this.setPhase('thinking');
    const split = new SentenceSplitter();
    let base = 0;
    // This answer belongs to the spoken turn that just ended (not to a typed question asked later).
    const clock = this.clock && !this.clock.claimed && performance.now() - this.clock.turnEnd < 3000 ? this.clock : null;
    if (clock) clock.claimed = true;
    const say = (pieces: string[], keep = false) => {
      if (this.cancelled || !mine() || this.s.paused) return;
      const sp = this.speaker;
      if (!sp) return;
      if (this.s.voiceOff) return;
      if (routes().tts === 'none') return;
      if (clock && !clock.piece && pieces.some((p) => p.trim())) clock.piece = performance.now();
      applyVoiceSettings(sp);
      pieces.forEach((p) => sp.say(p, { keep }));
    };
    return {
      text: (full) => {
        if (full.length < base) base = 0;
        if (clock && !clock.model && full.trim()) clock.model = performance.now();
        const delta = full.slice(base);
        base = full.length;
        if (delta) say(split.push(delta));
      },
      round: () => {
        say(split.flush());
        base = 0;
        if (clock) clock.toolRounds++;
      },
      aside: (line) => {
        // Only into a silence: never on top of words still being said.
        // A bridge line is one of a few fixed ones: saved after its first use, it plays at once and costs nothing.
        if (!this.speaker?.speaking) say([line], true);
      },
      fixed: (line) => {
        say(split.flush());
        base = 0;
        if (clock && !clock.model && line.trim()) clock.model = performance.now();
        say([line], true);
      },
      end: () => {
        // An answer that was talked over, or replaced by a newer one, ends quietly and changes nothing.
        if (!mine()) return;
        say(split.flush());
        this.answering = false;
        this.settle();
      },
    };
  };

  setMuted = (on: boolean) => {
    const l = this.listener;
    if (!l) return;
    l.setMuted(on);
    this.lastActivity = Date.now();
    this.set({ muted: on, heard: '', ...(on ? {} : { pausedForQuiet: false, paused: false, deviceChanged: false }) });
    if (on && (this.phase === 'listening' || this.phase === 'hearing')) this.setPhase('muted');
    if (!on && this.phase === 'muted') this.setPhase('listening');
  };

  levels = () => ({ mic: this.listener?.level() ?? 0, out: this.speaker?.level() ?? 0 });

  /** Frequency levels of whoever is talking now: the agent while it speaks, otherwise the microphone. */
  spectrum = (into: Uint8Array<ArrayBuffer>) => {
    if (this.phase === 'speaking' && this.speaker) this.speaker.spectrum(into);
    else if (this.listener) this.listener.spectrum(into);
    else into.fill(0);
  };

  /** True while microphone audio is being sent to Deepgram, which is the part of listening that costs. */
  sending = () => this.listener?.sending() ?? false;

  // Headphones or speakers unplugged while an answer plays: hold, so private words do not come out of the
  // laptop's speakers. Browsers that do not list outputs (Firefox, Safari) never trigger it.
  private watchOutputs(speaker: Speaker, mine: () => boolean): () => void {
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md?.enumerateDevices || !md.addEventListener) return () => {};
    let outs = -1;
    const count = () =>
      md
        .enumerateDevices()
        .then((all) => all.filter((d) => d.kind === 'audiooutput').length)
        .catch(() => -1);
    void count().then((n) => (outs = n));
    const changed = () =>
      void count().then((n) => {
        const lost = outs > 0 && n >= 0 && n < outs;
        outs = n;
        if (lost && mine() && (speaker.speaking || this.answering)) {
          this.pause(true);
          this.set({ deviceChanged: true });
        }
      });
    md.addEventListener('devicechange', changed);
    return () => md.removeEventListener('devicechange', changed);
  }

  /** Time spent inside a tool during the current spoken turn. */
  noteTool = (ms: number) => {
    if (this.clock) this.clock.toolMs += ms;
  };

  /** The last 20 spoken turns, oldest first. */
  timings = (): TurnTiming[] => [...this.recent];

  // The first sound of the answer to a spoken turn: work out how long each stage took.
  private finishClock(soundAt: number, waitMs?: number) {
    const c = this.clock;
    if (!c?.claimed) return;
    this.clock = null;
    const model = c.model ?? c.piece ?? soundAt;
    const piece = c.piece ?? soundAt;
    const t: TurnTiming = {
      hearMs: Math.round(c.turnEnd - c.speechEnd),
      modelMs: Math.round(Math.max(0, model - c.turnEnd)),
      pieceMs: Math.round(Math.max(0, piece - model)),
      voiceMs: Math.round(Math.max(0, soundAt - piece)),
      totalMs: Math.round(soundAt - c.speechEnd),
      toolMs: Math.round(c.toolMs),
      toolRounds: c.toolRounds,
      ...(waitMs !== undefined ? { voiceWaitMs: Math.round(waitMs) } : {}),
    };
    this.recent = [...this.recent.slice(-19), t];
    this.set({ lastTurn: t });
    if (voiceDebug())
      console.info(
        `[voice-agent] ${t.totalMs} ms to first sound: hearing ${t.hearMs} · model ${t.modelMs}${t.toolRounds ? ` (tools ${t.toolMs}, ${t.toolRounds} round)` : ''} · first piece ${t.pieceMs} · voice ${t.voiceMs}${t.voiceWaitMs !== undefined ? ` (service ${t.voiceWaitMs})` : ''}`,
      );
  }

  /** The part of the current answer the user has already heard. */
  spoken = () => this.speaker?.spoken() ?? '';

  // Nobody has said anything for a while: warn, then pause the microphone, and say so. With push-to-talk
  // nothing is sent until the key is held, so there is nothing to pause.
  private watchQuiet() {
    if (this.phase !== 'listening' || this.s.pushToTalk) {
      if (this.quietTimer) window.clearInterval(this.quietTimer);
      this.quietTimer = 0;
      if (this.s.pauseSoon) this.set({ pauseSoon: false });
      return;
    }
    if (this.quietTimer) return;
    this.quietTimer = window.setInterval(() => {
      const quiet = Date.now() - this.lastActivity;
      // Audio went to Deepgram well after the last words: noise is being paid for.
      const noisy = (this.listener?.lastSentAt ?? 0) > this.lastActivity + 5000;
      const limit = noisy ? QUIET_PAUSE_MS : IDLE_PAUSE_MS;
      if (this.phase !== 'listening') return;
      if (quiet > limit) {
        this.setMuted(true);
        this.set({ pausedForQuiet: true, pauseSoon: false });
      } else if (quiet > limit - PAUSE_WARNING_MS) {
        if (!this.s.pauseSoon) this.set({ pauseSoon: true });
      } else if (this.s.pauseSoon) this.set({ pauseSoon: false });
    }, 2500);
  }
}
