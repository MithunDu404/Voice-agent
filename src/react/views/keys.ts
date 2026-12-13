import { type PointerEvent as ReactPointerEvent, useEffect } from 'react';

/** M mutes and unmutes while a voice screen is showing, unless the user is typing. */
export function useMuteKey(muted: boolean, onMute: (on: boolean) => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'm' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') || t.isContentEditable)) return;
      e.preventDefault();
      onMute(!muted);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [muted, onMute, enabled]);
}

/**
 * Push-to-talk with the keyboard: hold Space to talk, anywhere except a text box. The key's own job (pressing
 * the focused button) is held back so holding Space never also clicks something.
 */
export function useHoldKey(enabled: boolean, onHold?: (on: boolean) => void) {
  useEffect(() => {
    if (!enabled || !onHold) return;
    const typing = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return Boolean(el && (el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') || el.isContentEditable));
    };
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (!e.repeat) onHold(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || typing(e.target)) return;
      e.preventDefault();
      onHold(false);
    };
    // Switching away while holding must not leave the microphone sending.
    const blur = () => onHold(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [enabled, onHold]);
}

/** Pointer handlers for a hold-to-talk button: down starts, up, leaving or cancelling stops. */
export function holdProps(onHold: (on: boolean) => void) {
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      onHold(true);
    },
    onPointerUp: () => onHold(false),
    onPointerCancel: () => onHold(false),
    onLostPointerCapture: () => onHold(false),
    // Keyboard users: Enter does not hold, so the button says to use Space instead.
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === 'Enter') e.preventDefault();
    },
  };
}
