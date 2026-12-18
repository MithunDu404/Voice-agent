/*
 * A message that is nothing but a yes or a no. Anything else in it ("yes, but make it 60") is for the model to read.
 */
const YES = [
  'yes',
  'yeah',
  'yep',
  'yup',
  'sure',
  'ok',
  'okay',
  'correct',
  'confirm',
  'confirmed',
  'go ahead',
  'do it',
  'add it',
  'add them',
  'save it',
  'save them',
  'haan',
  'haa',
  'han',
  'ha',
  'ji',
  'theek hai',
  'thik hai',
  'kar do',
  'kardo',
  'kar de',
  'karo',
  'kar dijiye',
  'add kar do',
  'add kardo',
  'bilkul',
  'हाँ',
  'हां',
  'हा',
  'जी',
  'ठीक है',
  'कर दो',
  'कर दे',
  'करो',
  'कर दीजिए',
  'जोड़ दो',
  'बिल्कुल',
  'ओके',
];
const NO = [
  'no',
  'nope',
  'nah',
  'not now',
  'cancel',
  'cancel it',
  "don't",
  'dont',
  'do not',
  "don't do it",
  'dont do it',
  'never mind',
  'nevermind',
  'leave it',
  'stop',
  'nahi',
  'nahin',
  'nai',
  'mat karo',
  'rehne do',
  'रहने दो',
  'नहीं',
  'नही',
  'मत करो',
  'कैंसल',
];
const FILLER = ['please', 'now', 'all', 'both', 'all of them', 'both of them', 'abhi', 'अभी', 'प्लीज़', 'प्लीज'];

const made = (words: string[]) => [...words, ...FILLER].sort((a, b) => b.length - a.length).join('|');
const only = (words: string[]) => new RegExp(`^(?:(?:${made(words)})(?:\\s+|$))+$`);
const ONLY_YES = only(YES);
const ONLY_NO = only(NO);
const ONLY_FILLER = only([]);

/** true for a yes, false for a no, undefined for everything else. English, Hindi and Hinglish. */
export function plainAnswer(text: string): boolean | undefined {
  const said = text
    .toLowerCase()
    .normalize('NFC')
    .replace(/’/g, "'")
    .replace(/[^\p{L}\p{M}\p{N}']+/gu, ' ')
    .trim();
  if (!said || said.length > 60 || ONLY_FILLER.test(said)) return undefined;
  return ONLY_YES.test(said) ? true : ONLY_NO.test(said) ? false : undefined;
}
