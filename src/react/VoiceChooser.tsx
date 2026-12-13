import { useEffect, useId, useMemo, useState } from 'react';
import { getSettings, updateSettings } from '../core/app/settings.ts';
import { Speaker } from '../core/pipeline/speaker.ts';
import { VOICES, type VoiceGender, type VoiceOption, type VoiceSpeaks } from '../core/speech/voices.ts';
import { useVoiceSettings } from './hooks.ts';
import { Play, Search, Square } from './icons.tsx';
import { Segmented } from './settings/parts.tsx';

/*
 * Choosing the voice: every Sarvam voice of the chosen model, searchable and filtered by male or female, the
 * language it was made for, and whether it was made for conversation. Sarvam's own picks come first. Every voice
 * can be heard before picking it, with the speed and sound set below. Also chooses a second voice for Hindi.
 */

const SPEAKS_LABEL: Record<VoiceSpeaks, string> = { 'English and Hindi': 'Hinglish', Hindi: 'Hindi', English: 'English' };
const PAGE = 24;

function sample(v: VoiceOption): { text: string; hindi: boolean } {
  if (v.speaks === 'English') return { text: `Hi, I'm ${v.name}. A cache keeps a copy close by, so reads are fast.`, hindi: false };
  if (v.speaks === 'Hindi') return { text: `नमस्ते, मैं ${v.name} हूँ। आज आपकी क्या मदद कर सकती हूँ?`, hindi: true };
  return { text: `नमस्ते, मैं ${v.name} हूँ। cache में data पास रहता है, इसलिए read तेज़ होता है।`, hindi: true };
}

// One sample at a time, for the whole page.
let preview: Speaker | null = null;
let previewKey = '';
let previewLoading = '';
/** Why the last sample could not play (a refused key, no credits), or ''. */
let previewProblem = '';
const previewListeners = new Set<() => void>();
const setPreview = (key: string, problem = '', loading = '') => {
  previewKey = key;
  previewProblem = problem;
  previewLoading = loading;
  previewListeners.forEach((l) => l());
};

function usePreview() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const l = () => redraw((n) => n + 1);
    previewListeners.add(l);
    return () => {
      previewListeners.delete(l);
    };
  }, []);
  const stop = () => {
    preview?.close();
    preview = null;
    setPreview('');
  };
  const play = async (v: VoiceOption) => {
    if (previewKey === v.id) return stop();
    preview?.close();
    // Read at the moment of the click, so the sample uses the sound just set.
    const s = getSettings();
    const sp = new Speaker(v.id, s.voiceSpeed);
    sp.model = v.model;
    sp.shape = { pitch: s.voicePitch, loudness: s.voiceLoudness, expressive: s.voiceExpressive, preprocess: s.ttsPreprocess };
    // Each sample is made once, then played from the saved copy.
    sp.keep = true;
    preview = sp;
    setPreview(v.id);
    await sp.unlock();
    // Another sample was started, or the chooser closed, while the audio was waking up.
    if (preview !== sp) return;
    sp.onSpeaking = (on) => {
      if (preview !== sp) return;
      if (on) {
        if (previewLoading) setPreview(previewKey, previewProblem, '');
      } else {
        // Finished: keep any problem on screen until the next sample starts.
        setPreview('', previewProblem);
      }
    };
    sp.onError = (message) => {
      if (preview === sp) setPreview('', message);
    };
    sp.say(sample(v).text);
    if (preview === sp && previewKey === v.id) setPreview(v.id, previewProblem, v.id);
  };
  useEffect(() => () => stop(), []);
  return { playing: previewKey, loading: previewLoading, play, problem: previewProblem };
}

function PlayButton({ v, playing, loading, onPlay }: { v: VoiceOption; playing: string; loading: string; onPlay: () => void }) {
  const on = playing === v.id;
  const busy = loading === v.id;
  return (
    <button
      type="button"
      onClick={onPlay}
      aria-label={on ? `Stop the ${v.name} sample` : `Hear ${v.name}, ${v.style}`}
      aria-busy={busy || undefined}
      title={on ? 'Stop' : 'Hear it'}
      className={`va-btn va-btn-sm va-btn-icon va-btn-round ${on ? 'va-btn-secondary va-btn-active' : 'va-btn-quiet'}`}
    >
      {busy ? <span className="va-spinner" aria-hidden="true" /> : on ? <Square size={12} className="va-fill-current" /> : <Play size={14} />}
    </button>
  );
}

const voiceLabel = (v: VoiceOption) => `${v.name}, ${v.style}`;

export function VoiceChooser() {
  const s = useVoiceSettings();
  const { playing, loading, play, problem } = usePreview();
  const [query, setQuery] = useState('');
  const [gender, setGender] = useState<VoiceGender | 'all'>('all');
  const [speaks, setSpeaks] = useState<VoiceSpeaks | 'all'>('all');
  const [talkOnly, setTalkOnly] = useState(true);
  const [picksOnly, setPicksOnly] = useState(false);
  const [shownCount, setShownCount] = useState(PAGE);
  const name = useId();
  const searchId = useId();
  const hindiId = useId();
  const v4 = s.ttsModel === 'bulbul:v4-flash';

  const ofModel = useMemo(() => VOICES.filter((v) => v.model === s.ttsModel), [s.ttsModel]);
  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ofModel
      .filter(
        (v) =>
          (gender === 'all' || v.gender === gender) &&
          (!v4 || speaks === 'all' || v.speaks === speaks) &&
          (!talkOnly || v.conversational) &&
          (!picksOnly || v.pick) &&
          (!q || `${v.name} ${v.style} ${SPEAKS_LABEL[v.speaks]} ${v.id}`.toLowerCase().includes(q)),
      )
      .sort((a, b) => Number(Boolean(b.pick)) - Number(Boolean(a.pick)) || a.name.localeCompare(b.name) || a.style.localeCompare(b.style));
  }, [ofModel, query, gender, speaks, talkOnly, picksOnly, v4]);
  // A new search or filter starts from the top of the list again.
  useEffect(() => setShownCount(PAGE), [query, gender, speaks, talkOnly, picksOnly, s.ttsModel]);

  const chosen = ofModel.find((v) => v.id === s.voice);
  const shown = matching.slice(0, shownCount);
  // The chosen voice stays in view even when a filter would hide it, so the choice is never invisible.
  const list = chosen && !shown.includes(chosen) ? [chosen, ...shown] : shown;
  const hindiVoices = ofModel.filter((v) => v.speaks !== 'English');
  const hindiVoice = ofModel.find((v) => v.id === s.voiceHindi);

  return (
    <div className="va-root va-chooser">
      <fieldset className="va-chooser-fieldset">
        <legend className="va-chooser-legend">Voice{chosen && <span className="va-chooser-chosen">: {voiceLabel(chosen)}</span>}</legend>

        <div className="va-search">
          <Search size={16} className="va-search-icon" />
          <label htmlFor={searchId} className="va-sr-only">
            Search voices
          </label>
          <input
            id={searchId}
            type="search"
            className="va-input va-search-input"
            placeholder="Search by name or style (teaching, support…)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="va-chooser-filters">
          <Segmented<VoiceGender | 'all'>
            label="Female or male"
            options={[
              { id: 'all', label: 'All' },
              { id: 'female', label: 'Female' },
              { id: 'male', label: 'Male' },
            ]}
            value={gender}
            onChange={setGender}
          />
          {v4 && (
            <Segmented<VoiceSpeaks | 'all'>
              label="Made for"
              options={[
                { id: 'all', label: 'Any language' },
                { id: 'English and Hindi', label: 'Hinglish' },
                { id: 'English', label: 'English' },
                { id: 'Hindi', label: 'Hindi' },
              ]}
              value={speaks}
              onChange={setSpeaks}
            />
          )}
          <label className="va-chip">
            <input type="checkbox" checked={talkOnly} onChange={(e) => setTalkOnly(e.target.checked)} />
            For conversation
          </label>
          <label className="va-chip">
            <input type="checkbox" checked={picksOnly} onChange={(e) => setPicksOnly(e.target.checked)} />
            Sarvam’s picks
          </label>
        </div>
        <p className="va-chooser-hint" aria-live="polite">
          {matching.length} of {ofModel.length} voices
          {talkOnly ? '; ads, news and story voices are hidden' : ''}.
        </p>

        <div className="va-chooser-grid">
          {list.map((v) => {
            const on = v.id === s.voice;
            return (
              <div key={v.id} className={`va-chooser-row${on ? ' va-chooser-row-on' : ''}`}>
                <label className="va-chooser-radio">
                  <input type="radio" name={name} value={v.id} checked={on} onChange={() => updateSettings({ voice: v.id })} />
                  <span className="va-voice-info">
                    <span className="va-voice-name">
                      {v.name}{' '}
                      <span className="va-voice-meta">
                        {v.gender === 'female' ? 'Female' : v.gender === 'male' ? 'Male' : ''}
                        {v4 && `${v.gender ? ', ' : ''}${SPEAKS_LABEL[v.speaks]}`}
                      </span>
                      {v.pick && (
                        <>
                          {' '}
                          <span className="va-badge">Sarvam pick</span>
                        </>
                      )}
                    </span>
                    <span className="va-voice-desc">{v.style}</span>
                  </span>
                </label>
                <PlayButton v={v} playing={playing} loading={loading} onPlay={() => void play(v)} />
              </div>
            );
          })}
          {matching.length === 0 && <p className="va-chooser-empty">No voice matches all of these. Clear a filter or the search.</p>}
        </div>
        {matching.length > shownCount && (
          <button type="button" className="va-btn va-btn-secondary va-btn-sm va-more" onClick={() => setShownCount((n) => n + PAGE)}>
            Show {Math.min(PAGE, matching.length - shownCount)} more ({matching.length - shownCount} left)
          </button>
        )}
        {problem && (
          <p role="alert" className="va-chooser-error">
            The sample could not play. {problem}
          </p>
        )}
      </fieldset>

      <div className="va-chooser-field">
        <label htmlFor={hindiId} className="va-chooser-label">
          Voice for Hindi answers
        </label>
        <div className="va-chooser-row-inline">
          <select id={hindiId} value={s.voiceHindi} onChange={(e) => updateSettings({ voiceHindi: e.target.value })} className="va-select">
            <option value="">The same voice ({chosen?.name ?? 'main voice'})</option>
            {(v4 ? (['English and Hindi', 'Hindi'] as const) : (['English and Hindi'] as const)).map((group) => (
              <optgroup key={group} label={v4 ? (group === 'Hindi' ? 'Made for Hindi' : 'Hinglish (English and Hindi)') : 'Every voice speaks Hindi'}>
                {hindiVoices
                  .filter((v) => v.speaks === group && (v.conversational || v.id === s.voiceHindi))
                  .sort((a, b) => Number(Boolean(b.pick)) - Number(Boolean(a.pick)) || a.name.localeCompare(b.name))
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.gender ?? 'voice'}), {v.style}
                      {v.pick ? ' · Sarvam pick' : ''}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          {(hindiVoice ?? chosen) && (
            <PlayButton v={(hindiVoice ?? chosen)!} playing={playing} loading={loading} onPlay={() => void play((hindiVoice ?? chosen)!)} />
          )}
        </div>
        <p className="va-chooser-hint">
          When an answer is written in Hindi, this voice says it.{' '}
          {chosen?.speaks === 'English' ? `${chosen.name} was made for English, so a Hindi voice sounds more natural.` : ''}
        </p>
      </div>
    </div>
  );
}
