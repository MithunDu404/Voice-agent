import { describe, expect, it } from 'vitest';
import { appendSpoken, forSpeech, SentenceSplitter, scriptLanguage, speakable } from './sentences.ts';

/** Feeds text in small chunks, like a streamed LLM answer. */
function stream(text: string, size = 4): string[] {
  const s = new SentenceSplitter();
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(...s.push(text.slice(i, i + size)));
  return [...out, ...s.flush()];
}

describe('SentenceSplitter', () => {
  it('does not split numbered list markers into separate pieces', () => {
    const pieces = stream('Two ways:\n1. Cache it\n2. Shard it');
    expect(pieces).toEqual(['Two ways:', 'Cache it', 'Shard it']);
    expect(pieces.every((p) => !/^\d+\.?$/.test(p))).toBe(true);
  });

  it('does not end a sentence on common abbreviations', () => {
    expect(stream('Dr. Rao said hi. Then left.')).toEqual(['Dr. Rao said hi.', 'Then left.']);
    expect(stream('Use Mr. Ms. Mrs. vs. etc. e.g. i.e. properly. Done.')).toEqual(['Use Mr. Ms. Mrs. vs. etc. e.g. i.e. properly.', 'Done.']);
  });

  it('waits for an unfinished markdown link across push calls', () => {
    const s = new SentenceSplitter();
    expect(s.push('Read [the caching guide](https://example.')).toEqual([]);
    expect(s.push('com/cache) now. Next.')).toEqual(['Read the caching guide now.']);
    expect(s.flush()).toEqual(['Next.']);
  });

  it('waits for an unfinished code fence unless it exceeds 1200 chars', () => {
    const s = new SentenceSplitter();
    const block = '```ts\n' + 'const x = 1;\n'.repeat(25);
    expect(block.length).toBeGreaterThan(220);
    expect(block.length).toBeLessThan(1200);
    expect(s.push(block)).toEqual([]);
    expect(s.push('```\nDone.')).toEqual([]);
    expect(s.flush()).toEqual(['Done.']);

    const huge = new SentenceSplitter();
    const longOpen = '```ts\n' + 'word '.repeat(250);
    expect(longOpen.length).toBeGreaterThan(1200);
    expect(huge.push(longOpen).length).toBeGreaterThan(0);
  });

  it('splits Hindi at both danda and double danda', () => {
    expect(stream('यह सही है। अगला॥ फिर')).toEqual(['यह सही है।', 'अगला॥', 'फिर']);
  });

  it('cuts the first piece early at a comma, then whole sentences', () => {
    const pieces = stream('A cache keeps a copy near the reader, so reads are fast. It can go stale.');
    expect(pieces).toEqual(['A cache keeps a copy near the reader,', 'so reads are fast.', 'It can go stale.']);
  });

  it('returns remaining text on flush', () => {
    const s = new SentenceSplitter();
    expect(s.push('Hello world')).toEqual([]);
    expect(s.flush()).toEqual(['Hello world']);
    expect(s.flush()).toEqual([]);
  });

  it('cuts the first piece at a comma once 16+ characters have arrived', () => {
    const pieces = stream('Yes, that is fine. Next sentence.');
    expect(pieces).toEqual(['Yes, that is fine.', 'Next sentence.']);

    const early = stream('Sixteen chars ok, split here. Next.');
    expect(early).toEqual(['Sixteen chars ok,', 'split here.', 'Next.']);
  });
});

describe('forSpeech', () => {
  it('shortens bare URLs to domain without www and leaves emails untouched', () => {
    expect(forSpeech('Visit https://www.example.com/a/b?c=1 for info.')).toBe('Visit example.com for info.');
    expect(forSpeech('Check www.docs.site.in/guide?x=1&y=2.')).toBe('Check docs.site.in.');
    expect(forSpeech('देखें https://www.bharat.gov.in/scheme और पढ़ें।')).toBe('देखें bharat.gov.in और पढ़ें।');
    expect(forSpeech('Mail me at user@example.com or help@www.example.com.')).toBe('Mail me at user@example.com or help@www.example.com.');
  });

  it('speaks Indian money in English and Hindi and drops trailing /-', () => {
    expect(forSpeech('Pay ₹500 or Rs. 200/- or Rs 100 or INR 50/-.')).toBe('Pay 500 rupees or 200 rupees or 100 rupees or 50 rupees.');
    expect(forSpeech('कुल ₹500 और Rs. 1,50,000/- देने हैं।')).toBe('कुल 500 रुपये और 1 लाख 50 हज़ार रुपये देने हैं।');
  });

  it('speaks Indian-grouped numbers in English and Hindi', () => {
    expect(forSpeech('Pop 1,50,000 and 2,50,00,000 and 1,20,350.')).toBe('Pop 1 lakh 50 thousand and 2 crore 50 lakh and 1 lakh 20 thousand 350.');
    expect(forSpeech('कीमत 1,50,000 और 2,50,00,000 और 1,20,350 है।')).toBe('कीमत 1 लाख 50 हज़ार और 2 करोड़ 50 लाख और 1 लाख 20 हज़ार 350 है।');
  });

  it('leaves plain digit runs alone: phone numbers, OTPs, PINs', () => {
    expect(forSpeech('OTP 482193, call 9876543210, PIN 110001.')).toBe('OTP 482193, call 9876543210, PIN 110001.');
  });

  it('keeps a size word with the amount before "rupees"', () => {
    expect(forSpeech('It costs ₹12.6 crore, ₹3 lakhs or ₹500.')).toBe('It costs 12.6 crore rupees, 3 lakhs rupees or 500 rupees.');
    expect(forSpeech('₹5 लाख मिले।')).toBe('5 लाख रुपये मिले।');
  });

  it('leaves Western grouping, decimals, times, years and numbers under 1,00,000 untouched', () => {
    expect(forSpeech('Count 150,000 and 1,000,000, ratio 3.5, time 10:30, year 2025, small 50000.')).toBe(
      'Count 150,000 and 1,000,000, ratio 3.5, time 10:30, year 2025, small 50000.',
    );
  });

  it('speaks percentages and ampersands in English and Hindi', () => {
    expect(forSpeech('Growth is 12.5% for R & D.')).toBe('Growth is 12.5 percent for R and D.');
    expect(forSpeech('ब्याज 8% और लाभ & हानि देखें।')).toBe('ब्याज 8 प्रतिशत और लाभ और हानि देखें।');
  });

  it('is called at the end of speakable()', () => {
    expect(speakable('**Pay** ₹1,50,000/- & save 10% at https://www.example.com/deal')).toBe(
      'Pay 1 lakh 50 thousand rupees and save 10 percent at example.com',
    );
  });

  it('speaks superscripts and square roots in English and Hindi', () => {
    expect(forSpeech('x² + y³ + z⁰ + a¹ + b⁴ + c⁹')).toBe('x squared + y cubed + z to the power 0 + a to the power 1 + b to the power 4 + c to the power 9');
    expect(forSpeech('यह x² और y³ और z⁵ है।')).toBe('यह x का वर्ग और y का घन और z की घात 5 है।');
    expect(forSpeech('Find √x and √(a + b).')).toBe('Find square root of x and square root of a + b.');
    expect(forSpeech('मान √x और √(9) निकालें।')).toBe('मान वर्गमूल x और वर्गमूल 9 निकालें।');
  });

  it('speaks math comparison, arithmetic and constant symbols in English and Hindi', () => {
    expect(forSpeech('a ≤ b, c ≥ d, e ≠ f, ±5, 2 × 3 ÷ 4 ≈ 1.5, π, ∞.')).toBe(
      'a less than or equal to b, c greater than or equal to d, e not equal to f, plus or minus 5, 2 times 3 divided by 4 about 1.5, pi, infinity.',
    );
    expect(forSpeech('यहाँ a ≤ b, c ≥ d, e ≠ f, ±5, 2 × 3 ÷ 4 ≈ 1.5, π, ∞ है।')).toBe(
      'यहाँ a से कम या बराबर b, c से ज़्यादा या बराबर d, e बराबर नहीं f, प्लस माइनस 5, 2 गुणा 3 भाग 4 लगभग 1.5, पाई, अनंत है।',
    );
    expect(forSpeech('x = 5, a < b, c > d')).toBe('x equals 5, a less than b, c greater than d');
    expect(forSpeech('यहाँ x = 5, a < b, c > d है।')).toBe('यहाँ x बराबर 5, a से कम b, c से ज़्यादा d है।');
  });

  it('handles mixed inequality with Unicode minus', () => {
    expect(forSpeech('If x² ≤ 9, then −3 ≤ x ≤ 3.')).toBe(
      'If x squared less than or equal to 9, then minus 3 less than or equal to x less than or equal to 3.',
    );
    expect(forSpeech('यदि x² ≤ 9, तो −3 ≤ x ≤ 3।')).toBe('यदि x का वर्ग से कम या बराबर 9, तो माइनस 3 से कम या बराबर x से कम या बराबर 3।');
  });

  it('speaks units and strips emoji in English and Hindi', () => {
    expect(forSpeech('Speed 60 km/h at 25°C took 200 ms 👍')).toBe('Speed 60 kilometres per hour at 25 degrees Celsius took 200 milliseconds');
    expect(forSpeech('90° turn, 5 kg bag, 10 km walk 😊🎉')).toBe('90 degrees turn, 5 kilograms bag, 10 kilometres walk');
    expect(forSpeech('गति 60 km/h और तापमान 25°C और कोण 90° तथा 200 ms, 5 kg, 10 km है 👍')).toBe(
      'गति 60 kilometres per hour और तापमान 25 डिग्री सेल्सियस और कोण 90 डिग्री तथा 200 milliseconds, 5 kilograms, 10 kilometres है',
    );
  });

  it('leaves code operators, HTML tags, decimals and times untouched', () => {
    expect(forSpeech('a->b, a=>b, x==y, <div>, 3.5, 10:30')).toBe('a->b, a=>b, x==y, <div>, 3.5, 10:30');
  });
});

describe('speaking a streamed answer', () => {
  it('cuts the first piece early at a comma, then whole sentences', () => {
    const pieces = stream('A cache keeps a copy near the reader, so reads are fast. It can go stale. Write-back is fastest but can lose writes.', 3);
    expect(pieces).toEqual(['A cache keeps a copy near the reader,', 'so reads are fast.', 'It can go stale.', 'Write-back is fastest but can lose writes.']);
  });

  it('does not split numbers or end before the next word arrives', () => {
    expect(stream('It takes 3.5 seconds on average. Done.', 2)).toEqual(['It takes 3.5 seconds on average.', 'Done.']);
  });

  it('splits Hindi at the danda', () => {
    expect(stream('cache में data पास रहता है। इसलिए read तेज़ होता है।', 3)).toEqual(['cache में data पास रहता है।', 'इसलिए read तेज़ होता है।']);
  });

  it('never says markdown, links or citations', () => {
    expect(speakable('**Write-back** is [fast](#/lesson/sd-1/caching) [2]. Use `fsync`.')).toBe('Write-back is fast . Use fsync.');
    expect(speakable('- first\n- second')).toBe('first second');
  });

  it('breaks a long sentence with no punctuation', () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const pieces = stream(long, 7);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.join(' ')).toBe(long);
  });

  it('tells Hindi from English by script', () => {
    expect(scriptLanguage('cache में data पास रहता है')).toBe('hi');
    expect(scriptLanguage('A cache keeps a copy')).toBe('en');
  });
});

describe('appendSpoken', () => {
  it('starts an empty answer with the spoken words', () => {
    expect(appendSpoken('', ' a cache keeps a copy ')).toBe('a cache keeps a copy');
  });
  it('adds a sentence after what was typed, with one space', () => {
    expect(appendSpoken('It is fast. ', 'But it can go stale.')).toBe('It is fast. But it can go stale.');
  });
  it('ignores silence', () => {
    expect(appendSpoken('typed', '  ')).toBe('typed');
  });
});
