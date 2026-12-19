import { type ReactNode, useEffect, useRef, useState } from 'react';
import { sttCostUsd, ttsCostUsd } from '../core/app/cost.ts';
import { resetUsage, updateSettings } from '../core/app/settings.ts';
import { chosenChatModel, type Route, usableChatModel } from '../core/app/status.ts';
import { KEYTERM_PER_MINUTE, NOVA_LANGUAGES, sttModel, TURN_WAIT } from '../core/providers/deepgram.ts';
import { answerUsd, chatModelsNow, isFree, loadChatModels } from '../core/providers/openrouter.ts';
import { speakingUsd, ttsModelInfo } from '../core/providers/sarvam.ts';
import { findVoice } from '../core/speech/voices.ts';
import { useRoutes, useServerAbilities, useVoiceSettings, useVoiceUsage } from './hooks.ts';
import { ChevronRight } from './icons.tsx';
import { DeepgramSettings } from './settings/DeepgramSettings.tsx';
import { inr, perMillion, usd } from './settings/format.ts';
import { OpenRouterSettings } from './settings/OpenRouterSettings.tsx';
import { RoutePill, Toggle } from './settings/parts.tsx';
import { SarvamSettings } from './settings/SarvamSettings.tsx';

/*
 * Everything a user can set. The first page shows the three services side by side (what each does, the model
 * chosen, what it costs, whether it has a key), an estimate of what a conversation costs with these choices,
 * how talking works, and what has been spent. Each service opens its own page, to compare its models and choose.
 *
 * Keys: when the server holds a key it is used and no field is shown. Otherwise the user can paste their own
 * (bring your own key), which stays in this browser and only ever goes to that service.
 */

type Page = 'home' | 'openrouter' | 'deepgram' | 'sarvam';

/** A 10-minute conversation, for comparing choices: what is heard, written and said in it. */
export const TALK_ESTIMATE = {
  minutes: 10,
  answers: 20,
  /** Audio sent to Deepgram: the user's speech plus the short margins around it (gate.ts). */
  heardMinutes: 5,
  /** About five minutes of the agent talking. */
  spokenChars: 4500,
};

/** The microphones the browser offers. Names show only after the microphone was allowed once. */
function MicPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md?.enumerateDevices) return;
    const read = () =>
      void md
        .enumerateDevices()
        .then((all) => setMics(all.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default')))
        .catch((e) => console.warn('[voice-agent] could not list the microphones:', e));
    read();
    md.addEventListener?.('devicechange', read);
    return () => md.removeEventListener?.('devicechange', read);
  }, []);
  const named = mics.some((m) => m.label);
  return (
    <label className="va-set-field">
      <span className="va-set-label">Microphone</span>
      <select className="va-input" value={mics.some((m) => m.deviceId === value) ? value : ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">The browser’s default</option>
        {mics.map((m, i) => (
          <option key={m.deviceId} value={m.deviceId}>
            {m.label || `Microphone ${i + 1}`}
          </option>
        ))}
      </select>
      {!named && mics.length > 0 && <span className="va-set-hint">Their names show after you allow the microphone once.</span>}
    </label>
  );
}

function ServiceCard({
  job,
  provider,
  route,
  choice,
  price,
  onOpen,
}: {
  job: string;
  provider: string;
  route: Route | undefined;
  choice: ReactNode;
  price: ReactNode;
  onOpen: () => void;
}) {
  return (
    <li>
      <button type="button" className="va-service" onClick={onOpen} aria-label={`${job}, ${provider}: change the model and options`}>
        <span className="va-service-top">
          <span className="va-service-role">
            {job} <span className="va-page-provider">· {provider}</span>
          </span>
          <RoutePill route={route} />
        </span>
        <span className="va-service-choice">{choice}</span>
        <span className="va-service-price">{price}</span>
        <ChevronRight size={18} className="va-service-go" />
      </button>
    </li>
  );
}

export function VoiceSettingsPanel({ showKeys = true, showCost = true }: { showKeys?: boolean; showCost?: boolean }) {
  const s = useVoiceSettings();
  const u = useVoiceUsage();
  const server = useServerAbilities();
  const r = useRoutes();
  const [page, setPage] = useState<Page>('home');
  const [models, setModels] = useState(chatModelsNow());
  const back = useRef<Page>('home');
  useEffect(() => {
    if (models) return;
    let live = true;
    // The summary still shows the model's name without the list; prices fill in when it arrives.
    loadChatModels()
      .then((l) => live && setModels(l))
      .catch((e) => console.warn('[voice-agent] could not load the chat models:', e));
    return () => {
      live = false;
    };
  }, [models]);

  const open = (p: Page) => {
    back.current = p;
    setPage(p);
  };
  const home = () => setPage('home');
  // Coming back from a page puts focus on the card that opened it.
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (page !== 'home' || back.current === 'home') return;
    const i = ['openrouter', 'deepgram', 'sarvam'].indexOf(back.current);
    cardRef.current?.querySelectorAll<HTMLButtonElement>('.va-service')[i]?.focus();
  }, [page]);

  if (page !== 'home') {
    const Screen = { openrouter: OpenRouterSettings, deepgram: DeepgramSettings, sarvam: SarvamSettings }[page];
    return (
      <div className="va-root va-settings">
        <Screen onBack={home} showKeys={showKeys} />
      </div>
    );
  }

  const chatId = usableChatModel(server, s);
  const chat = models?.models.find((m) => m.id === chatId);
  const stt = sttModel(s.sttModel);
  const sttPerMin = stt.perMinute + (s.keyterms ? KEYTERM_PER_MINUTE : 0);
  const tts = ttsModelInfo(s.ttsModel);
  const voice = findVoice(s.voice);
  const est = {
    answers: chat ? answerUsd(chat) * TALK_ESTIMATE.answers : null,
    hearing: sttPerMin * TALK_ESTIMATE.heardMinutes,
    speaking: r?.tts === 'none' ? 0 : speakingUsd(TALK_ESTIMATE.spokenChars, s.ttsModel),
  };
  const spentStt = sttCostUsd(u);
  const spentTts = ttsCostUsd(u);

  return (
    <div className="va-root va-settings">
      <Toggle checked={s.enabled} onChange={(enabled) => updateSettings({ enabled })}>
        Voice agent on
      </Toggle>

      <section className="va-set-group" aria-labelledby="va-services">
        <h3 id="va-services" className="va-set-legend">
          Services and models
        </h3>
        <div ref={cardRef}>
          <ul className="va-services">
            <ServiceCard
              job="Answers"
              provider="OpenRouter"
              route={r?.chat}
              onOpen={() => open('openrouter')}
              choice={
                <>
                  {chat?.name ?? chatId}
                  {chatId !== chosenChatModel(s) && <span className="va-set-hint"> (instead of {chosenChatModel(s)})</span>}
                </>
              }
              price={
                chat
                  ? isFree(chat)
                    ? 'Free'
                    : `${perMillion(chat.inPerM)} read / ${perMillion(chat.outPerM)} written per 1M tokens`
                  : 'Loading the price from OpenRouter…'
              }
            />
            <ServiceCard
              job="Hearing"
              provider="Deepgram"
              route={r?.stt}
              onOpen={() => open('deepgram')}
              choice={`${stt.name}${stt.id === 'nova-3' ? `: ${NOVA_LANGUAGES.find((l) => l.code === s.sttLanguage)?.name ?? s.sttLanguage}` : ''} · ${TURN_WAIT[s.turnWait].label} wait`}
              price={`${usd(sttPerMin)} a minute of speech${s.keyterms ? ', key terms included' : ''}`}
            />
            <ServiceCard
              job="Voice"
              provider="Sarvam"
              route={r?.tts}
              onOpen={() => open('sarvam')}
              choice={`${voice ? `${voice.name}, ${voice.style}` : s.voice} · ${tts.name}`}
              price={`${inr(tts.inrPer1k)} (${usd(speakingUsd(1000, s.ttsModel))}) per 1,000 characters`}
            />
          </ul>
        </div>
        <div className="va-estimate">
          <p className="va-estimate-total">
            A {TALK_ESTIMATE.minutes}-minute conversation costs about{' '}
            <strong>{est.answers === null ? '…' : usd(est.answers + est.hearing + est.speaking)}</strong> with these choices.
          </p>
          <ul className="va-estimate-parts">
            <li>
              Answers {est.answers === null ? '…' : usd(est.answers)} <span className="va-set-hint">({TALK_ESTIMATE.answers} answers)</span>
            </li>
            <li>
              Hearing {usd(est.hearing)} <span className="va-set-hint">({TALK_ESTIMATE.heardMinutes} minutes of your speech)</span>
            </li>
            <li>
              Voice {usd(est.speaking)}{' '}
              <span className="va-set-hint">
                {r?.tts === 'none' ? '(no Sarvam key: answers are text)' : `(${TALK_ESTIMATE.spokenChars.toLocaleString()} characters spoken)`}
              </span>
            </li>
          </ul>
        </div>
      </section>

      <fieldset className="va-set-group">
        <legend className="va-set-legend">Talking</legend>
        <Toggle
          checked={s.pushToTalk}
          onChange={(pushToTalk) => updateSettings({ pushToTalk })}
          hint="Hold Space or the talk button while you speak. Good for noisy rooms and screen readers. From the next conversation."
        >
          Push to talk
        </Toggle>
        <Toggle
          checked={s.bargeIn}
          onChange={(bargeIn) => updateSettings({ bargeIn })}
          hint="Turn off in a loud room, so noise can’t cut it off. The Stop button still works."
        >
          Talk over the agent to stop it
        </Toggle>
        <Toggle
          checked={s.earcons}
          onChange={(earcons) => updateSettings({ earcons })}
          hint="A soft chime when it starts listening and a tick when it heard you."
        >
          Sound cues
        </Toggle>
        <Toggle
          checked={s.romanHindi}
          onChange={(romanHindi) => updateSettings({ romanHindi })}
          hint="“aap kaise hain” instead of “आप कैसे हैं”. Only the text changes."
        >
          Hindi in Roman letters
        </Toggle>
        <MicPicker value={s.micId} onChange={(micId) => updateSettings({ micId })} />
      </fieldset>

      {showCost && (
        <section className="va-set-group" aria-labelledby="va-spent">
          <h3 id="va-spent" className="va-set-legend">
            Spent in this browser: {usd(u.costUsd + spentStt + spentTts)}
          </h3>
          <ul className="va-set-cost">
            <li>
              Answers: {usd(u.costUsd)} <span className="va-set-hint">({u.requests} requests, as OpenRouter reports)</span>
            </li>
            <li>
              Hearing: {usd(spentStt)} <span className="va-set-hint">({Math.round(u.sttSeconds)} s of audio sent; quiet costs nothing)</span>
            </li>
            <li>
              Voice: {usd(spentTts)} <span className="va-set-hint">({u.ttsChars.toLocaleString()} characters spoken)</span>
            </li>
          </ul>
          <p className="va-set-hint">
            Hearing and voice are estimates at each model’s published price when it was used. Since {new Date(u.since).toLocaleDateString()}.{' '}
            <button type="button" className="va-btn va-btn-quiet va-btn-sm" onClick={resetUsage}>
              Reset
            </button>
          </p>
        </section>
      )}
    </div>
  );
}
