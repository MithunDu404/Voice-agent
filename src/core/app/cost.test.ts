import { afterEach, describe, expect, it, vi } from 'vitest';
import { KEYTERM_PER_MINUTE, listeningUsd, sttModel } from '../providers/deepgram.ts';
import { INR_PER_USD, speakingUsd } from '../providers/sarvam.ts';
import { countListening, countSpeech, flushVoiceUsage, voiceCostUsd } from './cost.ts';
import { getUsage, resetUsage } from './settings.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  resetUsage();
});

describe('what voice costs', () => {
  it("prices listening by the minute at the chosen model's rate, plus key terms", () => {
    expect(listeningUsd(600, 'nova-3-multi', false)).toBeCloseTo(10 * 0.0058, 10);
    expect(listeningUsd(600, 'flux-en', true)).toBeCloseTo(10 * (sttModel('flux-en').perMinute + KEYTERM_PER_MINUTE), 10);
    expect(listeningUsd(60, 'nova-3', false)).toBeLessThan(listeningUsd(60, 'flux-multi', false));
  });

  it('prices speech by the character, in rupees turned into dollars', () => {
    expect(speakingUsd(10_000, 'bulbul:v4-flash')).toBeCloseTo(20 / INR_PER_USD, 10);
    expect(speakingUsd(10_000, 'bulbul:v3')).toBeCloseTo(30 / INR_PER_USD, 10);
  });

  it('keeps the money as it is counted, so a later change of model does not reprice the past', () => {
    vi.stubGlobal('window', { setTimeout: () => 1, clearTimeout: () => {}, addEventListener: () => {} });
    countListening(60, 'flux-multi', false);
    countSpeech(1000, 'bulbul:v3');
    countSpeech(-1000, 'bulbul:v3');
    countSpeech(1000, 'bulbul:v4-flash');
    flushVoiceUsage();
    const u = getUsage();
    expect(u.sttSeconds).toBe(60);
    expect(u.sttUsd).toBeCloseTo(0.0078, 10);
    expect(u.ttsChars).toBe(1000);
    expect(u.ttsUsd).toBeCloseTo(2 / INR_PER_USD, 10);
    expect(voiceCostUsd(u)).toBeCloseTo(u.sttUsd + u.ttsUsd, 10);
  });
});
