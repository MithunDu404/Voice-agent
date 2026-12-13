import { useId } from 'react';
import { updateSettings } from '../../core/app/settings.ts';
import {
  DEEPGRAM_PRICES_CHECKED,
  DEEPGRAM_PRICING_URL,
  KEYTERM_GROWTH_PER_MINUTE,
  KEYTERM_PER_MINUTE,
  NOVA_LANGUAGES,
  STT_MODELS,
  sttModel,
  TURN_WAIT,
  type TurnWait,
} from '../../core/providers/deepgram.ts';
import { useRoutes, useServerAbilities, useVoiceSettings } from '../hooks.ts';
import { usd } from './format.ts';
import { Fact, KeyField, PageHead, PriceSource, Segmented, Toggle } from './parts.tsx';

/** Hearing: which Deepgram model listens, in which language, how long it waits, and key terms. */
export function DeepgramSettings({ onBack, showKeys }: { onBack: () => void; showKeys: boolean }) {
  const s = useVoiceSettings();
  const r = useRoutes();
  const server = useServerAbilities();
  const name = useId();
  const langId = useId();
  const chosen = sttModel(s.sttModel);
  const yes = (on: boolean) => (on ? 'Yes' : 'No');

  return (
    <div className="va-page">
      <PageHead job="Hearing" provider="Deepgram" route={r?.stt} onBack={onBack} />
      <p className="va-set-hint">
        Deepgram turns your speech into words as you talk. It bills each second of audio sent; quiet is not sent, so it costs nothing.
      </p>
      {showKeys && server && (
        <KeyField
          provider="Deepgram"
          placeholder="Deepgram API key"
          href="https://console.deepgram.com/"
          server={server.stt}
          value={s.deepgramKey}
          onChange={(v) => updateSettings({ deepgramKey: v })}
        />
      )}

      <fieldset className="va-set-group">
        <legend className="va-set-legend">Model</legend>
        <div className="va-cards">
          {STT_MODELS.map((m) => {
            const on = m.id === s.sttModel;
            return (
              <label key={m.id} className={`va-card-pick${on ? ' va-card-pick-on' : ''}`}>
                <span className="va-card-top">
                  <input type="radio" name={name} value={m.id} checked={on} onChange={() => updateSettings({ sttModel: m.id })} />
                  <span className="va-card-name">{m.name}</span>
                  <span className="va-card-price">
                    {usd(m.perMinute)}
                    <span className="va-unit">/min</span>
                  </span>
                </span>
                <span className="va-card-best">{m.bestFor}</span>
                <dl className="va-facts">
                  <Fact term="Hears">{m.languages}</Fact>
                  <Fact term="Hindi">{yes(m.hindi)}</Fact>
                  <Fact term="Mixed in a sentence">{yes(m.mixed)}</Fact>
                  <Fact term="Knows you finished">{m.turns}</Fact>
                  <Fact term="Per hour of speech">
                    {usd(m.perMinute * 60)}
                    {m.listPerMinute ? <span className="va-was"> (usually {usd(m.listPerMinute * 60)})</span> : null}
                  </Fact>
                </dl>
              </label>
            );
          })}
        </div>
      </fieldset>

      {chosen.id === 'nova-3' && (
        <div className="va-set-field">
          <label htmlFor={langId} className="va-chooser-label">
            Language
          </label>
          <select
            id={langId}
            aria-describedby={`${langId}-hint`}
            className="va-select"
            value={s.sttLanguage}
            onChange={(e) => updateSettings({ sttLanguage: e.target.value })}
          >
            {NOVA_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
          <span id={`${langId}-hint`} className="va-set-hint">
            Only this language is heard. For English and Hindi together, choose a multilingual model.
          </span>
        </div>
      )}

      <div className="va-set-group">
        <span className="va-set-legend">Wait before answering</span>
        <Segmented<TurnWait>
          label="Wait before answering"
          options={(Object.keys(TURN_WAIT) as TurnWait[]).map((id) => ({ id, label: TURN_WAIT[id].label }))}
          value={s.turnWait}
          onChange={(turnWait) => updateSettings({ turnWait })}
        />
        <p className="va-set-hint">
          {TURN_WAIT[s.turnWait].hint}{' '}
          {chosen.family === 'flux'
            ? `Flux ends a turn when it is ${Math.round(TURN_WAIT[s.turnWait].fluxThreshold * 100)}% sure you have finished, or after ${TURN_WAIT[s.turnWait].fluxTimeoutMs / 1000} s of silence.`
            : `Nova-3 ends a turn after ${TURN_WAIT[s.turnWait].novaMs} ms of silence.`}
        </p>
      </div>

      <Toggle
        checked={s.keyterms}
        onChange={(keyterms) => updateSettings({ keyterms })}
        hint={`Names and words this app expects, so they are heard right. Adds ${usd(KEYTERM_PER_MINUTE)} a minute (${usd(KEYTERM_GROWTH_PER_MINUTE)} on Growth) while on.`}
      >
        Key terms
      </Toggle>

      <PriceSource
        checked={DEEPGRAM_PRICES_CHECKED}
        href={DEEPGRAM_PRICING_URL}
        extra={`On Deepgram’s Growth plan (prepaid yearly) ${chosen.name} costs ${usd(chosen.growthPerMinute)} a minute. A change of model applies from the next conversation.`}
      />
    </div>
  );
}
