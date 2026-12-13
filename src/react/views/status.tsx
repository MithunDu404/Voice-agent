import { useEffect, useState } from 'react';
import { talkCostUsd } from '../../core/app/cost.ts';
import type { TurnTiming } from '../../core/pipeline/session.ts';
import { useLabels } from '../labels.ts';

/** True on a short window (a laptop with the panel open, a phone on its side), where the big dial would crowd out the controls. */
export function useShortScreen(): boolean {
  const q = '(max-height: 720px)';
  const [short, setShort] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setShort(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return short;
}

/** What this conversation has cost so far, answers and voice together. Voice is an estimate. */
export function TalkCost({ since }: { since: number }) {
  const [usd, setUsd] = useState(talkCostUsd);
  useEffect(() => {
    if (!since) return;
    const t = window.setInterval(() => setUsd(talkCostUsd()), 2000);
    return () => window.clearInterval(t);
  }, [since]);
  if (!since) return null;
  return (
    <span className="va-tabular" title="What this conversation has cost so far. The voice part is an estimate.">
      {usd < 0.01 ? 'under USD 0.01' : `about USD ${usd.toFixed(2)}`}
    </span>
  );
}

export function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [since]);
  if (!since) return null;
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <span className="va-tabular" role="timer" aria-label={`${Math.floor(s / 60)} minutes ${s % 60} seconds`}>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
    </span>
  );
}

/** A calm line above the controls: the connection is coming back, or the microphone is about to pause. */
export function VoiceNotice({
  reconnecting,
  pauseSoon,
  onKeepListening,
  paused,
  deviceChanged,
  onResume,
}: {
  reconnecting?: boolean;
  pauseSoon?: boolean;
  onKeepListening?: () => void;
  paused?: boolean;
  deviceChanged?: boolean;
  onResume?: () => void;
}) {
  const l = useLabels();
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (paused)
    return (
      <p role="status" className={`va-notice${deviceChanged ? ' va-notice-warn' : ''}`}>
        {deviceChanged ? 'Your headphones or speakers changed, so it stopped talking and is on hold.' : 'On hold. It is not listening or talking.'}
        {onResume && (
          <button type="button" onClick={onResume} className="va-btn va-btn-secondary va-btn-xs">
            {l.resume}
          </button>
        )}
      </p>
    );
  if (reconnecting)
    return (
      <p role="status" className="va-notice va-notice-warn">
        <span className="va-spinner" aria-hidden="true" />
        {offline ? 'You are offline. Voice comes back when the connection does.' : 'Connection lost. Reconnecting… What you say meanwhile is kept.'}
      </p>
    );
  if (pauseSoon)
    return (
      <p role="status" className="va-notice">
        No one has spoken for a while, so the microphone pauses in a few seconds.
        {onKeepListening && (
          <button type="button" onClick={onKeepListening} className="va-btn va-btn-secondary va-btn-xs">
            {l.keepListening}
          </button>
        )}
      </p>
    );
  return null;
}

/** Debug mode: how long the last spoken turn took, stage by stage. */
export function TurnTimes({ t }: { t: TurnTiming }) {
  const sec = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
  return (
    <p className="va-debug" title="From the end of your voice to the agent's first sound">
      Last turn {sec(t.totalMs)}: hearing {sec(t.hearMs)} · model {sec(t.modelMs)}
      {t.toolRounds > 0 && ` (tools ${sec(t.toolMs)})`} · first piece {sec(t.pieceMs)} · voice {sec(t.voiceMs)}
      {t.voiceWaitMs !== undefined && ` (service ${sec(t.voiceWaitMs)})`}
    </p>
  );
}
