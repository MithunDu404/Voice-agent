import { useEffect, useRef, useState } from 'react';
import type { PendingConfirm, Suggestion, Turn } from '../../core/agent/agent.ts';
import { voiceDebug } from '../../core/app/config.ts';
import type { TurnTiming, VoicePhase } from '../../core/pipeline/session.ts';
import { useReducedMotion, useRoutes } from '../hooks.ts';
import { MessageSquareText, Mic, MicOff, Pause, PhoneOff, Play, Square } from '../icons.tsx';
import { useLabels } from '../labels.ts';
import { useCaptions, useCaptionText, words } from './captions.ts';
import { holdProps, useHoldKey, useMuteKey } from './keys.ts';
import { Elapsed, TalkCost, TurnTimes, useShortScreen, VoiceNotice } from './status.tsx';
import { ConfirmCard, Steps } from './steps.tsx';
import { type Spectrum, VoiceVisual } from './visuals.tsx';

/*
 * What you see while talking.
 *  - The voice picture: a ring that takes the shape of the sound. It follows the microphone while listening
 *    and the agent's voice while it speaks. A short arc circles while the answer is being written.
 *  - Under it, the state in words and how long the conversation has run, so nothing depends on the picture.
 *  - The conversation as text. The answer lights up sentence by sentence as it is spoken, so you can
 *    read along, and the part still to come stays grey.
 *  - Things to say, as buttons, for anyone who does not know what to ask.
 */

/** The answer, lit up as far as the voice has got. */
function FollowAlong({ text, spoken, following }: { text: string; spoken: () => string; following: boolean }) {
  const [heardWords, setHeardWords] = useState(0);
  useEffect(() => {
    if (!following) return;
    const t = window.setInterval(() => setHeardWords(words(spoken()).length), 120);
    return () => window.clearInterval(t);
  }, [following, spoken]);
  const show = useCaptionText();
  const all = words(show(text));
  const lit = following ? heardWords : all.length;
  return (
    <p className="va-follow">
      {all.map((w, i) => (
        <span key={i} className={`va-word${i < lit ? ' va-word-lit' : ''}`}>
          {w}{' '}
        </span>
      ))}
    </p>
  );
}

export interface VoiceLiveProps {
  phase: VoicePhase;
  /** The microphone is off. It can be off while the agent is still speaking. */
  muted: boolean;
  error: string;
  onMute: (on: boolean) => void;
  onEnd: () => void;
  /** Start voice again after it stopped with an error. */
  onRetry?: () => void;
  /** The voice failed several times: answers show as text only. */
  voiceOff?: boolean;
  /** Turn the voice back on after voiceOff. */
  onRetryVoice?: () => void;
  spectrum: Spectrum;
  spoken: () => string;
  heard: string;
  /** The conversation so far, oldest first. The last assistant turn is the answer being given. */
  turns: Turn[];
  place?: { label: string; progress?: number };
  startedAt: number;
  pausedForQuiet: boolean;
  suggestions?: Suggestion[];
  onSuggest?: (s: Suggestion) => void;
  onShowChat: () => void;
  /** Stops the answer being thought or said. Shows a Stop button while the agent has the turn. */
  onStop?: () => void;
  /** An action waiting for the user's yes. */
  confirm?: PendingConfirm | null;
  onConfirm?: (yes: boolean) => void;
  onUndo?: (stepId: number) => void;
  /** Show what this conversation has cost so far, next to the timer. Default true. */
  showCost?: boolean;
  /** Push-to-talk is on: the mic button becomes hold-to-talk, and Space works too. */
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
  /** The last spoken turn's timings. Shown only in debug mode (configureVoiceAgent({ debug: true })). */
  timing?: TurnTiming | null;
}

/** The full voice screen inside the panel. */
export function VoiceLive({
  phase,
  muted,
  spectrum,
  spoken,
  error,
  onMute,
  onEnd,
  heard,
  turns,
  place,
  startedAt,
  pausedForQuiet,
  suggestions = [],
  onSuggest,
  onShowChat,
  onRetry,
  voiceOff,
  onRetryVoice,
  onStop,
  confirm,
  onConfirm,
  onUndo,
  showCost = true,
  pushToTalk = false,
  holding = false,
  onHold,
  reconnecting,
  pauseSoon,
  onKeepListening,
  paused = false,
  deviceChanged = false,
  onPause,
  timing,
}: VoiceLiveProps) {
  const l = useLabels();
  const reduce = useReducedMotion();
  const ttsReady = useRoutes()?.tts !== 'none';
  const [captions, setCaptions] = useCaptions();
  const show = useCaptionText();
  const live = phase !== 'starting' && phase !== 'error' && phase !== 'off';
  const ptt = pushToTalk && Boolean(onHold);
  useMuteKey(muted, onMute, live && !ptt);
  useHoldKey(live && ptt, onHold);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const shown = turns.slice(-5);
  const lastAnswerAt = shown.map((t) => t.role).lastIndexOf('assistant');
  const lastAnswer = lastAnswerAt >= 0 ? shown[lastAnswerAt] : undefined;
  const lastText = shown[shown.length - 1]?.text ?? '';
  const lastStepsCount = lastAnswer?.steps?.length ?? 0;

  // Keep the newest words in view, unless you scrolled up to read.
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [heard, lastText, shown.length, lastStepsCount]);

  const idle = phase === 'listening' || phase === 'muted';
  const short = useShortScreen();
  const progress = place?.progress !== undefined ? Math.max(0, Math.min(1, place.progress)) : undefined;

  return (
    // On a very short window the whole screen scrolls rather than letting the controls spill over the note below.
    <div className={`va-root va-live${reduce ? ' va-reduced' : ''}`}>
      {place && (
        <div className="va-place">
          <span className="va-place-label">{place.label}</span>
          {progress !== undefined && (
            <span className="va-place-track" aria-hidden="true">
              <span className="va-place-fill" style={{ width: `${progress * 100}%` }} />
            </span>
          )}
        </div>
      )}

      <div className={`va-stage va-stage-${phase}`}>
        <VoiceVisual phase={phase} spectrum={spectrum} size={short ? 112 : 164} />
        <p className="va-phase">
          {/* Plain text, not an exit animation: the state must change the moment it changes. Only the state is
              announced; the ticking timer and cost sit outside the live region. */}
          <span role="status" aria-atomic="true" className="va-phase-label">
            {paused
              ? l.onHold
              : pausedForQuiet && phase === 'muted'
                ? 'Paused: nobody spoke for a while'
                : ptt && phase === 'listening'
                  ? holding
                    ? 'Listening. Let go to send.'
                    : 'Hold Space or the talk button to talk'
                  : l.phase[phase]}
          </span>
          {startedAt > 0 && (
            <span className="va-meta">
              · <Elapsed since={startedAt} />
              {showCost && (
                <>
                  {' '}
                  · <TalkCost since={startedAt} />
                </>
              )}
            </span>
          )}
        </p>
        {error && (
          <p role="alert" className="va-stage-error">
            {error}
          </p>
        )}
        {!ttsReady && !error && <p className="va-meta">Voice output is off — add a Sarvam key in Settings to hear replies aloud.</p>}
        {voiceOff && onRetryVoice && (
          <button type="button" onClick={onRetryVoice} className="va-btn va-btn-secondary va-btn-sm va-retry-btn">
            {l.tryAgain}
          </button>
        )}
        {phase === 'error' && onRetry && (
          <button type="button" onClick={onRetry} className="va-btn va-btn-secondary va-btn-sm va-retry-btn">
            {l.tryAgain}
          </button>
        )}
      </div>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="va-scroll"
      >
        <div className="va-thread">
          {!captions && <p className="va-empty">Captions are hidden. Press CC to show them.</p>}
          {captions && shown.length === 0 && !heard && (
            <p className="va-empty">
              {phase === 'starting'
                ? 'Allow the microphone if the browser asks.'
                : 'Ask anything, in English or Hindi. Talk over the agent at any time to stop it.'}
            </p>
          )}
          {captions &&
            shown.map((t, i) => {
              const old = i < shown.length - 2;
              if (t.role === 'user')
                return (
                  <p key={t.id} className={`va-turn-anim va-turn-user${old ? ' va-turn-old' : ''}`}>
                    {show(t.text)}
                  </p>
                );
              return (
                <div key={t.id} className={`va-turn-anim va-turn-assistant${old ? ' va-turn-old' : ''}`}>
                  {i === lastAnswerAt && t.steps && t.steps.length > 0 && <Steps steps={t.steps} onUndo={onUndo} />}
                  {t.text &&
                    (i === lastAnswerAt ? (
                      <FollowAlong text={t.text} spoken={spoken} following={ttsReady && !voiceOff && (phase === 'speaking' || phase === 'thinking')} />
                    ) : (
                      <p className="va-turn-text">{show(t.text)}</p>
                    ))}
                  {t.error && <p className="va-turn-error">{t.error}</p>}
                </div>
              );
            })}
          {captions && heard && <p className="va-heard">{show(heard)}</p>}
        </div>
      </div>

      <VoiceNotice
        reconnecting={reconnecting}
        pauseSoon={pauseSoon}
        onKeepListening={onKeepListening}
        paused={paused}
        deviceChanged={deviceChanged}
        onResume={onPause && (() => onPause(false))}
      />
      {timing && voiceDebug() && <TurnTimes t={timing} />}
      {confirm && onConfirm && <ConfirmCard confirm={confirm} onAnswer={onConfirm} voice />}

      {suggestions.length > 0 && (
        <div className={`va-suggestions${idle ? '' : ' va-suggestions-dim'}`}>
          {suggestions.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => onSuggest?.({ ...s, prompt: s.prompt ?? s.label })}
              disabled={!idle}
              className="va-btn va-btn-secondary va-btn-sm"
            >
              {s.label}
            </button>
          ))}
        </div>
      )}

      <div className="va-controls">
        <button
          type="button"
          onClick={onShowChat}
          aria-label={l.showChat}
          title={l.showChat}
          className="va-btn va-btn-quiet va-btn-lg va-btn-icon va-btn-round"
        >
          <MessageSquareText size={20} />
        </button>
        <button
          type="button"
          onClick={() => setCaptions(!captions)}
          aria-pressed={captions}
          aria-label={captions ? l.hideCaptions : l.showCaptions}
          title={captions ? l.hideCaptions : l.showCaptions}
          className="va-btn va-btn-quiet va-btn-lg va-btn-icon va-btn-round va-btn-cc"
        >
          CC
        </button>
        {ptt && onHold ? (
          <button
            type="button"
            {...holdProps(onHold)}
            aria-pressed={holding}
            aria-label={l.holdToTalk}
            aria-keyshortcuts="Space"
            title="Hold to talk (or hold Space)"
            disabled={!live}
            className={`va-btn va-btn-lg va-btn-round va-btn-hold ${holding ? 'va-btn-holding' : 'va-btn-secondary'}`}
          >
            <Mic size={22} />
            <span>{holding ? l.talking : l.holdToTalk}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onMute(!muted)}
            aria-pressed={muted}
            aria-label={muted ? l.unmute : l.mute}
            aria-keyshortcuts="M"
            title={muted ? 'Turn the microphone on (M)' : 'Mute (M)'}
            disabled={phase === 'starting' || phase === 'error'}
            className={`va-btn va-btn-lg va-btn-icon va-btn-round va-btn-mic ${muted ? 'va-btn-mute-on' : 'va-btn-secondary'}`}
          >
            {muted ? <MicOff size={24} /> : <Mic size={24} />}
          </button>
        )}
        {onStop && (
          <button
            type="button"
            onClick={onStop}
            disabled={phase !== 'speaking' && phase !== 'thinking'}
            aria-label={phase === 'thinking' ? 'Stop the answer' : 'Stop speaking'}
            title={phase === 'thinking' ? 'Stop the answer' : 'Stop speaking'}
            className="va-btn va-btn-secondary va-btn-lg va-btn-icon va-btn-round va-btn-stop"
          >
            <Square size={18} className="va-fill-current" />
          </button>
        )}
        {onPause && (
          <button
            type="button"
            onClick={() => onPause(!paused)}
            aria-pressed={paused}
            aria-label={paused ? 'Resume the conversation' : 'Put the conversation on hold'}
            title={paused ? l.resume : 'Hold: stop listening and talking'}
            disabled={!live}
            className={`va-btn va-btn-lg va-btn-icon va-btn-round va-btn-pause ${paused ? 'va-btn-paused' : 'va-btn-secondary'}`}
          >
            {paused ? <Play size={18} className="va-fill-current" /> : <Pause size={18} className="va-fill-current" />}
          </button>
        )}
        <button
          type="button"
          onClick={onEnd}
          aria-label="End the conversation"
          title={l.end}
          className="va-btn va-btn-lg va-btn-icon va-btn-round va-btn-danger"
        >
          <PhoneOff size={20} />
        </button>
      </div>
    </div>
  );
}
