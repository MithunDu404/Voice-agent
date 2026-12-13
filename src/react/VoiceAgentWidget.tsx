import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { AgentOptions, PendingConfirm, Turn } from '../core/agent/agent.ts';
import { type UseVoiceAgent, useChatReady, useVoiceAgent, useVoiceAvailable, useVoiceBlocker } from './hooks.ts';
import { MessageSquareText, Mic, Minimize2, SlidersHorizontal } from './icons.tsx';
import { LabelsProvider, useLabels, type VoiceLabelsInput } from './labels.ts';
import { Markdown } from './markdown.tsx';
import { VoiceSettingsPanel } from './VoiceSettingsPanel.tsx';
import { useCaptionText } from './views/captions.ts';
import { FloatingVoice } from './views/FloatingVoice.tsx';
import { ConfirmCard, Steps } from './views/steps.tsx';
import { VoiceLive } from './views/VoiceLive.tsx';
import { VoiceStrip } from './views/VoiceStrip.tsx';

/*
 * The whole voice agent in one component: a launcher, a panel with the voice screen, the written chat and the
 * settings, and a small floating window that keeps the conversation going while the panel is closed.
 *
 *   <VoiceAgentWidget title="Helper" agent={{ system, context, tools, keyterms, suggestions }} />
 *
 * For a custom layout use useVoiceAgent() and the screens (VoiceLive, FloatingVoice, VoiceStrip) directly.
 */

export interface VoiceAgentWidgetProps {
  agent: AgentOptions;
  /** Shown in the panel's header. */
  title?: string;
  /** Show the floating launcher button. Turn off to open it from your own button through `controller`. */
  launcher?: boolean;
  /** Which corner the launcher and panel sit in. */
  side?: 'right' | 'left';
  /** Receives the agent controls, for your own buttons ("Talk to the helper"). */
  controller?: (c: WidgetController) => void;
  /** Show what a conversation has cost so far on the voice screen. Default true. Spend stays in Settings either way. */
  showCost?: boolean;
  /**
   * Keys that open the panel and start talking, like "Alt+Shift+V" (the default). false turns it off. Use
   * Ctrl, Alt, Shift and Meta with one letter or key name.
   */
  hotkey?: string | false;
  /** Before the very first conversation, explain what the microphone is for and where audio goes. Default true. */
  intro?: boolean;
  /** An extra line for that explanation: your own privacy note or link text. */
  introNote?: string;
  /** Words shown on screen; HINDI_LABELS is a ready Hindi set. */
  labels?: VoiceLabelsInput;
}

const INTRO_KEY = 'voice-agent-intro-seen';
const introSeen = () => {
  try {
    return localStorage.getItem(INTRO_KEY) === '1';
  } catch {
    return false;
  }
};
const markIntroSeen = () => {
  try {
    localStorage.setItem(INTRO_KEY, '1');
  } catch {
    // Not remembered: it shows again next visit.
  }
};

/** True when a key event matches a combination like "Alt+Shift+V". */
function matchesHotkey(e: KeyboardEvent, combo: string): boolean {
  const parts = combo
    .toLowerCase()
    .split('+')
    .map((p) => p.trim());
  const key = parts.pop() ?? '';
  const want = (m: string) => parts.includes(m);
  const code = e.code.toLowerCase();
  const pressed = key.length === 1 ? code === `key${key}` || code === `digit${key}` : e.key.toLowerCase() === key;
  return pressed && e.altKey === want('alt') && e.shiftKey === want('shift') && e.ctrlKey === want('ctrl') && e.metaKey === (want('meta') || want('cmd'));
}

/** Shown once, before the browser asks for the microphone: what it is for and where the audio goes. */
function MicIntro({ onAllow, onText, note }: { onAllow: () => void; onText: () => void; note?: string }) {
  const l = useLabels();
  return (
    <div className="va-intro">
      <h3 className="va-intro-title">Talk with your voice</h3>
      <ul className="va-intro-list">
        <li>Your browser will ask to use the microphone. It only listens while this conversation is open, and you can mute it at any time.</li>
        <li>
          Your speech goes to Deepgram to be turned into words. The words go to the AI model (through OpenRouter), and the answer is read aloud by Sarvam.
        </li>
        <li>This page does not record or keep your audio. Only the moments when someone speaks are sent; a quiet room sends nothing.</li>
        {note && <li>{note}</li>}
      </ul>
      <div className="va-intro-actions">
        <button type="button" onClick={onText} className="va-btn va-btn-secondary">
          {l.typeInstead}
        </button>
        <button type="button" onClick={onAllow} className="va-btn va-btn-primary">
          <Mic size={16} /> {l.startTalking}
        </button>
      </div>
    </div>
  );
}

export interface WidgetController {
  agent: UseVoiceAgent;
  /** Opens the panel; with voice: true, starts talking at once. */
  open: (opts?: { voice?: boolean; view?: View }) => void;
  close: () => void;
}

type View = 'live' | 'chat' | 'settings';

/** The last finished answer, for screen readers: announced once when it is complete, never word by word. */
function lastFinished(turns: Turn[]): string {
  const t = [...turns].reverse().find((x) => x.role === 'assistant');
  return t && !t.pending ? t.error || t.text : '';
}

function Thread({
  turns,
  confirm,
  onConfirm,
  onUndo,
}: {
  turns: Turn[];
  confirm: PendingConfirm | null;
  onConfirm: (yes: boolean) => void;
  onUndo: (id: number) => void;
}) {
  const l = useLabels();
  const end = useRef<HTMLDivElement>(null);
  const show = useCaptionText();
  // Braces matter: newer browsers return a Promise from scrollIntoView, and an effect may only return a cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns, confirm]);
  if (!turns.length) return <p className="va-empty">Ask anything, or press the microphone and talk.</p>;
  return (
    <div className="va-chat-thread">
      <span className="va-sr-only" role="status">
        {lastFinished(turns)}
      </span>
      {turns.map((t) => (
        <div key={t.id} className={t.role === 'user' ? 'va-chat-user' : 'va-chat-agent'}>
          {t.text &&
            (t.role === 'assistant' ? (
              // Written answers may carry lists, bold and links; spoken words are never shown this way.
              <div className="va-chat-text va-chat-md">
                <Markdown text={show(t.text)} />
              </div>
            ) : (
              <p className="va-chat-text">{show(t.text)}</p>
            ))}
          {t.pending && !t.text && !t.steps?.length && <p className="va-chat-text va-muted-text">{`${l.phase.thinking}…`}</p>}
          {t.steps && t.steps.length > 0 && <Steps steps={t.steps} onUndo={onUndo} />}
          {t.stopped && <p className="va-chat-note">Stopped.</p>}
          {t.error && (
            <p role="alert" className="va-text-error">
              {t.error}
            </p>
          )}
        </div>
      ))}
      {confirm && <ConfirmCard confirm={confirm} onAnswer={onConfirm} />}
      <div ref={end} />
    </div>
  );
}

/** The theme ("dark" or "light") set on the nearest ancestor of `el`, followed as it changes. */
function useThemeAround(el: React.RefObject<HTMLElement | null>): string | undefined {
  const [theme, setTheme] = useState<string>();
  useEffect(() => {
    const read = () => setTheme(el.current?.parentElement?.closest<HTMLElement>('[data-theme]')?.dataset.theme);
    read();
    const watch = new MutationObserver(read);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'], subtree: true });
    return () => watch.disconnect();
  }, [el]);
  return theme;
}

export function VoiceAgentWidget({ labels, ...props }: VoiceAgentWidgetProps) {
  return (
    <LabelsProvider labels={labels}>
      <VoiceAgentWidgetInner {...props} />
    </LabelsProvider>
  );
}

function VoiceAgentWidgetInner({
  agent: options,
  title = 'Assistant',
  launcher = true,
  side = 'right',
  controller,
  showCost = true,
  hotkey = 'Alt+Shift+V',
  intro = true,
  introNote,
}: Omit<VoiceAgentWidgetProps, 'labels'>) {
  const l = useLabels();
  const [introOpen, setIntroOpen] = useState(false);
  const va = useVoiceAgent(options);
  const voiceOk = useVoiceAvailable();
  const chatOk = useChatReady();
  const voiceBlocker = useVoiceBlocker();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>('chat');
  const before = useRef<View>('chat');
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const launcherButton = useRef<HTMLButtonElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  /** What had the keyboard focus before the panel opened, to give it back on close. */
  const returnTo = useRef<HTMLElement | null>(null);
  const theme = useThemeAround(mark);
  const voiceShown = va.phase !== 'off';

  const show = () => {
    if (!open) returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    const back = returnTo.current;
    returnTo.current = null;
    // Back to what opened it. The built-in launcher is hidden while the panel is open, so it comes back as a new
    // button: focus that one instead.
    window.setTimeout(() => (back?.isConnected ? back : launcherButton.current)?.focus({ preventScroll: true }), 0);
  };

  const startVoice = (to: View = 'live') => {
    setView(to);
    show();
    if (va.on) return;
    // The very first time: say what the microphone is for before the browser asks for it.
    if (intro && !introSeen()) return setIntroOpen(true);
    void va.startVoice();
  };
  const allowMic = () => {
    markIntroSeen();
    setIntroOpen(false);
    void va.startVoice();
  };

  // The launch keys: open the panel and start talking, or end the conversation if one is running.
  const startRef = useRef(startVoice);
  startRef.current = startVoice;
  useEffect(() => {
    if (!hotkey || !voiceOk) return;
    const onKey = (e: KeyboardEvent) => {
      if (!matchesHotkey(e, hotkey)) return;
      e.preventDefault();
      if (va.on) va.stopVoice();
      else startRef.current('live');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hotkey, voiceOk, va.on, va.stopVoice]);
  const openPanel = (o: { voice?: boolean; view?: View } = {}) => {
    if (o.voice) return startVoice(o.view === 'chat' ? 'chat' : 'live');
    setView(o.view ?? (va.on ? 'live' : 'chat'));
    show();
  };
  const ctl = useRef<WidgetController | null>(null);
  ctl.current = { agent: va, open: openPanel, close };
  useEffect(() => {
    controller?.(ctl.current!);
  }, [controller]);

  // Voice ended while the voice screen was showing: fall back to the written chat.
  useEffect(() => {
    if (!voiceShown && view === 'live') setView('chat');
  }, [voiceShown, view]);

  // Focus moves into the panel whatever view it opens on: the text box in chat, the heading otherwise.
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(
      () => (view === 'chat' && input.current && !input.current.disabled ? input.current : heading.current)?.focus({ preventScroll: true }),
      0,
    );
    return () => window.clearTimeout(t);
  }, [open, view]);

  const settings = () => {
    if (view !== 'settings') before.current = view;
    setView('settings');
    show();
  };

  const send = (e?: FormEvent) => {
    e?.preventDefault();
    const q = draft.trim();
    if (!q) return;
    setDraft('');
    void va.ask(q);
  };

  const lastAnswer = [...va.turns].reverse().find((t) => t.role === 'assistant')?.text ?? '';

  return (
    <>
      {open && (
        // Not modal: the page beside it keeps working, so focus is not trapped. Escape closes it.
        <section
          className={`va-root va-panel va-panel-${side}`}
          role="dialog"
          aria-modal="false"
          aria-label={title}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
          }}
        >
          <header className="va-panel-head">
            <h2 ref={heading} tabIndex={-1} className="va-panel-title">
              {view === 'settings' ? l.settings : title}
            </h2>
            <div className="va-panel-tools">
              {view === 'settings' ? (
                <button
                  type="button"
                  className="va-btn va-btn-quiet va-btn-sm"
                  onClick={() => setView(before.current === 'live' && !voiceShown ? 'chat' : before.current)}
                >
                  {l.done}
                </button>
              ) : (
                <button type="button" className="va-btn va-btn-quiet va-btn-icon" aria-label={l.settings} title={l.settings} onClick={settings}>
                  <SlidersHorizontal />
                </button>
              )}
              <button
                type="button"
                className="va-btn va-btn-quiet va-btn-icon"
                aria-label={voiceShown ? l.minimise : l.close}
                title={voiceShown ? l.minimise : l.close}
                onClick={close}
              >
                <Minimize2 />
              </button>
            </div>
          </header>

          <div className="va-panel-body">
            {introOpen && view !== 'settings' ? (
              <MicIntro
                onAllow={allowMic}
                onText={() => {
                  setIntroOpen(false);
                  setView('chat');
                }}
                note={introNote}
              />
            ) : view === 'settings' ? (
              <>
                {/* The microphone may still be open: keep showing it, and the way to mute it. */}
                {voiceShown && (
                  <VoiceStrip
                    phase={va.phase}
                    muted={va.muted}
                    levels={va.agent.session.levels}
                    error={va.error}
                    heard={va.heard}
                    onMute={va.setMuted}
                    onEnd={va.stopVoice}
                    onLive={() => setView('live')}
                  />
                )}
                <VoiceSettingsPanel />
              </>
            ) : view === 'live' && voiceShown ? (
              <VoiceLive
                phase={va.phase}
                muted={va.muted}
                error={va.error}
                onMute={va.setMuted}
                onEnd={va.stopVoice}
                onRetry={() => void va.startVoice()}
                voiceOff={va.voiceOff}
                onRetryVoice={va.agent.session.retryVoice}
                spectrum={va.agent.session.spectrum}
                spoken={va.agent.session.spoken}
                heard={va.heard}
                turns={va.turns}
                startedAt={va.startedAt}
                pausedForQuiet={va.pausedForQuiet}
                suggestions={options.suggestions}
                onSuggest={(s) => {
                  if (va.muted) va.setMuted(false);
                  void va.ask(s.prompt ?? s.label, { spoken: true });
                }}
                onShowChat={() => setView('chat')}
                onStop={va.stopAnswer}
                confirm={va.confirm}
                onConfirm={va.answerConfirm}
                onUndo={(id) => void va.undo(id)}
                showCost={showCost}
                pushToTalk={va.pushToTalk}
                holding={va.holding}
                onHold={va.hold}
                reconnecting={va.reconnecting}
                pauseSoon={va.pauseSoon}
                onKeepListening={va.keepListening}
                paused={va.paused}
                deviceChanged={va.deviceChanged}
                onPause={va.pause}
                timing={va.lastTurn}
              />
            ) : (
              <div className="va-chat">
                <Thread turns={va.turns} confirm={va.confirm} onConfirm={va.answerConfirm} onUndo={(id) => void va.undo(id)} />
                {!chatOk && <p className="va-set-hint">The agent is not set up yet. Add keys on the server, or your own keys in Settings.</p>}
                {voiceShown && (
                  <VoiceStrip
                    phase={va.phase}
                    muted={va.muted}
                    levels={va.agent.session.levels}
                    error={va.error}
                    heard={va.heard}
                    onMute={va.setMuted}
                    onEnd={va.stopVoice}
                    onLive={() => setView('live')}
                  />
                )}
                <form className="va-chat-form" onSubmit={send}>
                  <textarea
                    ref={input}
                    className="va-input va-chat-input"
                    rows={1}
                    maxLength={1200}
                    placeholder={l.askSomething}
                    value={draft}
                    disabled={!chatOk}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) send(e);
                    }}
                  />
                  {va.busy ? (
                    <button type="button" className="va-btn va-btn-secondary" onClick={va.stopAnswer}>
                      {l.stop}
                    </button>
                  ) : (
                    <button type="submit" className="va-btn va-btn-primary" disabled={!draft.trim() || !chatOk}>
                      {l.send}
                    </button>
                  )}
                  {voiceOk && !voiceShown && (
                    <button type="button" className="va-btn va-btn-secondary va-btn-icon" aria-label={l.talk} title={l.talk} onClick={() => startVoice('live')}>
                      <Mic />
                    </button>
                  )}
                  {!voiceOk && voiceBlocker && (
                    // Not hidden: say why talking is not possible here, and where to fix it.
                    <button
                      type="button"
                      className="va-btn va-btn-secondary va-btn-icon va-btn-unavailable"
                      aria-disabled="true"
                      aria-label={`Talk is not available. ${voiceBlocker}`}
                      title={voiceBlocker}
                      onClick={() => setView('settings')}
                    >
                      <Mic />
                    </button>
                  )}
                </form>
              </div>
            )}
          </div>
        </section>
      )}

      {!open && voiceShown && (
        <FloatingVoice
          phase={va.phase}
          muted={va.muted}
          spectrum={va.agent.session.spectrum}
          spoken={va.agent.session.spoken}
          heard={va.heard}
          lastAnswer={va.phase === 'thinking' ? '' : lastAnswer}
          startedAt={va.startedAt}
          pausedForQuiet={va.pausedForQuiet}
          error={va.error}
          onOpen={() => openPanel({ view: 'live' })}
          onEnd={va.stopVoice}
          onMute={va.setMuted}
          onSettings={settings}
          onRetry={() => void va.startVoice()}
          onStop={va.stopAnswer}
          confirm={va.confirm}
          onConfirm={va.answerConfirm}
          theme={theme}
          pushToTalk={va.pushToTalk}
          holding={va.holding}
          onHold={va.hold}
          reconnecting={va.reconnecting}
          pauseSoon={va.pauseSoon}
          onKeepListening={va.keepListening}
          paused={va.paused}
          deviceChanged={va.deviceChanged}
          onPause={va.pause}
        />
      )}

      {/* Marks where the widget sits in the page, to follow the page's theme. */}
      <span ref={mark} hidden />

      {launcher && !open && !voiceShown && (
        <div className={`va-root va-launcher va-launcher-${side}`}>
          <button
            ref={launcherButton}
            type="button"
            className="va-btn va-btn-secondary va-launch-chat"
            aria-label={`Open ${title}`}
            title={`Open ${title}`}
            onClick={() => openPanel({ view: 'chat' })}
          >
            <MessageSquareText size={18} />
          </button>
          {voiceOk && (
            <button
              type="button"
              className="va-btn va-btn-primary va-launch-talk"
              onClick={() => startVoice('live')}
              aria-keyshortcuts={hotkey || undefined}
              title={hotkey ? `${l.talk} (${hotkey})` : l.talk}
            >
              <Mic size={18} />
              {l.talk}
            </button>
          )}
        </div>
      )}
    </>
  );
}
