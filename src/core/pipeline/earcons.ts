export type Earcon = 'start' | 'end' | 'stop';

import { acquireAudio, releaseAudio } from './audio.ts';

/** The kit's shared context, held for as long as the cue plays. */
function getAudioContext(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  const ctx = acquireAudio();
  window.setTimeout(releaseAudio, 600);
  return ctx;
}

/** Returns false when the page is hidden so cues respect do-not-disturb. */
export function earconsAllowed(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden';
}

function playTone(ctx: AudioContext, startFreq: number, endFreq: number, startTime: number, durationSec: number, peak: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(startFreq, startTime);
  if (endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + durationSec);
  }

  const attack = Math.min(0.01, durationSec * 0.25);
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peak, startTime + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + durationSec + 0.005);
}

/** Plays a short synthesized sound cue for voice-agent state changes. */
export function playEarcon(kind: Earcon, volume = 0.18): void {
  if (!earconsAllowed()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const peak = Math.max(0.0002, Math.min(volume, 1));
    const now = ctx.currentTime;

    if (kind === 'start') {
      // Microphone opened, agent is listening: soft rising two-note chime (~180 ms).
      playTone(ctx, 660, 660, now, 0.085, peak);
      playTone(ctx, 880, 880, now + 0.085, 0.095, peak);
    } else if (kind === 'end') {
      // User's turn ended, agent is thinking: short low tick (~90 ms).
      playTone(ctx, 520, 460, now, 0.09, peak);
    } else {
      // Voice ended: soft falling two-note chime (~200 ms).
      playTone(ctx, 880, 880, now, 0.095, peak);
      playTone(ctx, 587, 587, now + 0.095, 0.105, peak);
    }
  } catch {
    // Sound cues must never throw or disrupt the voice agent.
  }
}
