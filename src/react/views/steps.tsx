import type { AgentStep, PendingConfirm } from '../../core/agent/agent.ts';
import { Check, TriangleAlert } from '../icons.tsx';
import { useLabels } from '../labels.ts';

/** What the agent did, is doing, or asks to do, under its answer. */
export function Steps({ steps, onUndo }: { steps: AgentStep[]; onUndo?: (id: number) => void }) {
  const l = useLabels();
  return (
    <ul className="va-steps">
      {steps.map((s) => (
        <li key={s.id} className={`va-step va-step-${s.status}`}>
          {s.status === 'running' ? (
            <span className="va-spinner" aria-hidden="true" />
          ) : s.status === 'failed' ? (
            <TriangleAlert size={12} />
          ) : s.status === 'waiting' ? (
            <span className="va-step-q" aria-hidden="true">
              ?
            </span>
          ) : (
            <Check size={12} />
          )}
          <span>{s.label}</span>
          {s.undoable && onUndo && (
            <button type="button" onClick={() => onUndo(s.id)} className="va-btn va-btn-quiet va-btn-xs va-step-undo">
              {l.undo}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The question an action waits on, with Confirm and Cancel. Saying "yes" or "no" works too. */
export function ConfirmCard({ confirm, onAnswer, voice }: { confirm: PendingConfirm; onAnswer: (yes: boolean) => void; voice?: boolean }) {
  const l = useLabels();
  return (
    <div className="va-confirm" role="group" aria-label="Confirm the action">
      <p className="va-confirm-q">{confirm.question}</p>
      {voice && <p className="va-confirm-hint">Say yes or no, or press a button.</p>}
      <div className="va-confirm-actions">
        <button type="button" onClick={() => onAnswer(false)} className="va-btn va-btn-secondary va-btn-sm">
          {l.cancel}
        </button>
        <button type="button" onClick={() => onAnswer(true)} className="va-btn va-btn-primary va-btn-sm">
          {l.confirm}
        </button>
      </div>
    </div>
  );
}
