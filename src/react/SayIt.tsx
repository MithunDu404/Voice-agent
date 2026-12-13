import { useCallback, useEffect, useRef, useState } from 'react';
import { Listener } from '../core/pipeline/listener.ts';
import { appendSpoken } from '../core/pipeline/sentences.ts';
import { micMessage } from '../core/pipeline/session.ts';
import { useVoiceAvailable } from './hooks.ts';
import { Mic, Square } from './icons.tsx';

export { appendSpoken };

/*
 * "Say it": answer out loud instead of typing. The same Deepgram stream as the voice agent, without the
 * agent's voice. Words appear as they are spoken; each finished sentence is added to the box.
 * It stops by itself after a few quiet seconds, so it never listens (or bills) longer than needed.
 */

const QUIET_STOP_MS = 6000;

type State = 'off' | 'starting' | 'on';

export function useDictation(onText: (text: string) => void, keyterms?: string[]) {
  const [state, setState] = useState<State>('off');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const listener = useRef<Listener | null>(null);
  const quiet = useRef(0);
  const add = useRef(onText);
  add.current = onText;
  const terms = useRef(keyterms);
  terms.current = keyterms;

  const stop = useCallback(() => {
    window.clearTimeout(quiet.current);
    listener.current?.stop();
    listener.current = null;
    setInterim('');
    setState('off');
  }, []);

  const armQuiet = useCallback(() => {
    window.clearTimeout(quiet.current);
    quiet.current = window.setTimeout(stop, QUIET_STOP_MS);
  }, [stop]);

  const start = useCallback(async () => {
    if (listener.current) return;
    setError('');
    setState('starting');
    const l = new Listener(
      {
        onOpen: () => {
          setState('on');
          armQuiet();
        },
        onHearing: (text) => {
          setInterim(text);
          window.clearTimeout(quiet.current);
        },
        onTurn: (text) => {
          setInterim('');
          add.current(text);
          armQuiet();
        },
        onError: (m) => {
          setError(m);
          stop();
        },
      },
      terms.current ?? [],
    );
    listener.current = l;
    try {
      await l.start();
    } catch (e) {
      setError(micMessage(e));
      stop();
    }
  }, [armQuiet, stop]);

  useEffect(() => stop, [stop]);

  return { state, interim, error, start, stop };
}

/** A small "Say it" button with the words being heard next to it. Hidden where voice is not available. */
export function SayIt({ onText, keyterms, className = '' }: { onText: (text: string) => void; keyterms?: string[]; className?: string }) {
  const available = useVoiceAvailable();
  const d = useDictation(onText, keyterms);
  if (!available) return null;
  const on = d.state !== 'off';
  return (
    <div className={className ? `va-root va-sayit ${className}` : 'va-root va-sayit'}>
      <button
        type="button"
        onClick={() => (on ? d.stop() : void d.start())}
        aria-pressed={on}
        className={`va-btn va-btn-sm ${on ? 'va-btn-secondary va-btn-active' : 'va-btn-quiet'}`}
      >
        {on ? <Square size={12} className="va-fill-current" /> : <Mic size={14} />}
        {d.state === 'starting' ? 'Starting…' : on ? 'Stop' : 'Say it'}
      </button>
      {/* Only the state is announced, not every word heard. */}
      <span className="va-sr-only" role="status">
        {d.state === 'on' ? 'Listening' : ''}
      </span>
      <p className="va-sayit-status">
        {d.error ? (
          <span role="alert" className="va-text-error">
            {d.error}
          </span>
        ) : d.interim ? (
          <span className="va-sayit-interim">{d.interim}</span>
        ) : d.state === 'on' ? (
          'Listening. Speak now.'
        ) : null}
      </p>
    </div>
  );
}
