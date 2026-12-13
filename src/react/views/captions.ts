import { useCallback, useEffect, useState } from 'react';
import { toRoman } from '../../core/speech/translit.ts';
import { useVoiceSettings } from '../hooks.ts';

export const words = (t: string) => t.split(/\s+/).filter(Boolean);

const CAPTIONS_KEY = 'voice-agent-captions';
let captionsOn = (() => {
  try {
    return localStorage.getItem(CAPTIONS_KEY) !== 'off';
  } catch {
    return true;
  }
})();
const captionListeners = new Set<() => void>();

/** Captions on or off, shared by the voice screen and the floating window, and remembered. */
export function useCaptions(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(captionsOn);
  useEffect(() => {
    const l = () => setOn(captionsOn);
    captionListeners.add(l);
    return () => {
      captionListeners.delete(l);
    };
  }, []);
  const set = useCallback((next: boolean) => {
    captionsOn = next;
    try {
      localStorage.setItem(CAPTIONS_KEY, next ? 'on' : 'off');
    } catch {
      // Not remembered: it only lasts for this visit.
    }
    captionListeners.forEach((l) => l());
  }, []);
  return [on, set];
}

/** Captions as the user wants to read them: Hindi in Roman letters when that is switched on. */
export function useCaptionText(): (text: string) => string {
  const { romanHindi } = useVoiceSettings();
  return romanHindi ? toRoman : (t: string) => t;
}
