/*
 * Turns a streamed answer into pieces the voice can say while the rest is still being written.
 * The first piece is cut early (at a comma, once there are a few words) so speech starts sooner; later
 * pieces are whole sentences, which sound more natural. Markdown and citation marks are removed, since
 * "asterisk asterisk" is not something anyone wants to hear.
 */

const FIRST_MIN = 16;
const MAX_PIECE = 220;
const UNCLOSED_LIMIT = 1200;
const ABBREV_RE = /\b(?:dr|mr|mrs|ms|vs|etc|e\.g|i\.e)$/i;

/** True when text ends inside an open code fence or markdown link. */
function inUnclosed(text: string): boolean {
  if ((text.match(/```/g)?.length ?? 0) % 2 === 1) return true;
  const linkOpen = text.lastIndexOf('](');
  return linkOpen >= 0 && text.indexOf(')', linkOpen + 2) < 0;
}

/** Text as it should be spoken: no markdown, links, citations or list markers. */
export function speakable(text: string): string {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\d{1,2}\]/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|\*|_)(?=\S)([^*_]+?)\1/g, '$2')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/\s*->\s*/g, ' to ')
    .replace(/[*#|]/g, ' ')
    // A ">" with a space on each side is "greater than" (read in forSpeech); any other ">" is markup.
    .replace(/(?<! )>|>(?! )/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return forSpeech(cleaned);
}

const URL_RE = /(?<![@\w])(?:https?:\/\/|www\.)[^\s<>"'\])]+/gi;
// "₹12.6 crore" keeps its size word before "rupees": "12.6 crore rupees".
const MONEY_RE = /(?:₹|\b(?:Rs\.?|INR))\s*(\d[\d,]*(?:\.\d+)?)(?:\/-)?(\s*(?:crores?|lakhs?|thousand|करोड़|लाख|हज़ार)(?![\p{L}\p{M}]))?/gu;
const PERCENT_RE = /(\d)\s*%/g;
// Only numbers written with Indian commas (1,50,000). A plain run of digits is usually a phone number, OTP,
// PIN or roll number, which must be read digit by digit, not as lakhs.
const INDIAN_NUM_RE = /(?<![.\d,:])(\d{1,2}(?:,\d{2})+,\d{3})(?![\d:]|[.,]\d)/g;

const SUP_DIGITS: Record<string, string> = {
  '⁰': '0',
  '¹': '1',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
};
// Superscript 2 and 3 become "squared"/"cubed"; other superscript digits become "to the power N".
const SUP_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹]/g;
// Square root of a parenthesized group or a single number/variable.
const SQRT_RE = /√\s*(?:\(([^)]+)\)|(\d+(?:\.\d+)?|[\p{L}\p{N}]+))/gu;
// Unicode minus (U+2212) before a digit becomes "minus" so "−3" is read properly.
const MINUS_RE = /−(?=\d)/g;
const MATH_WORDS: Record<string, [en: string, hi: string]> = {
  '≤': ['less than or equal to', 'से कम या बराबर'],
  '≥': ['greater than or equal to', 'से ज़्यादा या बराबर'],
  '≠': ['not equal to', 'बराबर नहीं'],
  '±': ['plus or minus', 'प्लस माइनस'],
  '×': ['times', 'गुणा'],
  '÷': ['divided by', 'भाग'],
  '≈': ['about', 'लगभग'],
  π: ['pi', 'पाई'],
  '∞': ['infinity', 'अनंत'],
};
// Math symbols; spaces are added only when adjacent to letters or digits.
const MATH_SYM_RE = /[≤≥≠±×÷≈π∞]/g;
// Comparison/equality operators only when surrounded by spaces (leaves ==, ->, =>, <div> intact).
const EQ_SPACED_RE = / = /g;
const LT_SPACED_RE = / < /g;
const GT_SPACED_RE = / > /g;
// Degrees Celsius before bare degree sign so "25°C" is not matched as "25°".
const CELSIUS_RE = /\s*°C\b/g;
const DEGREE_RE = /(\d)\s*°/g;
// Speed "km/h" before "km" so "km/h" is not split at the slash.
const KMH_RE = /\s*km\/h\b/g;
const MS_RE = /(\d)\s*ms\b/g;
const KG_RE = /(\d)\s*kg\b/g;
const KM_RE = /(\d)\s*km\b/g;
// Strip emoji (including optional variation selector U+FE0F).
const EMOJI_RE = /\p{Extended_Pictographic}\uFE0F?/gu;

function formatIndianNumber(raw: string, hi: boolean): string {
  const n = Number(raw.replace(/,/g, ''));
  if (!Number.isSafeInteger(n) || n < 100_000) return raw;
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1_000);
  const rest = n % 1_000;
  const parts: string[] = [];
  if (crore > 0) parts.push(`${crore} ${hi ? 'करोड़' : 'crore'}`);
  if (lakh > 0) parts.push(`${lakh} ${hi ? 'लाख' : 'lakh'}`);
  if (thousand > 0) parts.push(`${thousand} ${hi ? 'हज़ार' : 'thousand'}`);
  if (rest > 0) parts.push(`${rest}`);
  return parts.join(' ');
}

/** Normalizes URLs, Indian currency, Indian-grouped numbers, percentages and ampersands for TTS. */
export function forSpeech(text: string): string {
  if (!text) return '';
  try {
    const hi = scriptLanguage(text) === 'hi';
    return text
      .replace(URL_RE, (raw) => {
        const match = raw.match(/^(.*?)([.,!?;:)\]'"]*)$/);
        const core = match ? match[1] : raw;
        const trail = match ? match[2] : '';
        const host = core
          .replace(/^https?:\/\//i, '')
          .replace(/^www\./i, '')
          .split(/[/?#]/)[0];
        return host ? `${host}${trail}` : raw;
      })
      .replace(MONEY_RE, (_, amt: string, size?: string) => `${amt}${size ?? ''} ${hi ? 'रुपये' : 'rupees'}`)
      .replace(PERCENT_RE, `$1 ${hi ? 'प्रतिशत' : 'percent'}`)
      .replace(INDIAN_NUM_RE, (raw) => formatIndianNumber(raw, hi))
      .replace(/ & /g, hi ? ' और ' : ' and ')
      .replace(SUP_RE, (d) => {
        if (d === '²') return hi ? ' का वर्ग' : ' squared';
        if (d === '³') return hi ? ' का घन' : ' cubed';
        return hi ? ` की घात ${SUP_DIGITS[d]}` : ` to the power ${SUP_DIGITS[d]}`;
      })
      .replace(SQRT_RE, (_, group?: string, term?: string) => `${hi ? 'वर्गमूल' : 'square root of'} ${group ?? term}`)
      .replace(MINUS_RE, hi ? 'माइनस ' : 'minus ')
      .replace(MATH_SYM_RE, (sym, offset: number, str: string) => {
        const prev = offset > 0 ? str[offset - 1] : '';
        const next = offset + 1 < str.length ? str[offset + 1] : '';
        const lead = /[\p{L}\p{N}]/u.test(prev) ? ' ' : '';
        const trail = /[\p{L}\p{N}]/u.test(next) ? ' ' : '';
        return `${lead}${MATH_WORDS[sym][hi ? 1 : 0]}${trail}`;
      })
      .replace(EQ_SPACED_RE, hi ? ' बराबर ' : ' equals ')
      .replace(LT_SPACED_RE, hi ? ' से कम ' : ' less than ')
      .replace(GT_SPACED_RE, hi ? ' से ज़्यादा ' : ' greater than ')
      .replace(CELSIUS_RE, hi ? ' डिग्री सेल्सियस' : ' degrees Celsius')
      .replace(DEGREE_RE, `$1 ${hi ? 'डिग्री' : 'degrees'}`)
      .replace(KMH_RE, ' kilometres per hour')
      .replace(MS_RE, '$1 milliseconds')
      .replace(KG_RE, '$1 kilograms')
      .replace(KM_RE, '$1 kilometres')
      .replace(EMOJI_RE, '')
      .replace(/ {2,}/g, ' ')
      .trim();
  } catch {
    return text;
  }
}

/** "hi" when the text is mostly written in Devanagari, else "en". Tells the voice which accent to use. */
export function scriptLanguage(text: string): 'hi' | 'en' {
  const dev = (text.match(/[ऀ-ॿ]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return dev > 0 && dev >= latin * 0.5 ? 'hi' : 'en';
}

function boundary(buf: string, first: boolean): number {
  // A sentence end followed by a space or line break. "3.5" and "e.g" in the middle of a word do not count.
  const end = /[.!?।॥]["'”’)\]]*(?=\s)|\n/g;
  const allowUnclosed = buf.length > UNCLOSED_LIMIT;
  let m: RegExpExecArray | null;
  while ((m = end.exec(buf))) {
    if (buf[m.index] === '.') {
      const lineStart = buf.lastIndexOf('\n', m.index - 1) + 1;
      if (/^\s*\d+$/.test(buf.slice(lineStart, m.index))) continue;
      if (ABBREV_RE.test(buf.slice(0, m.index))) continue;
    }
    const at = m.index + m[0].length;
    if (!allowUnclosed && inUnclosed(buf.slice(0, at))) continue;
    if (buf.slice(0, at).trim().length >= 2) return at;
  }
  if (first) {
    const soft = /[,;:—–](?=\s)/g;
    while ((m = soft.exec(buf))) {
      const at = m.index + 1;
      if (m.index >= FIRST_MIN && (allowUnclosed || !inUnclosed(buf.slice(0, at)))) return at;
    }
  }
  if (buf.length > MAX_PIECE && (allowUnclosed || !inUnclosed(buf))) {
    const space = buf.lastIndexOf(' ', MAX_PIECE - 20);
    return space > 40 ? space : MAX_PIECE;
  }
  return -1;
}

export class SentenceSplitter {
  private buf = '';
  private first = true;

  /** Adds newly written text. Returns any pieces that are ready to say. */
  push(delta: string): string[] {
    this.buf += delta;
    const out: string[] = [];
    for (;;) {
      const at = boundary(this.buf, this.first);
      if (at < 0) break;
      const piece = speakable(this.buf.slice(0, at));
      this.buf = this.buf.slice(at);
      if (piece && /[\p{L}\p{N}]/u.test(piece)) {
        out.push(piece);
        this.first = false;
      }
    }
    return out;
  }

  /** The answer is complete: whatever is left. */
  flush(): string[] {
    const piece = speakable(this.buf);
    this.buf = '';
    return piece && /[\p{L}\p{N}]/u.test(piece) ? [piece] : [];
  }
}

/** Appends spoken words to a text answer. */
export function appendSpoken(old: string, text: string): string {
  const t = text.trim();
  if (!t) return old;
  return old.trim() ? `${old.trimEnd()} ${t}` : t;
}
