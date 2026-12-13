import { useId } from 'react';
import { updateSettings } from '../../core/app/settings.ts';
import { INR_PER_USD, SARVAM_PRICES_CHECKED, SARVAM_PRICING_URL, TTS_MODELS, usdPer1kChars } from '../../core/providers/sarvam.ts';
import {
  DEFAULT_VOICE_FOR,
  EXPRESSIVE_MAX,
  EXPRESSIVE_MIN,
  LOUDNESS_MAX,
  LOUDNESS_MIN,
  PITCH_MAX,
  PITCH_MIN,
  SPEED_MAX,
  SPEED_MIN,
  type TtsModel,
} from '../../core/speech/voices.ts';
import { useRoutes, useServerAbilities, useVoiceSettings } from '../hooks.ts';
import { VoiceChooser } from '../VoiceChooser.tsx';
import { inr, usd } from './format.ts';
import { Fact, KeyField, PageHead, PriceSource, Slider, Toggle } from './parts.tsx';

/** A minute of the agent talking is about 900 characters (150 words). */
const CHARS_PER_MINUTE = 900;

const signed = (v: number) => (v === 0 ? '0 (the voice’s own)' : `${v > 0 ? '+' : ''}${v.toFixed(2)}`);
const times = (normal: string) => (v: number) => `${v.toFixed(2).replace(/0$/, '')}×${Math.abs(v - 1) < 0.001 ? ` (${normal})` : ''}`;

/** Speaking: which Sarvam model and voice, and how it sounds. */
export function SarvamSettings({ onBack, showKeys }: { onBack: () => void; showKeys: boolean }) {
  const s = useVoiceSettings();
  const r = useRoutes();
  const server = useServerAbilities();
  const name = useId();

  const pickModel = (m: TtsModel) => {
    if (m === s.ttsModel) return;
    // Voices belong to one model: switching starts from that model's first voice.
    updateSettings({ ttsModel: m, voice: DEFAULT_VOICE_FOR[m], voiceHindi: '' });
  };

  return (
    <div className="va-page">
      <PageHead job="Voice" provider="Sarvam" route={r?.tts} onBack={onBack} />
      <p className="va-set-hint">Sarvam reads the answers aloud. It bills each character it speaks; saved samples and repeated short lines are free.</p>
      {showKeys && server && (
        <KeyField
          provider="Sarvam"
          placeholder="Sarvam API subscription key"
          href="https://dashboard.sarvam.ai/"
          server={server.tts}
          value={s.sarvamKey}
          onChange={(v) => updateSettings({ sarvamKey: v })}
          optional="Without one, answers are shown as text."
        />
      )}

      <fieldset className="va-set-group">
        <legend className="va-set-legend">Model</legend>
        <div className="va-cards">
          {TTS_MODELS.map((m) => {
            const on = m.id === s.ttsModel;
            return (
              <label key={m.id} className={`va-card-pick${on ? ' va-card-pick-on' : ''}`}>
                <span className="va-card-top">
                  <input type="radio" name={name} value={m.id} checked={on} onChange={() => pickModel(m.id)} />
                  <span className="va-card-name">{m.name}</span>
                  <span className="va-card-price">
                    {inr(m.inrPer1k)}
                    <span className="va-unit">/1K chars</span>
                  </span>
                </span>
                <span className="va-card-best">{m.bestFor}</span>
                <dl className="va-facts">
                  <Fact term="In USD">{usd(usdPer1kChars(m.id))} per 1,000 characters</Fact>
                  <Fact term="A minute of speech">
                    about {usd(usdPer1kChars(m.id) * (CHARS_PER_MINUTE / 1000))} ({inr((m.inrPer1k * CHARS_PER_MINUTE) / 1000)})
                  </Fact>
                  <Fact term="Voices">{m.voices}</Fact>
                  <Fact term="Good to know">{m.notes}</Fact>
                </dl>
              </label>
            );
          })}
        </div>
      </fieldset>

      <VoiceChooser />

      <fieldset className="va-set-group">
        <legend className="va-set-legend">How it sounds</legend>
        <p className="va-set-hint">Changes apply from the next sentence. Press play on a voice above to hear them.</p>
        <Slider
          label="Speed"
          value={s.voiceSpeed}
          min={SPEED_MIN}
          max={SPEED_MAX}
          step={0.05}
          normal={1}
          show={times('normal')}
          low="Slower"
          high="Faster"
          onChange={(voiceSpeed) => updateSettings({ voiceSpeed })}
        />
        <Slider
          label="Pitch"
          value={s.voicePitch}
          min={PITCH_MIN}
          max={PITCH_MAX}
          step={0.05}
          normal={0}
          show={signed}
          low="Lower"
          high="Higher"
          onChange={(voicePitch) => updateSettings({ voicePitch })}
        />
        <Slider
          label="Loudness"
          value={s.voiceLoudness}
          min={LOUDNESS_MIN}
          max={LOUDNESS_MAX}
          step={0.05}
          normal={1}
          show={times('the voice’s own')}
          low="Quieter"
          high="Louder"
          onChange={(voiceLoudness) => updateSettings({ voiceLoudness })}
        />
        <Slider
          label="Expressiveness"
          value={s.voiceExpressive}
          min={EXPRESSIVE_MIN}
          max={EXPRESSIVE_MAX}
          step={0.01}
          normal={0.6}
          show={(v) => `${v.toFixed(2)}${Math.abs(v - 0.6) < 0.005 ? ' (Sarvam’s default)' : ''}`}
          low="Steady"
          high="Lively"
          onChange={(voiceExpressive) => updateSettings({ voiceExpressive })}
        />
        <Toggle
          checked={s.ttsPreprocess}
          onChange={(ttsPreprocess) => updateSettings({ ttsPreprocess })}
          hint="Sarvam rewrites numbers and English words the way people say them before speaking."
        >
          Read numbers and English words naturally
        </Toggle>
      </fieldset>

      <PriceSource checked={SARVAM_PRICES_CHECKED} href={SARVAM_PRICING_URL} extra={`Rupees before GST; dollars at ₹${INR_PER_USD} to the dollar.`} />
    </div>
  );
}
