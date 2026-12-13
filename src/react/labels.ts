import { createContext, createElement, type ReactNode, useContext, useMemo } from 'react';
import type { VoicePhase } from '../core/pipeline/session.ts';

export interface VoiceLabels {
  phase: Record<VoicePhase, string>;
  talk: string;
  typeInstead: string;
  startTalking: string;
  mute: string;
  unmute: string;
  stop: string;
  end: string;
  endVoice: string;
  hold: string;
  resume: string;
  holdToTalk: string;
  talking: string;
  showChat: string;
  showCaptions: string;
  hideCaptions: string;
  keepListening: string;
  onHold: string;
  reconnecting: string;
  tryAgain: string;
  send: string;
  askSomething: string;
  settings: string;
  close: string;
  minimise: string;
  done: string;
  cancel: string;
  confirm: string;
  undo: string;
}

export const ENGLISH_LABELS: VoiceLabels = {
  phase: {
    off: 'Voice is off',
    starting: 'Starting the microphone…',
    listening: 'Listening',
    hearing: 'Hearing you',
    thinking: 'Thinking',
    speaking: 'Speaking. Talk to interrupt.',
    muted: 'Microphone off',
    error: 'Voice stopped',
  },
  talk: 'Talk',
  typeInstead: 'Type instead',
  startTalking: 'Start talking',
  mute: 'Mute the microphone',
  unmute: 'Turn the microphone on',
  stop: 'Stop',
  end: 'End',
  endVoice: 'End voice',
  hold: 'Hold',
  resume: 'Resume',
  holdToTalk: 'Hold to talk',
  talking: 'Talking…',
  showChat: 'Show the chat',
  showCaptions: 'Show captions',
  hideCaptions: 'Hide captions',
  keepListening: 'Keep listening',
  onHold: 'On hold',
  reconnecting: 'Reconnecting…',
  tryAgain: 'Try again',
  send: 'Send',
  askSomething: 'Ask something…',
  settings: 'Settings',
  close: 'Close',
  minimise: 'Minimise',
  done: 'Done',
  cancel: 'Cancel',
  confirm: 'Confirm',
  undo: 'Undo',
};

export const HINDI_LABELS: VoiceLabels = {
  phase: {
    off: 'Voice band hai',
    starting: 'Mic shuru ho rahi hai…',
    listening: 'Sun rahe hain',
    hearing: 'Aapki baat sun rahe hain',
    thinking: 'Soch rahe hain',
    speaking: 'Bol rahe hain. Beech mein bol kar rokein.',
    muted: 'Mic band',
    error: 'Voice ruk gayi',
  },
  talk: 'Bolein',
  typeInstead: 'Likh kar poochein',
  startTalking: 'Baat shuru karein',
  mute: 'Mic band karein',
  unmute: 'Mic chalu karein',
  stop: 'Rokein',
  end: 'Band karein',
  endVoice: 'Voice band karein',
  hold: 'Hold karein',
  resume: 'Phir shuru karein',
  holdToTalk: 'Daba kar bolein',
  talking: 'Boliye…',
  showChat: 'Chat dikhayein',
  showCaptions: 'Captions dikhayein',
  hideCaptions: 'Captions chhupayein',
  keepListening: 'Sunte rahein',
  onHold: 'Hold par hai',
  reconnecting: 'Phir se jud rahe hain…',
  tryAgain: 'Phir koshish karein',
  send: 'Bhejein',
  askSomething: 'Kuch poochein…',
  settings: 'Settings',
  close: 'Band karein',
  minimise: 'Chhota karein',
  done: 'Ho gaya',
  cancel: 'Radd karein',
  confirm: 'Confirm karein',
  undo: 'Wapas lein',
};

/** What apps pass: any of the words, and any of the phase names. */
export type VoiceLabelsInput = Partial<Omit<VoiceLabels, 'phase'>> & { phase?: Partial<Record<VoicePhase, string>> };

export const LabelsContext = createContext<VoiceLabels>(ENGLISH_LABELS);

export function useLabels(): VoiceLabels {
  return useContext(LabelsContext);
}

export function LabelsProvider({ labels, children }: { labels?: VoiceLabelsInput; children: ReactNode }) {
  const value = useMemo<VoiceLabels>(() => {
    if (!labels) return ENGLISH_LABELS;
    return {
      ...ENGLISH_LABELS,
      ...labels,
      phase: labels.phase ? { ...ENGLISH_LABELS.phase, ...labels.phase } : ENGLISH_LABELS.phase,
    };
  }, [labels]);

  return createElement(LabelsContext.Provider, { value }, children);
}
