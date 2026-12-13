import { describe, expect, it } from 'vitest';
import { hasDevanagari, toRoman } from './translit.ts';

describe('hasDevanagari', () => {
  it('detects Devanagari characters in pure and mixed text', () => {
    expect(hasDevanagari('नमस्ते')).toBe(true);
    expect(hasDevanagari('cache में data')).toBe(true);
    expect(hasDevanagari('।')).toBe(true);
  });

  it('returns false for plain English, digits, punctuation and emoji', () => {
    expect(hasDevanagari('')).toBe(false);
    expect(hasDevanagari('Hello, world! 123 🚀')).toBe(false);
  });
});

describe('toRoman', () => {
  it('passes English, digits, punctuation and emoji through unchanged', () => {
    const input = 'Hello, world! Cache hit rate: 99.5% 🚀 (v2).';
    expect(toRoman(input)).toBe(input);
  });

  it('transliterates a mixed Hindi-English caption sentence cleanly', () => {
    const input = 'cache में data पास रहता है, इसलिए read तेज़ होता है।';
    expect(toRoman(input)).toMatch(/^cache mein data paas (?:rehta|rahta) hai, isliye read tez hota hai\.$/);
  });

  it('handles common Hindi words in casual Hinglish', () => {
    expect(toRoman('नमस्ते')).toBe('namaste');
    expect(toRoman('मैं')).toBe('main');
    expect(toRoman('हूँ')).toBe('hoon');
    expect(toRoman('है')).toBe('hai');
    expect(toRoman('हैं')).toBe('hain');
    expect(toRoman('में')).toBe('mein');
    expect(toRoman('नहीं')).toBe('nahin');
    expect(toRoman('क्या')).toBe('kya');
    expect(toRoman('आप')).toBe('aap');
    expect(toRoman('तेज़')).toBe('tez');
    expect(toRoman('ज़रूर')).toBe('zaroor');
    expect(toRoman('पास')).toBe('paas');
    expect(toRoman('रहता')).toMatch(/^(?:rehta|rahta)$/);
    expect(toRoman('इसलिए')).toBe('isliye');
    expect(toRoman('होता')).toBe('hota');
    expect(toRoman('ठीक')).toBe('theek');
    expect(toRoman('अच्छा')).toMatch(/^(?:achha|accha)$/);
    expect(toRoman('बहुत')).toBe('bahut');
    expect(toRoman('कैसे')).toBe('kaise');
    expect(toRoman('काम')).toBe('kaam');
    expect(toRoman('करता')).toBe('karta');
    expect(toRoman('मुझे')).toBe('mujhe');
    expect(toRoman('बताओ')).toBe('batao');
    expect(toRoman('समझ')).toBe('samajh');
    expect(toRoman('ज्ञान')).toBe('gyaan');
    expect(toRoman('कम')).toBe('kam');
    expect(toRoman('समझना')).toBe('samajhna');
    expect(toRoman('यह')).toBe('yeh');
    expect(toRoman('वह')).toBe('woh');
    expect(toRoman('रहा')).toBe('raha');
    expect(toRoman('कहा')).toBe('kaha');
  });

  it('handles anusvara before labials vs other consonants, nukta and visarga', () => {
    expect(toRoman('संभव')).toBe('sambhav');
    expect(toRoman('रंग')).toBe('rang');
    expect(toRoman('फ़ोन')).toBe('fon');
    expect(toRoman('क़दम')).toBe('qadam');
    expect(toRoman('दुःख')).toBe('duhkh');
  });

  it('converts danda, double danda and Devanagari digits', () => {
    expect(toRoman('नमस्ते। ठीक है॥')).toBe('namaste. theek hai.');
    expect(toRoman('०१२३४५६७८९')).toBe('0123456789');
  });
});

describe('word-final long ee', () => {
  it('is written i at the end of a word, ee inside it', () => {
    expect(toRoman('आपकी हिंदी')).toBe('aapki hindi');
    expect(toRoman('ठीक है')).toBe('theek hai');
  });
});
