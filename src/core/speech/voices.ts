/*
 * The voices the agent can speak with: Sarvam's Bulbul text-to-speech, two models.
 *  - Bulbul v4 Flash: 200+ "persona" voices, each a person speaking one language in one style
 *    (ishita_enhi_companion is Ishita, English and Hindi mixed, as a friendly companion). Listed here: the 191
 *    for English, Hindi and the two mixed (Hinglish), the languages this agent answers in.
 *  - Bulbul v3: the older model, 37 voices that each speak every language.
 * A voice belongs to one model: v3 names are not accepted by v4 Flash, nor the other way round.
 *
 * Source: docs.sarvam.ai, the Voices page and Bulbul v4 Flash best practices, read on 10 December 2026.
 * Male and female come from Sarvam's own v3 lists and voice picks; for names they do not list, from the name
 * (one, Suman, is left unmarked). "Sarvam pick" marks the voices Sarvam features or ranks for agents.
 */

export type TtsModel = 'bulbul:v4-flash' | 'bulbul:v3';
export type VoiceGender = 'female' | 'male';
export type VoiceSpeaks = 'English' | 'Hindi' | 'English and Hindi';

export interface VoiceOption {
  /** The speaker exactly as Sarvam names it. */
  id: string;
  model: TtsModel;
  name: string;
  gender?: VoiceGender;
  /** What it is made to speak. Hinglish voices speak both, mixed in one sentence. */
  speaks: VoiceSpeaks;
  /** The style it was made for, in plain words ("customer care", "teaching"). */
  style: string;
  /** Made for talking with someone (conversation, support, teaching), not ads, news or stories. */
  conversational: boolean;
  /** Featured or ranked by Sarvam for voice agents. */
  pick?: boolean;
}

const V4_ENHI = `
  ishita_companion ishita_customer ishita_customer_expressive sanchita_companion shalini_companion shalini_customer shubh_companion shubh_ads
  shubh_banking simran_companion simran_customer simran_banking_expressive sunny_customer
`;
const V4_EN = `
  aditi_stories aparna_companion aparna_edtech ashwin_sports ashwin_sports_energetic chandrika_stories dev_recovery dev_conversational
  deven_conversation ishita_customer ishita_medical ishita_numbers ishita_social ishita_stories kalpit_edtech nachiket_ads neha_customer
  neha_latenight nupur_kids ojas_social ritu_edtech ritu_latenight ritu_medical ritu_reels rohan_recovery roopa_conversational rustom_suspense
  sanchita_companion sanchita_insurance sanchita_recovery sanchita_market sanchita_social shabana_edtech shalini_companion shalini_customer
  shubh_narration shubh_numbers shubh_ads shubh_recovery shubh_audiobook shubh_narration_gentle shubh_sports simran_narration
  simran_automobile simran_conversation simran_customer simran_edtech simran_edtech_bot simran_sales simran_recovery simran_ads
  simran_therapist sunny_social varun_ads varun_suspense zarina_conversation amelia_conversational sophia_conversational girish_documentary
  girish_devotional payal_edtech sarang_narration
`;
const V4_HI = `
  aayan_conversational amit_conversational ashutosh_conversational kabir_conversational kavya_conversational manan_conversational
  rahul_conversational sumit_conversational aditya_conversational aditya_sales anand_documentary anand_news aparna_customer aparna_kyc
  ashok_character ashok_news chhavi_kids ishita_ads ishita_edtech ishita_banking ishita_ads_informal ishita_devotional ishita_numbers
  ishita_social kunal_kids mahesh_documentary mani_devotional mani_conversational mohit_conversational nachiket_devotional priya_recovery
  ratan_latenight ratan_customer_expressive ratan_documentary ratan_devotional ratan_recovery ratan_social ratan_sports ratan_latenight_warm
  rehan_social ritu_customer_utility ritu_kids ritu_conversation ritu_customer ritu_edtech ritu_ads_formal ritu_banking ritu_ads_informal
  ritu_insurance ritu_edtech_bot ritu_medical ritu_sales ritu_reels ritu_social ritu_customer_warm ritu_social_lively roopa_companion
  roopa_narration roopa_recovery roopa_market roopa_conversational sanchita_assistant sanchita_edtech sanchita_banking sanchita_feedback
  sanchita_ads_formal sanchita_ads_informal sanchita_interview sanchita_romantic sanchita_market sanchita_social sanchita_kyc
  sarika_conversation shalini_companion shalini_social shreya_conversational shreya_news shruti_edtech shubh_customer shubh_ecomm
  shubh_stories_mixed shubh_devotional shubh_ads shubh_recovery shubh_stories_dramatic simran_assistant simran_narration simran_automobile
  simran_conversation simran_news_breaking simran_social_energetic simran_social_excited simran_latenight simran_news simran_recovery
  simran_sales suchitra_ecomm suhani_social sunny_ads sunny_reels tarun_conversational tarun_sales chaitra_customer shilpa_narration
  tanya_narration aarti_customer advait_character aryaman_ads chirag_social girish_devotional mukul_ads mukul_suspense suman_companion
  vaibhav_social vandana_ecomm vipul_social
`;

/** Bulbul v3 voices with Sarvam's own one-line description. */
const V3_MALE =
  'shubh:Confident and bold|aditya:Modern and crisp|rahul:Deep and authoritative|rohan:Confident and bold|amit:Steady and trustworthy|dev:Casual and relatable|ratan:Rich and mature|varun:Deep and dramatic, for suspense|manan:Clear and professional|sumit:Deep and authoritative|kabir:Rich and cinematic|aayan:Professional and clear|ashutosh:Traditional, for narration|advait:Contemporary, for stories|anand:Warm and reassuring|tarun:Professional and clear|sunny:Cheerful and upbeat|mani:Calm and composed|gokul:Trustworthy and dependable|vijay:Confident and authoritative|mohit:Versatile and adaptable|rehan:Youthful and energetic|soham:Balanced and natural';
const V3_FEMALE =
  'ritu:Expressive and lively|priya:Cheerful and engaging|neha:Energetic and warm|pooja:Cheerful and engaging|simran:Rich and mature|kavya:Polished and articulate|ishita:Polished and articulate|shreya:Energetic and warm|roopa:Gentle and soothing|tanya:Friendly and modern|shruti:Sweet and melodious|suhani:Pleasant and soothing|kavitha:Graceful and articulate|rupali:Elegant and refined';

const FEMALE = new Set([
  ...V3_FEMALE.split('|').map((v) => v.split(':')[0]),
  ...'aparna sanchita zarina aarti chhavi sarika shalini suchitra chaitra shilpa vandana aditi chandrika nupur shabana amelia sophia payal'.split(' '),
]);
const MALE = new Set([
  ...V3_MALE.split('|').map((v) => v.split(':')[0]),
  ...'ashok kunal mahesh nachiket aryaman chirag girish mukul vaibhav vipul ashwin deven kalpit ojas rustom sarang'.split(' '),
]);
const genderOf = (name: string): VoiceGender | undefined => (FEMALE.has(name) ? 'female' : MALE.has(name) ? 'male' : undefined);

const PICKS = new Set(
  (
    'shubh_enhi_companion shubh_enhi_banking shubh_hi_ecomm aparna_hi_customer shalini_enhi_companion ishita_enhi_companion sanchita_en_companion ' +
    'roopa_hi_companion ashok_hi_news anand_hi_documentary aparna_en_edtech simran_en_sales sunny_en_social rohan_en_recovery aparna_hi_kyc ' +
    'sanchita_en_recovery zarina_en_conversation shubh_en_recovery aparna_en_companion shubh_hi_customer sanchita_en_insurance simran_hi_recovery ' +
    'aarti_hi_customer ratan_hi_customer_expressive'
  ).split(' '),
);

const STYLE_WORDS: Record<string, string> = {
  conversation: 'conversational',
  customer: 'customer care',
  edtech: 'teaching',
  bot: 'assistant',
  ecomm: 'shopping',
  kyc: 'ID checks',
  recovery: 'payment reminders',
  latenight: 'late-night radio',
  reels: 'short videos',
  social: 'social media',
  numbers: 'reading numbers',
  market: 'markets',
  utility: 'plain',
  ads: 'ads',
};
const TALK_STYLES = new Set([
  'conversational',
  'conversation',
  'companion',
  'customer',
  'assistant',
  'edtech',
  'banking',
  'insurance',
  'kyc',
  'feedback',
  'interview',
  'therapist',
]);

const SPEAKS: Record<string, VoiceSpeaks> = { en: 'English', hi: 'Hindi', enhi: 'English and Hindi' };
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function v4(list: string, lang: 'en' | 'hi' | 'enhi'): VoiceOption[] {
  return list
    .trim()
    .split(/\s+/)
    .map((short) => {
      const [name, ...style] = short.split('_');
      const id = `${name}_${lang}_${style.join('_')}`;
      return {
        id,
        model: 'bulbul:v4-flash',
        name: cap(name),
        gender: genderOf(name),
        speaks: SPEAKS[lang],
        style: style.map((w) => STYLE_WORDS[w] ?? w).join(', '),
        conversational: TALK_STYLES.has(style[0]),
        ...(PICKS.has(id) ? { pick: true } : {}),
      };
    });
}

function v3(list: string, gender: VoiceGender): VoiceOption[] {
  return list.split('|').map((entry) => {
    const [id, style] = entry.split(':');
    return { id, model: 'bulbul:v3', name: cap(id), gender, speaks: 'English and Hindi', style, conversational: id !== 'varun' };
  });
}

export const VOICES: VoiceOption[] = [...v4(V4_ENHI, 'enhi'), ...v4(V4_EN, 'en'), ...v4(V4_HI, 'hi'), ...v3(V3_FEMALE, 'female'), ...v3(V3_MALE, 'male')];

const BY_ID = new Map(VOICES.map((v) => [v.id, v]));

export function findVoice(id: string): VoiceOption | undefined {
  return BY_ID.get(id);
}

/** The voice each model starts with: a friendly Hinglish companion on v4 Flash, and her v3 namesake. */
export const DEFAULT_VOICE_FOR: Record<TtsModel, string> = { 'bulbul:v4-flash': 'ishita_enhi_companion', 'bulbul:v3': 'ishita' };
export const DEFAULT_TTS_MODEL: TtsModel = 'bulbul:v4-flash';
export const DEFAULT_VOICE = DEFAULT_VOICE_FOR[DEFAULT_TTS_MODEL];

export function isTtsModel(m: unknown): m is TtsModel {
  return m === 'bulbul:v4-flash' || m === 'bulbul:v3';
}

/**
 * A saved voice turned into one the model accepts. Older settings wrote Sarvam voices as "sarvam:<speaker>";
 * anything else unknown (a retired ElevenLabs voice) becomes the model's first voice.
 */
export function currentVoice(id: string | undefined, model: TtsModel = DEFAULT_TTS_MODEL): string {
  const bare = id?.startsWith('sarvam:') ? id.slice('sarvam:'.length) : id;
  const v = bare ? BY_ID.get(bare) : undefined;
  return v && v.model === model ? v.id : DEFAULT_VOICE_FOR[model];
}

/** Speaking speed ("pace") Sarvam accepts. 1 is normal. */
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2;
/** Pitch, -0.5 to 0.5; 0 is the voice's own. */
export const PITCH_MIN = -0.5;
export const PITCH_MAX = 0.5;
/** Loudness, 0.1 to 2.5; 1 is the voice's own. Kept to 0.5 to 2: outside that it is barely heard or clips. */
export const LOUDNESS_MIN = 0.5;
export const LOUDNESS_MAX = 2;
/** Expressiveness ("temperature"), 0.01 to 1. Sarvam's default is 0.6. */
export const EXPRESSIVE_MIN = 0.01;
export const EXPRESSIVE_MAX = 1;

const clamp = (v: number, lo: number, hi: number, normal: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : normal));

/** A speed made safe. Anything not a positive number is normal speed. */
export function clampSpeed(speed: number): number {
  return clamp(speed > 0 ? speed : 1, SPEED_MIN, SPEED_MAX, 1);
}
export const clampPitch = (v: number) => clamp(v, PITCH_MIN, PITCH_MAX, 0);
export const clampLoudness = (v: number) => clamp(v, LOUDNESS_MIN, LOUDNESS_MAX, 1);
export const clampExpressive = (v: number) => clamp(v, EXPRESSIVE_MIN, EXPRESSIVE_MAX, 0.6);

/** Raw 16-bit audio at 24 kHz, the highest Sarvam streams: the page plays it as it arrives, with no decoding. */
export const TTS_SAMPLE_RATE = 24000;
export const TTS_MAX_CHARS = 600;
