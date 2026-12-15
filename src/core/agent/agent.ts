import { probeServer } from '../app/status.ts';
import { appendSpoken, scriptLanguage } from '../pipeline/sentences.ts';
import { type AnswerSink, type LiveAnswer, VoiceSession } from '../pipeline/session.ts';
import { type LiveCall, type LiveRequest, liveText, liveToolReply } from '../providers/gemini-live.ts';
import { AgentError, type ChatMessage, type StreamResult, streamChat, type ToolCall, type ToolSpec } from './chat.ts';
import { TOOL_RULES, VOICE_RULES } from './prompts.ts';
import { parseJsonStrings, stableJson, stringify, validateArgs, wrapTag } from './tool-args.ts';
import type { AgentOptions, AgentState, AgentStep, AgentTool, AskOptions, ToolContext, Turn } from './types.ts';
import { voiceSpeedTool } from './voice-controls.ts';

export type * from './types.ts';
export { voiceSpeedTool } from './voice-controls.ts';

/*
 * The conversation: what the user said, what the agent answered, and the agent's tools. Typed and spoken
 * questions go through the same loop. The model may call tools a few rounds before it answers in words.
 * When the question was spoken, the answer streams into the voice sentence by sentence while it is written.
 *
 * Each app gives the agent its own system prompt, its own context (what is on screen right now) and its own
 * tools. Nothing here knows about any one app.
 *
 * When the server says talking goes to Gemini Live, a spoken conversation is one Google session instead: it gets
 * the same instructions and tools when it opens, its words fill the same turns, and its tool calls run here the
 * same way (steps, undo, a yes first). Typed questions during it go to it too; what is on screen is sent between
 * answers when it has changed.
 */

/** How long a tool may run before the agent says it is working on it. */
export const BRIDGE_AFTER_MS = 700;
const BRIDGE_LINES = {
  en: ['One moment.', 'Checking that now.', 'Just a second.', 'Working on it.'],
  hi: ['एक पल।', 'बस एक सेकंड।', 'अभी देखते हैं।'],
};

const MAX_INPUT_CHARS = 1200;
const MAX_CONTEXT_CHARS = 6000;
const MAX_TOOL_RESULT_CHARS = 4000;
const MAX_TOOL_CALLS_PER_ROUND = 4;
const MAX_UNDOS = 20;
const STREAM_THROTTLE_MS = 50;

interface AwaitingConfirm {
  stepId: number;
  tool: string;
  args: string;
  parsedArgs: Record<string, unknown>;
  callId: string;
  question: string;
  spoken: boolean;
  lang: 'hi' | 'en';
}

/** The same action said again: a model often changes only the case or spacing of a word when it repeats a call. */
const looseArgs = (json: string) => json.toLowerCase().replace(/\s+/g, ' ');

export class VoiceAgent {
  readonly session: VoiceSession;
  private st: AgentState = { turns: [], busy: false, confirm: null };
  /** The action the last answer asked about, with its arguments. Only the next question may approve it. */
  private awaiting: AwaitingConfirm | null = null;
  private undos = new Map<number, () => unknown>();
  /** Things that happened outside a question (an Undo), told to the model with the next one. */
  private notes: string[] = [];
  private subs = new Set<() => void>();
  private abort: AbortController | null = null;
  private pending: Promise<void> | null = null;
  private queued: { text: string; merge: boolean } | null = null;
  private nextId = 1;
  private bridgeTurn = 0;
  /** Gemini Live: the answer being given, and the action its turn may approve. */
  private liveNow: { answerId: number; awaiting: AwaitingConfirm | null; ctrl: AbortController; more?: boolean } | null = null;
  /** Gemini Live: tool calls still running, so Google can take one back. */
  private liveCalls = new Map<string, AbortController>();
  /** Gemini Live: a typed question waiting for its answer. */
  private liveTyped = false;
  /** Gemini Live: the page context the session was last told. */
  private liveContext = '';

  /** The app's tools, plus the built-in ones for a spoken conversation. */
  private toolList(spoken: boolean): AgentTool<any, any>[] {
    const own = this.options.tools ?? [];
    return spoken && this.options.voiceControls !== false && !own.some((t) => t.name === voiceSpeedTool.name) ? [...own, voiceSpeedTool] : own;
  }

  private bridgeLine(lang: 'hi' | 'en'): string {
    const b = this.options.toolBridge;
    const custom = typeof b === 'object' ? b[lang] : undefined;
    const lines = custom?.length ? custom : BRIDGE_LINES[lang];
    return lines[this.bridgeTurn++ % lines.length];
  }

  constructor(public options: AgentOptions) {
    this.session = new VoiceSession({
      onTurn: (text, merge) => void this.voiceTurn(text, merge),
      onInterrupt: () => this.abort?.abort(),
      onLive: (e) => this.onLive(e),
    });
  }

  subscribe = (l: () => void) => {
    this.subs.add(l);
    return () => this.subs.delete(l);
  };

  state = (): AgentState => this.st;

  private set(patch: Partial<AgentState>) {
    this.st = { ...this.st, ...patch };
    this.subs.forEach((l) => l());
  }

  keyterms(): string[] {
    const k = this.options.keyterms;
    return [...new Set((typeof k === 'function' ? k() : (k ?? [])).filter((t) => t && t.length <= 30))].slice(0, 40);
  }

  /** Opens the microphone and the voice, or a Gemini Live conversation when the server says so. */
  startVoice = async () => {
    const server = await probeServer();
    return this.session.start(this.keyterms(), server.live ? this.liveRequest : undefined);
  };

  /** Ends the spoken conversation. The written thread stays. */
  stopVoice = () => this.session.stop();

  /** Stops the answer being written (and said). */
  stopAnswer = () => {
    this.abort?.abort();
    this.session.interrupt();
    this.finishLive();
  };

  /** Forgets the conversation. */
  clear = () => {
    this.abort?.abort();
    this.awaiting = null;
    this.undos.clear();
    this.notes = [];
    this.liveNow = null;
    this.liveTyped = false;
    this.liveCalls.clear();
    this.set({ turns: [], confirm: null });
    // A Live session keeps the instructions and tools it opened with: open a new one for what comes next.
    if (this.session.isLive()) {
      this.session.stop();
      void this.startVoice();
    }
  };

  /**
   * Tells the model something that happened outside a question (a yes given elsewhere). In a Live call it hears it
   * at once and answers; otherwise it is told with the next question.
   */
  tell = (text: string) => {
    if (this.session.isLive() && this.session.sendLive(liveText(`(${text})`, true))) return;
    this.notes.push(text);
  };

  /** Answers the waiting question from a button. Yes runs the action directly; no cancels without a model call. */
  answerConfirm = async (yes: boolean): Promise<void> => {
    const c = this.st.confirm;
    const a = this.awaiting;
    if (!c) return;
    this.awaiting = null;
    if (this.session.isLive()) return this.answerConfirmLive(yes, c.stepId, c.question, a);
    if (!yes) {
      this.setStep(c.stepId, { status: 'failed', label: `Cancelled: ${c.question}` });
      this.notes.push(`The user cancelled "${c.question}", so ${c.tool} was not run.`);
      const cancelled: Turn = { id: this.nextId++, role: 'assistant', text: 'Cancelled.', spoken: a?.spoken ?? this.session.isOn() };
      this.set({ confirm: null, turns: [...this.st.turns, cancelled] });
      return;
    }
    this.set({ confirm: null });
    if (!a || a.stepId !== c.stepId) return;
    await this.runConfirmed(a);
  };

  private async waitBusy() {
    if (this.st.busy) {
      this.abort?.abort();
      while (this.st.busy && this.pending) await this.pending;
    }
  }

  private async runConfirmed(a: AwaitingConfirm): Promise<void> {
    await this.waitBusy();
    let finished!: () => void;
    this.pending = new Promise<void>((r) => (finished = r));
    const o = this.options;
    const spoken = a.spoken;
    const before = this.st.turns;
    const answer: Turn = { id: this.nextId++, role: 'assistant', text: '', spoken, pending: true };
    let current = [...before, answer];
    this.set({ turns: current, busy: true });

    const update = (patch: Partial<Turn>) => {
      const i = current.findIndex((t) => t.id === answer.id);
      if (i < 0) return;
      current = current.map((t, n) => (n === i ? { ...t, ...patch } : t));
      if (this.st.turns.some((t) => t.id === answer.id)) this.set({ turns: this.st.turns.map((t) => (t.id === answer.id ? current[i] : t)) });
    };

    const ctrl = new AbortController();
    this.abort = ctrl;
    const tools = this.toolList(spoken);
    const specs: ToolSpec[] = tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters ?? { type: 'object', properties: {} } },
    }));
    const sink = spoken ? this.session.beginAnswer() : null;
    const steps: AgentStep[] = [{ id: -1, tool: a.tool, label: '', ok: false, status: 'running' }];
    let bridged = false;
    const bridge =
      sink && o.toolBridge !== false
        ? () => {
            if (bridged || ctrl.signal.aborted) return;
            bridged = true;
            sink.aside(this.bridgeLine(a.lang));
          }
        : undefined;

    try {
      const call: ToolCall = { id: a.callId, type: 'function', function: { name: a.tool, arguments: JSON.stringify(a.parsedArgs) } };
      let reply: string | undefined;
      const result = await this.runTool(
        call,
        { spoken, signal: ctrl.signal },
        a,
        (step) => {
          steps[0] = step;
          update({ steps: [...steps] });
        },
        tools,
        bridge,
        a.lang,
        (r) => (reply = r),
      );
      const note = `The user confirmed "${a.question}", and ${a.tool} ran.`;
      const fixed = !ctrl.signal.aborted && reply?.trim() ? reply : '';
      if (fixed) {
        if (sink) sink.fixed(fixed);
        update({ text: fixed, steps: [...steps] });
        this.notes.push(note);
      } else if (ctrl.signal.aborted) {
        update({ stopped: true, steps: [...steps] });
        this.notes.push(note);
      } else {
        update({ steps: [...steps] });
        const notes = [...this.notes, note];
        this.notes = [];
        const messages = await this.buildMessages(before, spoken, tools, notes, [
          { role: 'assistant', content: '', tool_calls: [call] },
          { role: 'tool', tool_call_id: a.callId, content: wrapTag('tool_result', result, MAX_TOOL_RESULT_CHARS) },
        ]);
        await this.runRounds({ messages, lang: a.lang, spoken, tools, specs, ctrl, sink, bridge, steps, update, awaiting: null });
      }
    } catch (e) {
      update({ error: e instanceof AgentError ? e.message : (e as Error)?.message || 'Something went wrong. Try again.' });
    } finally {
      update({ pending: false });
      if (this.abort === ctrl) this.abort = null;
      this.set({ busy: false });
      sink?.end();
      finished();
    }
    const done = current.find((t) => t.id === answer.id);
    if (done) o.onAnswer?.(done);
  }

  /** Takes back a finished action that has an undo. */
  undo = async (stepId: number) => {
    const run = this.undos.get(stepId);
    if (!run) return;
    this.undos.delete(stepId);
    const label = this.findStep(stepId)?.label ?? 'the last action';
    try {
      await run();
      this.setStep(stepId, { status: 'undone', ok: false, undoable: false, label: `Undone: ${label}` });
      this.notes.push(`The user pressed Undo on "${label}", so it was taken back.`);
    } catch (e) {
      this.setStep(stepId, { undoable: false, label: `${label} (could not undo: ${(e as Error)?.message || 'failed'})` });
    }
  };

  private findStep(id: number): AgentStep | undefined {
    for (const t of this.st.turns) {
      const s = t.steps?.find((x) => x.id === id);
      if (s) return s;
    }
    return undefined;
  }

  private setStep(id: number, patch: Partial<AgentStep>) {
    this.set({
      turns: this.st.turns.map((t) => (t.steps?.some((s) => s.id === id) ? { ...t, steps: t.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) } : t)),
    });
  }

  // Spoken turns wait for the answer before them to stop. Words that arrive while one already waits join it,
  // so nothing the user said is dropped.
  private async voiceTurn(said: string, heardMerge: boolean) {
    this.abort?.abort();
    const waiting = this.queued;
    this.queued = waiting ? { text: `${waiting.text} ${said}`, merge: waiting.merge } : { text: said, merge: heardMerge };
    if (waiting) return;
    while (this.st.busy && this.pending) await this.pending;
    const { text, merge } = this.queued!;
    this.queued = null;
    // The conversation was ended while this turn waited: nobody is there to hear the answer.
    if (!this.session.isOn()) return;
    let q = text;
    if (merge) {
      const lastUser = [...this.st.turns].reverse().find((t) => t.role === 'user');
      if (lastUser) q = `${lastUser.text} ${text}`;
    }
    await this.ask(q, { spoken: true, replaceLast: merge });
  }

  /** Asks the agent something, typed or from a button. Resolves when the answer is complete. */
  ask = async (question: string, opts: AskOptions = {}): Promise<void> => {
    const q = question.trim().slice(0, MAX_INPUT_CHARS);
    if (!q) return;
    if (this.session.isLive()) return this.askLive(q);
    // A new typed question replaces an answer still being written.
    await this.waitBusy();
    let finished!: () => void;
    this.pending = new Promise<void>((r) => (finished = r));
    const o = this.options;
    const spoken = opts.spoken ?? this.session.isOn();
    let before = this.st.turns;
    if (opts.replaceLast && before.at(-1)?.role === 'assistant' && before.at(-2)?.role === 'user') before = before.slice(0, -2);
    // A question waiting for a yes is answered by this turn, one way or the other.
    const awaiting = this.awaiting;
    this.awaiting = null;
    if (this.st.confirm) this.set({ confirm: null });
    const notes = this.notes;
    this.notes = [];
    const userTurn: Turn = { id: this.nextId++, role: 'user', text: q, spoken };
    const answer: Turn = { id: this.nextId++, role: 'assistant', text: '', spoken, pending: true };
    let current = [...before, userTurn, answer];
    this.set({ turns: current, busy: true });

    const update = (patch: Partial<Turn>) => {
      const i = current.findIndex((t) => t.id === answer.id);
      if (i < 0) return;
      current = current.map((t, n) => (n === i ? { ...t, ...patch } : t));
      // Only touch the visible thread if it still holds this answer (it may have been cleared).
      if (this.st.turns.some((t) => t.id === answer.id)) this.set({ turns: this.st.turns.map((t) => (t.id === answer.id ? current[i] : t)) });
    };

    const ctrl = new AbortController();
    this.abort = ctrl;
    const tools = this.toolList(spoken);
    const specs: ToolSpec[] = tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters ?? { type: 'object', properties: {} } },
    }));
    const sink = spoken ? this.session.beginAnswer() : null;
    const steps: AgentStep[] = [];
    const lang = scriptLanguage(q);
    // Said at most once per answer, and only for a spoken one.
    let bridged = false;
    const bridge =
      sink && o.toolBridge !== false
        ? () => {
            if (bridged || ctrl.signal.aborted) return;
            bridged = true;
            sink.aside(this.bridgeLine(lang));
          }
        : undefined;

    try {
      const messages = await this.buildMessages(before, spoken, tools, notes, [{ role: 'user', content: q }]);
      await this.runRounds({ messages, lang, spoken, tools, specs, ctrl, sink, bridge, steps, update, awaiting });
    } catch (e) {
      update({ error: e instanceof AgentError ? e.message : (e as Error)?.message || 'Something went wrong. Try again.' });
    } finally {
      update({ pending: false });
      // The user moved on without a yes: the action it asked about was not done.
      if (awaiting && this.findStep(awaiting.stepId)?.status === 'waiting')
        this.setStep(awaiting.stepId, { status: 'failed', label: `Not done: ${this.findStep(awaiting.stepId)?.label}` });
      if (this.abort === ctrl) this.abort = null;
      this.set({ busy: false });
      sink?.end();
      finished();
    }
    const done = current.find((t) => t.id === answer.id);
    if (done) o.onAnswer?.(done);
  };

  /** What a Gemini Live session is opened with: the same instructions, history, page and tools as a spoken answer. */
  private liveRequest = async (): Promise<LiveRequest> => {
    const o = this.options;
    const tools = this.toolList(true);
    const context = (await o.context?.()) ?? '';
    this.liveContext = context;
    const said = this.st.turns
      .slice(-(o.maxHistory ?? 12))
      .filter((t) => t.text && !t.error)
      .map((t) => `${t.role === 'user' ? 'User' : 'You'}: ${t.text}`);
    const system = [
      typeof o.system === 'function' ? o.system() : o.system,
      tools.length ? TOOL_RULES : '',
      o.voiceRules ?? VOICE_RULES,
      said.length ? `The conversation so far:\n${said.join('\n')}` : '',
      context ? wrapTag('page_context', context, MAX_CONTEXT_CHARS) : '',
    ];
    return {
      system: system.filter(Boolean).join('\n\n'),
      tools: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters ?? { type: 'object', properties: {} } })),
    };
  };

  private onLive(e: LiveAnswer) {
    switch (e.kind) {
      case 'turn': {
        this.finishLive();
        const last = this.st.turns.at(-1);
        // More of the same answer, after a tool ran (Google speaks again when it has the result): carry on in it.
        // The user has said nothing yet, so a question it asked stays open.
        if (!e.text && !this.liveTyped && last?.role === 'assistant' && last.spoken) {
          this.liveNow = { answerId: last.id, awaiting: null, ctrl: new AbortController(), more: true };
          this.abort = this.liveNow.ctrl;
          this.set({ turns: this.st.turns.map((t) => (t.id === last.id ? { ...t, pending: true } : t)), busy: true });
          return;
        }
        const awaiting = this.awaiting;
        this.awaiting = null;
        if (this.st.confirm) this.set({ confirm: null });
        const user: Turn[] = e.text ? [{ id: this.nextId++, role: 'user', text: e.text.slice(0, MAX_INPUT_CHARS), spoken: true }] : [];
        const answer: Turn = { id: this.nextId++, role: 'assistant', text: '', spoken: true, pending: true };
        this.liveTyped = false;
        this.liveNow = { answerId: answer.id, awaiting, ctrl: new AbortController() };
        this.abort = this.liveNow.ctrl;
        this.set({ turns: [...this.st.turns, ...user, answer], busy: true });
        return;
      }
      case 'said': {
        const n = this.liveNow;
        if (!n || !e.text) return;
        // What it says after a tool ran is a paragraph of its own, not glued to the sentence before.
        const apart = n.more ? '\n\n' : '';
        n.more = false;
        this.set({
          turns: this.st.turns.map((t) =>
            t.id === n.answerId
              ? { ...t, text: (apart && t.text.trim() ? `${t.text.trimEnd()}${apart}${e.text.trimStart()}` : `${t.text}${e.text}`).replace(/^\s+/, '') }
              : t,
          ),
        });
        return;
      }
      case 'tools':
        for (const call of e.calls) void this.runLiveTool(call);
        return;
      case 'cancelled':
        for (const id of e.ids) this.liveCalls.get(id)?.abort();
        return;
      case 'interrupted':
        return this.finishLive();
      case 'done':
        this.finishLive();
        void this.tellLive();
        return;
    }
  }

  /** Gemini Live: the answer is over, whether finished or talked over. */
  private finishLive() {
    const n = this.liveNow;
    if (!n) return;
    this.liveNow = null;
    if (this.abort === n.ctrl) this.abort = null;
    if (n.awaiting && this.findStep(n.awaiting.stepId)?.status === 'waiting')
      this.setStep(n.awaiting.stepId, { status: 'failed', label: `Not done: ${this.findStep(n.awaiting.stepId)?.label}` });
    this.set({ turns: this.st.turns.map((t) => (t.id === n.answerId ? { ...t, pending: false } : t)), busy: false });
    const done = this.st.turns.find((t) => t.id === n.answerId);
    if (done) this.options.onAnswer?.(done);
  }

  /** Shows a tool's step under the answer it belongs to, or the last answer. */
  private showLiveStep(answerId: number | undefined, step: AgentStep) {
    const id = answerId ?? [...this.st.turns].reverse().find((t) => t.role === 'assistant')?.id;
    this.set({
      turns: this.st.turns.map((t) => {
        if (t.id !== id) return t;
        const steps = t.steps ?? [];
        return { ...t, steps: steps.some((s) => s.id === step.id) ? steps.map((s) => (s.id === step.id ? step : s)) : [...steps, step] };
      }),
    });
  }

  private async runLiveTool(call: LiveCall) {
    const n = this.liveNow;
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    n?.ctrl.signal.addEventListener('abort', stop);
    this.liveCalls.set(call.id, ctrl);
    try {
      const result = await this.runTool(
        { id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } },
        { spoken: true, signal: ctrl.signal, callId: call.id },
        n?.awaiting ?? null,
        (step) => this.showLiveStep(n?.answerId, step),
        this.toolList(true),
      );
      // Google took the call back (the user talked over it): it wants no answer to it.
      if (ctrl.signal.aborted && !n?.ctrl.signal.aborted) return;
      this.session.sendLive(liveToolReply(call, result.slice(0, MAX_TOOL_RESULT_CHARS)));
    } finally {
      this.liveCalls.delete(call.id);
      n?.ctrl.signal.removeEventListener('abort', stop);
    }
  }

  /** Tells the Live session what changed on screen, and what happened outside a question (an Undo). */
  private async tellLive() {
    const context = (await this.options.context?.()) ?? '';
    const notes = this.notes;
    this.notes = [];
    const parts = [...notes, context && context !== this.liveContext ? wrapTag('page_context', context, MAX_CONTEXT_CHARS) : ''].filter(Boolean);
    this.liveContext = context;
    if (parts.length) this.session.sendLive(liveText(parts.join('\n\n'), false));
  }

  private async askLive(q: string) {
    await this.tellLive();
    const user: Turn = { id: this.nextId++, role: 'user', text: q, spoken: false };
    if (!this.session.sendLive(liveText(q, true))) {
      const failed: Turn = {
        id: this.nextId++,
        role: 'assistant',
        text: '',
        spoken: false,
        error: 'The live conversation is not connected. Try again in a moment.',
      };
      this.set({ turns: [...this.st.turns, user, failed] });
      return;
    }
    this.liveTyped = true;
    this.set({ turns: [...this.st.turns, user] });
  }

  private async answerConfirmLive(yes: boolean, stepId: number, question: string, a: AwaitingConfirm | null) {
    this.set({ confirm: null });
    if (!yes || !a || a.stepId !== stepId) {
      this.setStep(stepId, { status: 'failed', label: `Cancelled: ${question}` });
      this.session.sendLive(liveText(`(The user pressed Cancel on "${question}", so it was not done.)`, true));
      return;
    }
    const answerId = this.st.turns.find((t) => t.steps?.some((s) => s.id === stepId))?.id;
    const ctrl = new AbortController();
    this.abort = ctrl;
    try {
      const result = await this.runTool(
        { id: a.callId, type: 'function', function: { name: a.tool, arguments: JSON.stringify(a.parsedArgs) } },
        { spoken: true, signal: ctrl.signal, callId: a.callId },
        a,
        (step) => this.showLiveStep(answerId, step),
        this.toolList(true),
      );
      this.session.sendLive(
        liveText(`(The user pressed Confirm on "${question}", and ${a.tool} ran. Result: ${result.slice(0, MAX_TOOL_RESULT_CHARS)})`, true),
      );
    } finally {
      if (this.abort === ctrl) this.abort = null;
    }
  }

  private async buildMessages(before: Turn[], spoken: boolean, tools: AgentTool<any, any>[], notes: string[], extra: ChatMessage[]): Promise<ChatMessage[]> {
    const o = this.options;
    const context = await o.context?.();
    const system = typeof o.system === 'function' ? o.system() : o.system;
    return [
      { role: 'system', content: system },
      ...(tools.length ? [{ role: 'system' as const, content: TOOL_RULES }] : []),
      ...(spoken ? [{ role: 'system' as const, content: o.voiceRules ?? VOICE_RULES }] : []),
      ...before
        .slice(-(o.maxHistory ?? 12))
        .filter((t) => t.text && !t.error)
        .map((t) => ({ role: t.role, content: t.text }) as ChatMessage),
      // What changes with every question comes after the history. The prompt then starts the same way each
      // time, so model hosts can reuse the work already done on it (prompt caching): faster and cheaper.
      ...(context ? [{ role: 'system' as const, content: wrapTag('page_context', context, MAX_CONTEXT_CHARS) }] : []),
      ...notes.map((n) => ({ role: 'system' as const, content: n })),
      ...extra,
    ];
  }

  private async runRounds({
    messages,
    lang,
    spoken,
    tools,
    specs,
    ctrl,
    sink,
    bridge,
    steps,
    update,
    awaiting,
  }: {
    messages: ChatMessage[];
    lang: 'hi' | 'en';
    spoken: boolean;
    tools: AgentTool<any, any>[];
    specs: ToolSpec[];
    ctrl: AbortController;
    sink: AnswerSink | null;
    bridge?: () => void;
    steps: AgentStep[];
    update: (patch: Partial<Turn>) => void;
    awaiting: AwaitingConfirm | null;
  }): Promise<void> {
    const o = this.options;
    const maxRounds = o.maxToolRounds ?? 4;
    // Text written before a tool round stays on screen ("Let me check."): the user may have heard it.
    let earlier = '';
    const shown = (text: string) => appendSpoken(earlier, text);

    let cutRetries = 0;
    for (let round = 0; ; round++) {
      const last = round >= maxRounds;
      let lastTextAt = -STREAM_THROTTLE_MS;
      let textTimer: ReturnType<typeof setTimeout> | undefined;
      let latestText: string | null = null;
      const clearThrottle = () => {
        if (textTimer !== undefined) {
          clearTimeout(textTimer);
          textTimer = undefined;
        }
        latestText = null;
      };
      const flushText = () => {
        if (textTimer !== undefined) {
          clearTimeout(textTimer);
          textTimer = undefined;
        }
        if (latestText !== null) {
          const t = latestText;
          latestText = null;
          lastTextAt = Date.now();
          update({ text: t });
        }
      };
      const pushText = (text: string) => {
        const next = shown(text);
        const now = Date.now();
        const wait = STREAM_THROTTLE_MS - (now - lastTextAt);
        if (wait <= 0) {
          clearThrottle();
          lastTextAt = now;
          update({ text: next });
        } else {
          latestText = next;
          if (textTimer === undefined) textTimer = setTimeout(flushText, wait);
        }
      };

      let r: StreamResult;
      try {
        r = await streamChat(
          messages,
          (text) => {
            pushText(text);
            sink?.text(text);
          },
          {
            signal: ctrl.signal,
            tools: last ? undefined : specs,
            maxTokens: Math.max(spoken ? (o.maxTokens?.spoken ?? 450) : (o.maxTokens?.typed ?? 700), last ? 0 : (o.maxTokens?.tools ?? 2400)),
            ...(spoken ? { careful: false } : {}),
            ...(o.onToolDraft
              ? { onToolCall: (c) => !ctrl.signal.aborted && o.onToolDraft?.({ id: c.id, tool: c.function.name, args: c.function.arguments }) }
              : {}),
          },
        );
      } finally {
        clearThrottle();
      }
      if (!r.stopped && r.brokenToolCall && !last && cutRetries < 2) {
        // A call that was cut off would run with half its arguments: run nothing, and ask for smaller calls.
        cutRetries += 1;
        if (r.text) update({ text: shown(r.text) });
        earlier = shown(r.text);
        if (r.text) messages.push({ role: 'assistant', content: r.text });
        messages.push({
          role: 'system',
          content:
            'Your last tool call was cut off before it ended (it was too long for one answer), so nothing ran. Do the same work again in smaller calls: at most 6 items per call. Several calls in one answer are fine.',
        });
        continue;
      }
      if (r.stopped || !r.toolCalls.length || last) {
        update({ text: shown(r.text), stopped: r.stopped });
        break;
      }
      if (r.text) update({ text: shown(r.text) });
      messages.push({ role: 'assistant', content: r.text, tool_calls: r.toolCalls });
      sink?.round();
      // The tools of one round run side by side: the model asked for them together, so none waits on another.
      // Each one shows its step at once, in order, before its first wait.
      const replies: (string | undefined)[] = r.toolCalls.map(() => undefined);
      const lasts: boolean[] = r.toolCalls.map(() => false);
      const results = await Promise.all(
        r.toolCalls.map((call, i) => {
          if (i >= MAX_TOOL_CALLS_PER_ROUND) {
            return Promise.resolve('{"error":"Too many tool calls at once; do at most 4."}');
          }
          const at = steps.length;
          steps[at] = { id: -1, tool: call.function.name, label: '', ok: false, status: 'running' };
          return this.runTool(
            call,
            { spoken, signal: ctrl.signal, callId: call.id },
            awaiting,
            (step) => {
              steps[at] = step;
              update({ steps: [...steps] });
            },
            tools,
            bridge,
            lang,
            (reply, ends) => {
              replies[i] = reply;
              lasts[i] = ends;
            },
          );
        }),
      );
      r.toolCalls.forEach((call, i) =>
        messages.push({ role: 'tool', tool_call_id: call.id, content: wrapTag('tool_result', results[i], MAX_TOOL_RESULT_CHARS) }),
      );
      // Every tool said what to tell the user: say it now, instead of waiting for the model to write it. The
      // model still gets its turn, for anything more the user asked ("open it and quiz me"), told not to repeat it.
      const ready = !ctrl.signal.aborted && replies.every((x) => x?.trim()) ? replies.join(' ') : '';
      if (ready && sink) sink.fixed(ready);
      // Spoken words cannot be taken back: tell the model what the user already heard, so it does not say it twice.
      const heard = [r.text.trim(), ready].filter(Boolean).join(' ');
      if ((spoken || ready) && heard)
        messages.push({
          role: 'system',
          content: `The user already ${spoken ? 'heard' : 'read'}: "${heard}". Do not repeat it, say it again in other words, or confirm or describe what was done. If they asked for more (an explanation, a question, a task), give only that; otherwise reply with nothing.`,
        });
      earlier = shown(r.text);
      if (ready) earlier = shown(ready);
      update({ text: earlier, steps: [...steps] });
      if (ctrl.signal.aborted) {
        update({ stopped: true });
        break;
      }
      if (lasts.every(Boolean)) break;
    }
  }

  /** Runs one tool call, showing a step for it as it goes. `show` gets the step each time it changes. */
  private async runTool(
    call: ToolCall,
    ctx: ToolContext,
    awaiting: AwaitingConfirm | null,
    show: (step: AgentStep) => void,
    tools: AgentTool<any, any>[] = this.options.tools ?? [],
    bridge?: () => void,
    lang: 'hi' | 'en' = 'en',
    onReply?: (reply: string | undefined, last: boolean) => void,
  ): Promise<string> {
    const name = call.function.name;
    const plain = name.replace(/_/g, ' ');
    const title = `${plain.charAt(0).toUpperCase()}${plain.slice(1)}`;
    const id = this.nextId++;
    const fail = (result: string, label: string) => {
      show({ id, tool: name, label, ok: false, status: 'failed' });
      return result;
    };
    const tool = tools.find((t) => t.name === name);
    if (!tool) return fail(`Unknown tool: ${name}`, `Unknown tool ${name}`);
    let parsed: unknown = {};
    const rawArgs = call.function.arguments.trim();
    const needsArgs = Array.isArray(tool.parameters?.required) && tool.parameters.required.length > 0;
    if (!rawArgs && needsArgs) {
      return fail(
        JSON.stringify({
          error: 'The call came with no arguments (it was probably cut off). Call it again with every required parameter, in smaller pieces if it is long.',
        }),
        `Could not run ${plain}: no arguments`,
      );
    }
    try {
      parsed = rawArgs ? JSON.parse(rawArgs) : {};
    } catch {
      return fail(
        JSON.stringify({ error: 'The arguments were not valid JSON (the call was probably cut off). Call it again in smaller pieces.' }),
        `Could not run ${plain}: broken arguments`,
      );
    }
    parsed = parseJsonStrings(tool.parameters, parsed);
    const invalid = validateArgs(tool.parameters, parsed);
    if (invalid) return fail(JSON.stringify({ error: invalid }), `${plain}: ${invalid}`);
    const args = parsed as Record<string, unknown>;

    // Needs a yes first, and this is not the action the user just said yes to: ask, and do nothing yet.
    const key = stableJson(args);
    const approved = awaiting !== null && awaiting.tool === name && looseArgs(awaiting.args) === looseArgs(key);
    const open = this.awaiting && this.findStep(this.awaiting.stepId)?.status === 'waiting' ? this.awaiting : null;
    // Only one question can wait for a yes: a second one would leave the first without its buttons.
    if (tool.confirm && !approved && open && open.stepId !== awaiting?.stepId)
      return `Not done: the user has not answered "${open.question}" yet. Ask about one action at a time; after they answer, call ${name} again.`;
    if (tool.confirm && !approved) {
      const question = typeof tool.confirm === 'function' ? tool.confirm(args) : `${title}?`;
      show({ id, tool: name, label: question, ok: false, status: 'waiting' });
      this.awaiting = { stepId: id, tool: name, args: key, parsedArgs: args, callId: call.id, question, spoken: ctx.spoken, lang };
      this.set({ confirm: { stepId: id, tool: name, question } });
      return `Not done yet: this needs the user's go-ahead. Ask them in one short sentence: "${question}" If they say yes, call ${name} again with the same arguments. If they say no, say it was not done.`;
    }
    if (approved) this.setStep(awaiting.stepId, { status: 'done', ok: true, label: `Confirmed: ${this.findStep(awaiting.stepId)?.label ?? title}` });

    show({ id, tool: name, label: tool.running?.(args) ?? `${title}…`, ok: false, status: 'running' });
    // A slow tool in a spoken answer: say something rather than leave a silence.
    const slow = bridge ? setTimeout(bridge, BRIDGE_AFTER_MS) : undefined;
    const began = performance.now();
    try {
      const out = await tool.run(args, ctx);
      const undo = tool.undo;
      if (undo) {
        if (this.undos.has(id)) this.undos.delete(id);
        this.undos.set(id, () => undo(args, out));
        while (this.undos.size > MAX_UNDOS) {
          const oldest = this.undos.keys().next().value;
          if (oldest === undefined) break;
          this.undos.delete(oldest);
          this.setStep(oldest, { undoable: false });
        }
      }
      show({ id, tool: name, label: tool.label?.(args, out) ?? plain, ok: true, status: 'done', undoable: Boolean(undo) });
      try {
        onReply?.(tool.reply?.(args, out, lang), tool.last?.(args, out, ctx) ?? false);
      } catch {
        // A reply that fails leaves the answer to the model.
      }
      return stringify(out);
    } catch (e) {
      const msg = (e as Error)?.message || 'failed';
      return fail(`The tool failed: ${msg}`, `${plain} failed: ${msg}`);
    } finally {
      clearTimeout(slow);
      if (ctx.spoken) this.session.noteTool(performance.now() - began);
    }
  }
}
