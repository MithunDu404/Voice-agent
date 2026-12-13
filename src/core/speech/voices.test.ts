import { describe, expect, it } from 'vitest';
import { getSettings, updateSettings } from '../app/settings.ts';
import { sarvamBody, TTS_MODELS } from '../providers/sarvam.ts';
import { currentVoice, DEFAULT_VOICE, DEFAULT_VOICE_FOR, findVoice, VOICES } from './voices.ts';

const shape = { speed: 1, pitch: 0, loudness: 1, expressive: 0.6, preprocess: false };

describe('voices', () => {
  it('lists every voice once, for both models', () => {
    expect(new Set(VOICES.map((v) => v.id)).size).toBe(VOICES.length);
    expect(VOICES.filter((v) => v.model === 'bulbul:v4-flash')).toHaveLength(191);
    expect(VOICES.filter((v) => v.model === 'bulbul:v3')).toHaveLength(37);
    for (const m of TTS_MODELS) expect(findVoice(DEFAULT_VOICE_FOR[m.id])?.model).toBe(m.id);
  });

  it('builds v4 ids the way Sarvam writes them, with the language from the id', () => {
    expect(findVoice('ishita_enhi_companion')).toMatchObject({
      name: 'Ishita',
      gender: 'female',
      speaks: 'English and Hindi',
      pick: true,
      conversational: true,
    });
    expect(findVoice('ratan_hi_customer_expressive')).toMatchObject({ name: 'Ratan', gender: 'male', speaks: 'Hindi', style: 'customer care, expressive' });
    expect(findVoice('shubh_en_ads')?.conversational).toBe(false);
  });

  it('has voices of both genders for English, Hindi and Hinglish', () => {
    for (const speaks of ['English', 'Hindi', 'English and Hindi'] as const) {
      const of = VOICES.filter((v) => v.model === 'bulbul:v4-flash' && v.speaks === speaks);
      expect(of.some((v) => v.gender === 'female')).toBe(true);
      expect(of.some((v) => v.gender === 'male')).toBe(true);
    }
  });

  it('turns old saved voices into ones the model accepts', () => {
    expect(currentVoice('sarvam:ritu_en_edtech')).toBe('ritu_en_edtech');
    expect(currentVoice('OZ0L6eISlOejga3XjDFt')).toBe(DEFAULT_VOICE);
    expect(currentVoice(undefined)).toBe(DEFAULT_VOICE);
    // A v3 name is not a v4 voice, and the other way round.
    expect(currentVoice('ritu', 'bulbul:v4-flash')).toBe(DEFAULT_VOICE);
    expect(currentVoice('ritu', 'bulbul:v3')).toBe('ritu');
    expect(currentVoice('ritu_en_edtech', 'bulbul:v3')).toBe(DEFAULT_VOICE_FOR['bulbul:v3']);
  });

  it('upgrades settings saved by the ElevenLabs version', () => {
    updateSettings({ voice: 'OZ0L6eISlOejga3XjDFt', voiceHindi: 'sarvam:shruti_hi_edtech', ...({ voiceTone: 'calm', elevenKey: 'x' } as object) });
    const s = getSettings() as unknown as Record<string, unknown>;
    expect(s.voice).toBe(DEFAULT_VOICE);
    expect(s.voiceHindi).toBe('shruti_hi_edtech');
    expect(s.voiceTone).toBeUndefined();
    expect(s.elevenKey).toBeUndefined();
  });
});

describe('asking Sarvam', () => {
  it('sends raw 24 kHz audio, Hindi as hi-IN and the rest as en-IN, under language_code', () => {
    expect(sarvamBody('नमस्ते', 'bulbul:v4-flash', 'shubh_enhi_companion', { ...shape, speed: 1.5 }, 'hi')).toEqual({
      text: 'नमस्ते',
      language_code: 'hi-IN',
      model: 'bulbul:v4-flash',
      speaker: 'shubh_enhi_companion',
      pace: 1.5,
      pitch: 0,
      loudness: 1,
      temperature: 0.6,
      enable_preprocessing: false,
      speech_sample_rate: 24000,
      output_audio_codec: 'linear16',
    });
    expect(sarvamBody('hello', 'bulbul:v3', 'ritu', shape).language_code).toBe('en-IN');
  });

  it("keeps every control inside Sarvam's ranges", () => {
    const b = sarvamBody('hi', 'bulbul:v4-flash', 'x', { speed: 9, pitch: -3, loudness: 0, expressive: 5, preprocess: true });
    expect(b).toMatchObject({ pace: 2, pitch: -0.5, loudness: 0.5, temperature: 1, enable_preprocessing: true });
  });
});
