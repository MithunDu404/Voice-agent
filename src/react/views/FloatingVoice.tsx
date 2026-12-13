import { type ReactNode, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PendingConfirm } from '../../core/agent/agent.ts';
import type { VoicePhase } from '../../core/pipeline/session.ts';
import { useReducedMotion } from '../hooks.ts';
import { ChevronDown, ChevronUp, Maximize2, Mic, MicOff, Minimize2, Pause, PhoneOff, Play, SlidersHorizontal, Square, TriangleAlert } from '../icons.tsx';
import { useLabels } from '../labels.ts';
import { useCaptions, useCaptionText } from './captions.ts';
import { holdProps, useHoldKey, useMuteKey } from './keys.ts';
import { Elapsed, VoiceNotice } from './status.tsx';
import { ConfirmCard } from './steps.tsx';
import { type Spectrum, VoiceVisual } from './visuals.tsx';

/** The last words of what the agent has said so far, cut at a word. */
function tail(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return `…${t.slice(-max).replace(/^\S*\s/, '')}`;
}

const FLOAT_KEY = 'voice-agent-float';

/** "card": the state, a caption and the controls. "orb": only the voice picture, for small screens. */
type FloatSize = 'card' | 'orb';

interface FloatPlace {
  /** Distance from the right and bottom edges of the window, in pixels. */
  x: number;
  y: number;
  captions: boolean;
  size: FloatSize;
}

function loadPlace(): FloatPlace {
  // On a phone the page has little room, so the first time it starts as the orb.
  const first: FloatSize = typeof window !== 'undefined' && window.innerWidth < 640 ? 'orb' : 'card';
  try {
    const v = JSON.parse(localStorage.getItem(FLOAT_KEY) ?? 'null') as Partial<FloatPlace> | null;
    if (v && Number.isFinite(v.x) && Number.isFinite(v.y))
      return { x: v.x as number, y: v.y as number, captions: v.captions !== false, size: v.size === 'orb' || v.size === 'card' ? v.size : first };
  } catch {
    // Storage blocked or a bad value: start in the corner.
  }
  return { x: 16, y: 84, captions: true, size: first };
}

function savePlace(p: FloatPlace) {
  try {
    localStorage.setItem(FLOAT_KEY, JSON.stringify(p));
  } catch {
    // Not saved: it only starts in the corner next time.
  }
}

/** A movement shorter than this is a tap, not a drag. */
const DRAG_START = 5;

export interface FloatingVoiceProps {
  /** Start voice again after it stopped with an error. */
  onRetry?: () => void;
  phase: VoicePhase;
  muted: boolean;
  spectrum: Spectrum;
  spoken: () => string;
  heard: string;
  lastAnswer: string;
  startedAt: number;
  pausedForQuiet: boolean;
  error: string;
  onOpen: () => void;
  onEnd: () => void;
  onMute: (on: boolean) => void;
  onSettings?: () => void;
  onStop?: () => void;
  confirm?: PendingConfirm | null;
  onConfirm?: (yes: boolean) => void;
  /** The theme of the page around the widget ("dark" or "light"). The window is drawn in <body>, so it is passed on. */
  theme?: string;
  pushToTalk?: boolean;
  holding?: boolean;
  onHold?: (on: boolean) => void;
  reconnecting?: boolean;
  pauseSoon?: boolean;
  onKeepListening?: () => void;
  /** On hold: not listening and not speaking, but still open. */
  paused?: boolean;
  /** It went on hold because headphones or speakers were unplugged. */
  deviceChanged?: boolean;
  /** Puts the conversation on hold (true) or takes it off hold (false). Shows a Hold button. */
  onPause?: (on: boolean) => void;
}

/**
 * The conversation, small, floating over the page while the panel is closed. The page under it scrolls and
 * works as usual. Two sizes: a card with the state, a caption and the controls, and just the orb.
 * Drag either one to move it; it remembers where it was put and which size it was.
 */
export function FloatingVoice({
  phase,
  muted,
  spectrum,
  spoken,
  heard,
  lastAnswer,
  startedAt,
  pausedForQuiet,
  error,
  onOpen,
  onEnd,
  onMute,
  onSettings,
  onRetry,
  onStop,
  confirm,
  onConfirm,
  theme,
  pushToTalk = false,
  holding = false,
  onHold,
  reconnecting,
  pauseSoon,
  onKeepListening,
  paused = false,
  deviceChanged = false,
  onPause,
}: FloatingVoiceProps) {
  const l = useLabels();
  const reduce = useReducedMotion();
  const [captions, setCaptions] = useCaptions();
  const show = useCaptionText();
  const live = phase !== 'starting' && phase !== 'error' && phase !== 'off';
  const ptt = pushToTalk && Boolean(onHold);
  useMuteKey(muted, onMute, live && !ptt);
  useHoldKey(live && ptt, onHold);
  const box = useRef<HTMLDivElement>(null);
  const orbButton = useRef<HTMLButtonElement>(null);
  const shrinkButton = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  const [place, setPlace] = useState<FloatPlace>(loadPlace);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const [saying, setSaying] = useState('');

  // Keep it on screen when the window gets smaller.
  const clamp = useCallback((p: FloatPlace): FloatPlace => {
    const el = box.current;
    const w = el?.offsetWidth ?? 340;
    const h = el?.offsetHeight ?? 120;
    return {
      ...p,
      x: Math.max(8, Math.min(window.innerWidth - w - 8, p.x)),
      y: Math.max(8, Math.min(window.innerHeight - h - 8, p.y)),
    };
  }, []);
  useEffect(() => {
    const fit = () => setPlace((p) => clamp(p));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [clamp]);

  // A new size or hiding captions changes the box: check it still fits, and keep the keyboard focus inside.
  useEffect(() => {
    setPlace((p) => clamp(p));
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (place.size === 'orb' ? orbButton : shrinkButton).current?.focus();
  }, [place.size, captions, clamp]);

  // What the agent is saying now, following the voice.
  useEffect(() => {
    if (phase !== 'speaking' || place.size === 'orb') {
      setSaying('');
      return;
    }
    const read = () => setSaying(spoken());
    read();
    const t = window.setInterval(read, 200);
    return () => window.clearInterval(t);
  }, [phase, spoken, place.size]);

  const change = (patch: Partial<FloatPlace>) =>
    setPlace((p) => {
      const next = { ...p, ...patch };
      savePlace(next);
      return next;
    });
  const resize = (size: FloatSize) => {
    moveFocus.current = true;
    change({ size });
  };

  // Drag by the card's top row, or by the orb itself. A short movement still counts as a tap.
  const dragProps = {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('[data-no-drag]')) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { px: e.clientX, py: e.clientY, x: place.x, y: place.y };
      dragged.current = false;
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.px;
      const dy = e.clientY - d.py;
      if (!dragged.current && Math.hypot(dx, dy) < DRAG_START) return;
      dragged.current = true;
      setPlace((p) => clamp({ ...p, x: d.x - dx, y: d.y - dy }));
    },
    onPointerUp: () => {
      if (!drag.current) return;
      drag.current = null;
      if (dragged.current)
        setPlace((p) => {
          savePlace(p);
          return p;
        });
    },
    onPointerCancel: () => {
      drag.current = null;
    },
  };

  const label = paused
    ? l.onHold
    : pausedForQuiet && muted
      ? 'Paused (quiet)'
      : reconnecting
        ? l.reconnecting
        : ptt && phase === 'listening'
          ? holding
            ? l.phase.listening
            : 'Hold Space to talk'
          : phase === 'speaking'
            ? 'Speaking'
            : phase === 'muted'
              ? 'Mic off'
              : l.phase[phase];

  let body: ReactNode;
  if (place.size === 'orb') {
    body = (
      <div key="orb" className="va-float-orb-wrap">
        <button
          ref={orbButton}
          type="button"
          {...dragProps}
          onClick={() => {
            if (dragged.current) {
              dragged.current = false;
              return;
            }
            resize('card');
          }}
          aria-label={`Talking with the agent: ${label}. Show the controls`}
          title="Tap for the controls. Drag to move."
          className="va-float-orb"
        >
          <VoiceVisual phase={phase} spectrum={spectrum} size={52} />
        </button>
        {(muted || error) && (
          <span aria-hidden="true" className={`va-float-badge${error ? ' va-float-badge-error' : ''}`}>
            {error ? <TriangleAlert size={12} /> : <MicOff size={12} />}
          </span>
        )}
        <span className="va-sr-only" role="status">
          {error || label}
        </span>
      </div>
    );
  } else {
    const who = error ? '' : phase === 'hearing' && heard ? 'You' : phase === 'thinking' ? '' : 'Agent';
    const caption = show(
      error || (phase === 'hearing' && heard ? heard : phase === 'speaking' ? tail(saying, 150) : phase === 'thinking' ? '' : tail(lastAnswer, 150)),
    );
    const iconButton = 'va-btn va-btn-quiet va-btn-sm va-btn-icon va-btn-round';
    body = (
      <div key="card" role="region" aria-label="Talking with the agent" className="va-float-card">
        <div {...dragProps} className="va-float-head" title="Drag to move">
          <VoiceVisual phase={phase} spectrum={spectrum} size={46} />
          <div className="va-float-title-wrap">
            <p className="va-float-title" role="status">
              {label}
            </p>
            <p className="va-float-sub">
              Agent
              {startedAt > 0 && (
                <>
                  {' '}
                  · <Elapsed since={startedAt} />
                </>
              )}
            </p>
          </div>
          <div data-no-drag className="va-float-actions">
            {ptt && onHold ? (
              <button
                type="button"
                {...holdProps(onHold)}
                aria-pressed={holding}
                aria-label={l.holdToTalk}
                aria-keyshortcuts="Space"
                title="Hold to talk (or hold Space)"
                className={`va-btn va-btn-sm va-btn-icon va-btn-round va-btn-hold ${holding ? 'va-btn-holding' : 'va-btn-quiet'}`}
              >
                <Mic size={16} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onMute(!muted)}
                aria-pressed={muted}
                aria-label={muted ? l.unmute : l.mute}
                aria-keyshortcuts="M"
                title={muted ? 'Turn the microphone on (M)' : 'Mute (M)'}
                className={`va-btn va-btn-sm va-btn-icon va-btn-round ${muted ? 'va-btn-mute-on' : 'va-btn-quiet'}`}
              >
                {muted ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
            )}
            {onStop && (phase === 'speaking' || phase === 'thinking') && (
              <button type="button" onClick={onStop} aria-label="Stop speaking" title="Stop speaking" className={iconButton}>
                <Square size={13} className="va-fill-current" />
              </button>
            )}
            {onPause && (
              <button
                type="button"
                onClick={() => onPause(!paused)}
                aria-pressed={paused}
                aria-label={paused ? 'Resume the conversation' : 'Put the conversation on hold'}
                title={paused ? l.resume : l.hold}
                className={paused ? 'va-btn va-btn-sm va-btn-icon va-btn-round va-btn-paused' : iconButton}
              >
                {paused ? <Play size={13} className="va-fill-current" /> : <Pause size={13} className="va-fill-current" />}
              </button>
            )}
            {onSettings && (
              <button type="button" onClick={onSettings} aria-label="Voice settings" title="Voice settings" className={iconButton}>
                <SlidersHorizontal size={16} />
              </button>
            )}
            <button type="button" onClick={onOpen} aria-label="Open the full voice screen" title="Full screen" className={iconButton}>
              <Maximize2 size={16} />
            </button>
            <button
              ref={shrinkButton}
              type="button"
              onClick={() => resize('orb')}
              aria-label="Shrink to the orb"
              title="Shrink to the orb"
              className={iconButton}
            >
              <Minimize2 size={16} />
            </button>
            <button
              type="button"
              onClick={onEnd}
              aria-label="End the conversation"
              title={l.end}
              className="va-btn va-btn-sm va-btn-icon va-btn-round va-btn-danger va-float-end"
            >
              <PhoneOff size={16} />
            </button>
          </div>
        </div>
        {(reconnecting || pauseSoon || paused) && (
          <div data-no-drag className="va-float-notice">
            <VoiceNotice
              reconnecting={reconnecting}
              pauseSoon={pauseSoon}
              onKeepListening={onKeepListening}
              paused={paused}
              deviceChanged={deviceChanged}
              onResume={onPause && (() => onPause(false))}
            />
          </div>
        )}
        {confirm && onConfirm && (
          <div data-no-drag className="va-float-confirm">
            <ConfirmCard confirm={confirm} onAnswer={onConfirm} />
          </div>
        )}
        <div className="va-float-caption-box">
          {captions ? (
            <p className={`va-float-caption${error ? ' va-float-caption-error' : phase === 'hearing' ? ' va-float-caption-hearing' : ''}`}>
              {caption && who && <span className="va-float-caption-who">{who}</span>}
              {caption || (phase === 'thinking' ? 'Thinking about your question…' : 'Talk any time. The page under this keeps working.')}
            </p>
          ) : (
            <p className="va-float-caption-hidden">Captions are hidden.</p>
          )}
          {phase === 'error' && onRetry && (
            <button type="button" onClick={onRetry} className="va-btn va-btn-secondary va-btn-sm va-float-retry">
              {l.tryAgain}
            </button>
          )}
          <button
            type="button"
            onClick={() => setCaptions(!captions)}
            aria-pressed={captions}
            aria-label={captions ? l.hideCaptions : l.showCaptions}
            title={captions ? l.hideCaptions : l.showCaptions}
            className="va-btn va-btn-quiet va-btn-sm va-btn-icon va-btn-round va-float-toggle"
          >
            {captions ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button>
        </div>
      </div>
    );
  }

  return createPortal(
    <div
      ref={box}
      style={{ right: place.x, bottom: `calc(${place.y}px + env(safe-area-inset-bottom))` }}
      data-theme={theme}
      className={`va-root va-float-anchor${reduce ? ' va-reduced' : ''}`}
    >
      {body}
    </div>,
    document.body,
  );
}
