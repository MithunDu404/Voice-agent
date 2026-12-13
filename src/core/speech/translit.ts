/*
 * Turns Devanagari script into casual, readable Hinglish (Roman letters) for on-screen captions.
 * Leaves English words, numbers, punctuation and emoji untouched. Speech is not affected.
 */

const DEVANAGARI_RE = /[\u0900-\u097F]/;

// Whole-word overrides for very common Hindi words whose casual Hinglish spelling differs from rules.
const EXCEPTIONS: Record<string, string> = {
  मैं: 'main',
  में: 'mein',
  हूँ: 'hoon',
  हूं: 'hoon',
  है: 'hai',
  हैं: 'hain',
  नहीं: 'nahin',
  यह: 'yeh',
  वह: 'woh',
  रहता: 'rehta',
  रहा: 'raha',
  कहा: 'kaha',
};

const VOWELS: Record<string, string> = {
  अ: 'a',
  आ: 'aa',
  इ: 'i',
  ई: 'ee',
  उ: 'u',
  ऊ: 'oo',
  ऋ: 'ri',
  ए: 'e',
  ऐ: 'ai',
  ओ: 'o',
  औ: 'au',
  ऑ: 'o',
};

const MATRAS: Record<string, string> = {
  '\u093E': 'aa', // ा
  '\u093F': 'i', // ि
  '\u0940': 'ee', // ी
  '\u0941': 'u', // ु
  '\u0942': 'oo', // ू
  '\u0943': 'ri', // ृ
  '\u0947': 'e', // े
  '\u0948': 'ai', // ै
  '\u094B': 'o', // ो
  '\u094C': 'au', // ौ
  '\u0949': 'o', // ॉ
};

const CONSONANTS: Record<string, string> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  ङ: 'n',
  च: 'ch',
  छ: 'chh',
  ज: 'j',
  झ: 'jh',
  ञ: 'n',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'ph',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
  ळ: 'l',
  // Precomposed nukta consonants
  क़: 'q',
  ख़: 'kh',
  ग़: 'gh',
  ज़: 'z',
  ड़: 'r',
  ढ़: 'rh',
  फ़: 'f',
  य़: 'y',
};

// Base consonant + combining nukta (\u093C) mapped to the same casual spellings.
const NUKTA_CONSONANTS: Record<string, string> = {
  क: 'q',
  ख: 'kh',
  ग: 'gh',
  ज: 'z',
  ड: 'r',
  ढ: 'rh',
  फ: 'f',
  य: 'y',
};

const LABIALS = new Set(['प', 'फ', 'ब', 'भ', 'म', 'फ़']);
const VIRAMA = '\u094D';
const NUKTA = '\u093C';

interface Unit {
  kind: 'vowel' | 'cons';
  sound: string;
  raw: string;
  hasVirama: boolean;
  matra: string | null;
  nasal: string; // '', '\u0902', '\u0901', or '\u0903'
  hasVowel: boolean;
}

/** True when text contains at least one Devanagari character. */
export function hasDevanagari(text: string): boolean {
  return DEVANAGARI_RE.test(text);
}

/** Parses one Devanagari word into vowel and consonant units. */
function parseWord(word: string): Unit[] {
  const units: Unit[] = [];
  let i = 0;

  while (i < word.length) {
    const ch = word[i];

    if (VOWELS[ch] !== undefined) {
      let nasal = '';
      if (word[i + 1] === '\u0902' || word[i + 1] === '\u0901' || word[i + 1] === '\u0903') {
        nasal = word[++i];
      }
      units.push({ kind: 'vowel', sound: VOWELS[ch], raw: ch, hasVirama: false, matra: null, nasal, hasVowel: true });
      i++;
      continue;
    }

    if (CONSONANTS[ch] !== undefined) {
      let sound = CONSONANTS[ch];
      let raw = ch;

      // Special conjuncts where letter-by-letter spelling sounds wrong in Hindi.
      if (word.startsWith('ज\u094Dञ', i)) {
        sound = 'gy';
        raw = 'ज्ञ';
        i += 2;
      } else if (word.startsWith('च\u094Dछ', i)) {
        sound = 'chh';
        raw = 'च्छ';
        i += 2;
      } else if (word[i + 1] === NUKTA) {
        sound = NUKTA_CONSONANTS[ch] ?? sound;
        i++;
      }

      let hasVirama = false;
      let matra: string | null = null;
      let nasal = '';

      if (word[i + 1] === VIRAMA) {
        hasVirama = true;
        i++;
      } else if (MATRAS[word[i + 1]] !== undefined) {
        matra = word[++i];
      }

      if (word[i + 1] === '\u0902' || word[i + 1] === '\u0901' || word[i + 1] === '\u0903') {
        nasal = word[++i];
      }

      units.push({ kind: 'cons', sound, raw, hasVirama, matra, nasal, hasVowel: !hasVirama });
      i++;
      continue;
    }

    // Ignore stray combining marks that do not attach to a known base.
    i++;
  }

  return units;
}

/** Transliterates a single Devanagari word (without punctuation or digits). */
function transliterateWord(word: string): string {
  const exact = EXCEPTIONS[word];
  if (exact) return exact;

  const units = parseWord(word);
  if (units.length === 0) return word;

  // Apply schwa deletion right-to-left: drop final inherent 'a', and drop medial 'a'
  // when preceded by a sound without virama and followed by a consonant that keeps its vowel.
  for (let i = units.length - 1; i >= 0; i--) {
    const u = units[i];
    if (u.kind !== 'cons' || u.hasVirama || u.matra !== null || u.nasal !== '') continue;
    if (i === 0 || units[i - 1].hasVirama) continue;

    if (i === units.length - 1) {
      u.hasVowel = false;
    } else {
      const next = units[i + 1];
      if (next.kind === 'cons' && !next.hasVirama && next.hasVowel) {
        u.hasVowel = false;
      }
    }
  }

  let out = '';
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    out += u.sound;

    if (u.kind === 'cons' && u.hasVowel) {
      if (u.matra !== null) {
        // Word-final or pre-vowel 'ा' reads naturally as 'a' in Hinglish (hota, karta, batao).
        const isFinalAa = u.matra === '\u093E' && (i === units.length - 1 || units[i + 1].kind === 'vowel');
        out += isFinalAa && u.nasal === '' ? 'a' : MATRAS[u.matra];
        // Insert a 'y' glide between i/ee matra and 'ए' (इसलिए -> isliye, लिए -> liye).
        if ((u.matra === '\u093F' || u.matra === '\u0940') && units[i + 1]?.raw === 'ए') {
          out += 'y';
        }
      } else {
        out += 'a';
      }
    }

    if (u.nasal === '\u0902') {
      const next = units[i + 1];
      out += next?.kind === 'cons' && LABIALS.has(next.raw) ? 'm' : 'n';
    } else if (u.nasal === '\u0901') {
      out += 'n';
    } else if (u.nasal === '\u0903') {
      out += 'h';
    }
  }

  return out;
}

/** Converts Devanagari text to casual Romanized Hinglish; non-Devanagari text is unchanged. */
export function toRoman(text: string): string {
  if (!hasDevanagari(text)) return text;

  return (
    text
      .replace(/[\u0964\u0965]/g, '.')
      .replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966))
      // A long ee at the end of a word is written i in chat Hinglish: "aapki", "hindi", not "aapkee".
      .replace(/[\u0900-\u0963\u0971-\u097F]+/g, (w) => transliterateWord(w).replace(/ee$/, 'i'))
  );
}
