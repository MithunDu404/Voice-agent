import type { VoicePhase } from '../../core/pipeline/session.ts';
import { Maximize2, Mic, MicOff } from '../icons.tsx';
import { useLabels } from '../labels.ts';
import { useCaptionText } from './captions.ts';
import { type Levels, Orb } from './visuals.tsx';

export interface VoiceStripProps {
  phase: VoicePhase;
  /** The microphone is off. It can be off while the agent is still speaking. */
  muted: boolean;
  levels: Levels;
  error: string;
  onMute: (on: boolean) => void;
  onEnd: () => void;
  heard: string;
  onLive: () => void;
}

/** A slim bar above the text box while voice runs in chat view. */
export function VoiceStrip({ phase, muted, levels, error, onMute, onEnd, heard, onLive }: VoiceStripProps) {
  const l = useLabels();
  return (
    <div className="va-root va-strip">
      <Orb phase={phase} levels={levels} size={14} />
      <p className="va-strip-text">
        {error ? (
          <span role="alert" className="va-text-error">
            {error}
          </span>
        ) : (
          <StripText heard={heard} label={l.phase[phase]} />
        )}
      </p>
      {/* Only the state is announced, not every word heard. */}
      <span className="va-sr-only" role="status">
        {error ? '' : l.phase[phase]}
      </span>
      <button
        type="button"
        onClick={() => onMute(!muted)}
        aria-label={muted ? l.unmute : l.mute}
        aria-pressed={muted}
        className="va-btn va-btn-quiet va-btn-sm va-btn-icon"
      >
        {muted ? <MicOff size={14} /> : <Mic size={14} />}
      </button>
      <button type="button" onClick={onLive} aria-label="Open the voice view" className="va-btn va-btn-quiet va-btn-sm va-btn-icon">
        <Maximize2 size={14} />
      </button>
      <button type="button" onClick={onEnd} className="va-btn va-btn-quiet va-btn-sm">
        {l.endVoice}
      </button>
    </div>
  );
}

function StripText({ heard, label }: { heard: string; label: string }) {
  const show = useCaptionText();
  return <>{heard ? show(heard) : label}</>;
}
