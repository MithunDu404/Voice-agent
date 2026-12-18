/** A: the arguments the model passes. R: what run returns, handed to label and undo. */
export interface AgentTool<A = Record<string, unknown>, R = any> {
  name: string;
  description: string;
  /** JSON Schema for the arguments, as OpenAI-style function calling expects. */
  parameters?: Record<string, unknown>;
  /** Runs the tool. The result goes back to the model: a string as it is, anything else as JSON. */
  run: (args: A, ctx: ToolContext) => R | Promise<R>;
  /** A short line shown under the answer after it runs ("Opened Settings"). */
  label?: (args: A, result: R) => string;
  /** A short line shown while it runs ("Opening Settings"). Default: the tool's name. */
  running?: (args: A) => string;
  /**
   * Ask the user before running: for tools that delete, send or pay. true asks with the tool's name; a function
   * writes the question ("Remove the task Call mum?"). The model asks out loud and the screen shows Confirm and
   * Cancel. The tool runs only when the user says yes (or presses Confirm) in the very next turn.
   */
  confirm?: boolean | ((args: A) => string);
  /** Takes the action back. When given, the step shows an Undo button. */
  undo?: (args: A, result: R) => unknown | Promise<unknown>;
  /**
   * What to say after it worked, written by the app ("Added Call mum."). When every tool in a round has a reply,
   * it is said at once, instead of after the model writes it: about a second sooner. The model then only adds
   * what else was asked for, if anything. Return undefined to leave it to the model. `lang` is the question's.
   */
  reply?: (args: A, result: R, lang: 'hi' | 'en') => string | undefined;
  /**
   * True when what it did is the whole answer. When that holds for every tool in a round, the answer ends there
   * and the model is not asked again.
   */
  last?: (args: A, result: R, ctx: ToolContext) => boolean;
  /**
   * It changes something for good, so it is run with care: the ones of a round run one after another, in order, and
   * the same call made again later in the same answer is not run twice.
   */
  changes?: boolean;
  /** Later questions see this tool's calls and what came back, not only the words written about them. */
  recall?: boolean;
  /** What came back, in words for the user. Kept with the step. */
  detail?: (args: A, result: R) => string | undefined;
}

/** A tool call the model is still writing. `args` is the JSON so far, so it usually ends in the middle. */
export interface ToolDraft {
  id: string;
  tool: string;
  args: string;
}

export interface ToolContext {
  /** True when the question was spoken. */
  spoken: boolean;
  signal: AbortSignal;
  /** The id its draft had, when the model made the call. */
  callId?: string;
}

export interface AgentStep {
  id: number;
  tool: string;
  label: string;
  /** Finished without an error. False while running, waiting for a yes, or after it failed. */
  ok: boolean;
  /** running: under way. waiting: needs the user's yes. done, failed, undone. */
  status: 'running' | 'waiting' | 'done' | 'failed' | 'undone';
  /** It can be taken back with undo(id). */
  undoable?: boolean;
  /** The tool changes something (its `changes`). */
  changes?: boolean;
  /** What came back, in words for the user (the tool's `detail`). */
  detail?: string;
  /** The call and its result, for a tool with `recall`. */
  call?: { id: string; args: string };
  result?: string;
  /** The user said yes to it: the step that then ran stands for it. */
  replaced?: boolean;
}

interface PendingAction {
  stepId: number;
  tool: string;
  question: string;
}

/** What waits for the user's yes. One answer may ask for several things at once: one yes or no counts for `all`. */
export interface PendingConfirm extends PendingAction {
  all: PendingAction[];
}

export interface Turn {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  spoken?: boolean;
  steps?: AgentStep[];
  error?: string;
  stopped?: boolean;
  pending?: boolean;
}

export interface Suggestion {
  label: string;
  /** What is sent when it is pressed. Defaults to the label. */
  prompt?: string;
}

export interface AgentOptions {
  /** Who the agent is and how it answers. */
  system: string | (() => string);
  /** Fresh facts for each question, such as what is on screen. Sent as a system message. */
  context?: () => string | undefined | Promise<string | undefined>;
  tools?: AgentTool<any, any>[];
  /** Words the speech recognizer should expect: product names, jargon. Up to 40 are used. */
  keyterms?: string[] | (() => string[]);
  /** Replaces the built-in rules for spoken answers. */
  voiceRules?: string;
  /** Tool rounds before the model must answer in words. Default 4. */
  maxToolRounds?: number;
  /** Earlier turns sent with each question. Default 12. */
  maxHistory?: number;
  /**
   * Answer length limits, in tokens. `tools` is the limit while the model may still call tools: a long
   * tool call (a batch of edits) must fit in it whole. Default 2400.
   */
  maxTokens?: { typed?: number; spoken?: number; tools?: number };
  /** How much is sent to the model, in characters, and how many tools may run in one round. */
  limits?: { input?: number; context?: number; result?: number; calls?: number };
  /** How freely the model words things. Lower is steadier. Default 0.4. */
  temperature?: number;
  /**
   * false: a typed answer ends where an action waits for a yes, because the screen asks. Default true: the model
   * also asks in words. A spoken answer always does.
   */
  confirmInWords?: boolean;
  /** A message that is only a yes or a no ("ok do it", "haan kar do", "नहीं") answers what waits, without the model. */
  plainYes?: boolean;
  /**
   * Looks at a finished answer before it stands. Words returned here go to the model, which then gets one more try:
   * for an answer that says something was done when no tool did it.
   */
  check?: (text: string, steps: AgentStep[]) => string | undefined;
  /** Buttons on the voice screen. Pressing one is the same as saying it. */
  suggestions?: Suggestion[];
  /** Called while the model writes a tool call, so the app can get ready or show what there is so far. */
  onToolDraft?: (draft: ToolDraft) => void;
  /** Called after each finished answer. */
  onAnswer?: (turn: Turn) => void;
  /**
   * When a tool takes longer than a second or so during a spoken answer, say a short line ("One moment.") so the
   * silence does not feel like a hang. Default true. false keeps quiet; or give your own lines.
   */
  toolBridge?: boolean | { en?: string[]; hi?: string[] };
  /** Lets people say "speak slower", "faster" or "normal speed" in a spoken conversation. Default true. */
  voiceControls?: boolean;
}

export interface AgentState {
  turns: Turn[];
  busy: boolean;
  /** An action waiting for the user's yes, shown with Confirm and Cancel. */
  confirm: PendingConfirm | null;
}

export interface AskOptions {
  /** Speak the answer. Default: when voice is on. */
  spoken?: boolean;
  /** Replace the last question and answer (the user added to a question that was cut off). */
  replaceLast?: boolean;
}
