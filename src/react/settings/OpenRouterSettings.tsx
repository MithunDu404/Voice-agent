import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { GOOD_QUANTIZATIONS, getConfig } from '../../core/app/config.ts';
import { type ChatSort, updateSettings } from '../../core/app/settings.ts';
import { chosenChatModel, serverAllows, usableChatModel } from '../../core/app/status.ts';
import {
  answerUsd,
  type ChatModelInfo,
  chatModelsNow,
  isFree,
  loadChatModels,
  loadModelHosts,
  type ModelHost,
  type ModelList,
  TYPICAL_ANSWER,
} from '../../core/providers/openrouter.ts';
import { useRoutes, useServerAbilities, useVoiceSettings } from '../hooks.ts';
import { Search } from '../icons.tsx';
import { monthYear, perMillion, tokens, usd } from './format.ts';
import { Fact, KeyField, PageHead, Segmented, Toggle } from './parts.tsx';

type Sort = 'capable' | 'cheap' | 'new' | 'context';
const SORTS: { id: Sort; label: string }[] = [
  { id: 'capable', label: 'Most capable first' },
  { id: 'cheap', label: 'Cheapest first' },
  { id: 'new', label: 'Newest first' },
  { id: 'context', label: 'Reads the most first' },
];
const PAGE = 25;
const COMPARE_MAX = 3;

const per100 = (m: ChatModelInfo) => (isFree(m) ? 'free' : `${usd(answerUsd(m) * 100)} per 100 answers`);

function useChatModels() {
  const [list, setList] = useState<ModelList | null>(chatModelsNow());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback((fresh: boolean) => {
    setBusy(true);
    setError('');
    loadChatModels(fresh)
      .then(setList)
      .catch((e: Error) => setError(e.message || 'Could not load the model list.'))
      .finally(() => setBusy(false));
  }, []);
  useEffect(() => load(false), [load]);
  return { list, error, busy, reload: () => load(true) };
}

function sorted(models: ChatModelInfo[], sort: Sort): ChatModelInfo[] {
  const by: Record<Sort, (a: ChatModelInfo, b: ChatModelInfo) => number> = {
    capable: (a, b) => (b.intelligence ?? -1) - (a.intelligence ?? -1) || answerUsd(a) - answerUsd(b),
    cheap: (a, b) => answerUsd(a) - answerUsd(b) || (b.intelligence ?? -1) - (a.intelligence ?? -1),
    new: (a, b) => b.created - a.created,
    context: (a, b) => b.context - a.context || answerUsd(a) - answerUsd(b),
  };
  return [...models].sort(by[sort]);
}

/** Small labels for what a model can do. */
function Features({ m }: { m: ChatModelInfo }) {
  return (
    <>
      {m.alwaysThinks ? <span className="va-badge va-badge-warn">Always thinks first</span> : m.reasoning ? <span className="va-badge">Can think</span> : null}
      {m.images && <span className="va-badge">Reads images</span>}
      {m.openWeights && <span className="va-badge">Open weights</span>}
      {isFree(m) && <span className="va-badge">Free</span>}
    </>
  );
}

function Hosts({ id }: { id: string }) {
  const [hosts, setHosts] = useState<ModelHost[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setHosts(null);
    setError('');
    let live = true;
    loadModelHosts(id)
      .then((h) => live && setHosts(h))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [id]);
  if (error) return <p className="va-chooser-error">{error}</p>;
  if (!hosts) return <p className="va-set-hint">Asking OpenRouter who runs it…</p>;
  const good = hosts.filter((h) => GOOD_QUANTIZATIONS.includes(h.quantization) && h.tools);
  return (
    <>
      <p className="va-set-hint">
        {hosts.length} {hosts.length === 1 ? 'company runs' : 'companies run'} it; {good.length} at full quality (8-bit or better) with tools.
      </p>
      <div className="va-table-wrap">
        <table className="va-table">
          <caption className="va-sr-only">Companies that run this model</caption>
          <thead>
            <tr>
              <th scope="col">Company</th>
              <th scope="col">Quality</th>
              <th scope="col">Read / written per 1M</th>
              <th scope="col">Answered, last 30 min</th>
            </tr>
          </thead>
          <tbody>
            {hosts.map((h, i) => (
              <tr key={`${h.name}-${i}`}>
                <th scope="row">{h.name}</th>
                <td>{h.quantization === 'unknown' ? 'not stated' : h.quantization}</td>
                <td>
                  {perMillion(h.inPerM)} / {perMillion(h.outPerM)}
                </td>
                <td>{h.uptime === undefined ? '—' : `${Math.round(h.uptime)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ChosenModel({ m, id }: { m: ChatModelInfo | undefined; id: string }) {
  const [hosts, setHosts] = useState(false);
  if (!m) return <p className="va-set-hint">Chosen: {id}. Its details appear when the model list has loaded.</p>;
  const expires = m.expires ? new Date(m.expires) : null;
  return (
    <div className="va-chosen">
      <div className="va-chosen-head">
        <span className="va-card-name">{m.name}</span>
        <span className="va-voice-meta">{m.maker}</span>
      </div>
      {expires && (
        <p className="va-chooser-error">
          OpenRouter stops serving this model on {expires.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}. Choose another
          before then.
        </p>
      )}
      <dl className="va-facts va-facts-2">
        <Fact term="Read, per 1M tokens">{perMillion(m.inPerM)}</Fact>
        <Fact term="Written, per 1M tokens">{perMillion(m.outPerM)}</Fact>
        {m.cachedPerM !== undefined && <Fact term="Read again from cache">{perMillion(m.cachedPerM)}</Fact>}
        <Fact term="A typical spoken answer">{isFree(m) ? 'free' : usd(answerUsd(m))}</Fact>
        <Fact term="Reads at once">{tokens(m.context)} tokens</Fact>
        {m.maxOutput ? <Fact term="Longest answer">{tokens(m.maxOutput)} tokens</Fact> : null}
        {m.intelligence !== undefined && <Fact term="Intelligence score">{m.intelligence}</Fact>}
        <Fact term="On OpenRouter since">{monthYear(m.created)}</Fact>
      </dl>
      <div className="va-badges">
        <Features m={m} />
      </div>
      {m.description && <p className="va-set-hint va-clamp">{m.description}</p>}
      <button type="button" className="va-btn va-btn-quiet va-btn-sm va-align-start" aria-expanded={hosts} onClick={() => setHosts(!hosts)}>
        {hosts ? 'Hide the companies that run it' : 'Show the companies that run it'}
      </button>
      {hosts && <Hosts id={m.id} />}
    </div>
  );
}

function Compare({
  models,
  chosen,
  onChoose,
  onRemove,
}: {
  models: ChatModelInfo[];
  chosen: string;
  onChoose: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const rows: [string, (m: ChatModelInfo) => string][] = [
    ['Read, per 1M tokens', (m) => perMillion(m.inPerM)],
    ['Written, per 1M tokens', (m) => perMillion(m.outPerM)],
    ['100 spoken answers', (m) => (isFree(m) ? 'free' : usd(answerUsd(m) * 100))],
    ['Reads at once', (m) => `${tokens(m.context)} tokens`],
    ['Longest answer', (m) => (m.maxOutput ? `${tokens(m.maxOutput)} tokens` : '—')],
    ['Intelligence score', (m) => (m.intelligence === undefined ? '—' : String(m.intelligence))],
    ['Can think first', (m) => (m.alwaysThinks ? 'Always' : m.reasoning ? 'Yes' : 'No')],
    ['Reads images', (m) => (m.images ? 'Yes' : 'No')],
    ['Open weights', (m) => (m.openWeights ? 'Yes' : 'No')],
    ['On OpenRouter since', (m) => monthYear(m.created)],
  ];
  return (
    <section className="va-compare" aria-label="Models side by side">
      <div className="va-table-wrap">
        <table className="va-table va-table-compare">
          <caption className="va-sr-only">The models picked for comparison, side by side</caption>
          <thead>
            <tr>
              <td />
              {models.map((m) => (
                <th key={m.id} scope="col">
                  {m.name}
                  <span className="va-voice-meta va-block">{m.maker}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([term, value]) => (
              <tr key={term}>
                <th scope="row">{term}</th>
                {models.map((m) => (
                  <td key={m.id}>{value(m)}</td>
                ))}
              </tr>
            ))}
            <tr>
              <td />
              {models.map((m) => (
                <td key={m.id}>
                  <div className="va-compare-actions">
                    {m.id === chosen ? (
                      <span className="va-set-ok">Chosen</span>
                    ) : (
                      <button type="button" className="va-btn va-btn-primary va-btn-sm" onClick={() => onChoose(m.id)}>
                        Choose
                      </button>
                    )}
                    <button type="button" className="va-link-btn" onClick={() => onRemove(m.id)} aria-label={`Take ${m.name} out of the comparison`}>
                      Remove
                    </button>
                  </div>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Answers: which OpenRouter model writes them, how it is run, and quick or careful. */
export function OpenRouterSettings({ onBack, showKeys }: { onBack: () => void; showKeys: boolean }) {
  const s = useVoiceSettings();
  const r = useRoutes();
  const server = useServerAbilities();
  const { list, error, busy, reload } = useChatModels();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('capable');
  const [free, setFree] = useState(false);
  const [thinks, setThinks] = useState(false);
  const [images, setImages] = useState(false);
  const [open, setOpen] = useState(false);
  const [quickStart, setQuickStart] = useState(false);
  const [here, setHere] = useState(false);
  const [compare, setCompare] = useState<string[]>([]);
  const [shownCount, setShownCount] = useState(PAGE);
  const name = useId();
  const searchId = useId();
  const sortId = useId();

  const chosenId = chosenChatModel(s);
  const answering = usableChatModel(server, s);
  const limited = Boolean(server?.chat && !server.models.includes('*'));
  const all = list?.models ?? [];
  const byId = useMemo(() => new Map(all.map((m) => [m.id, m])), [all]);
  const chosen = byId.get(chosenId);

  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sorted(
      all.filter(
        (m) =>
          (!free || isFree(m)) &&
          (!thinks || m.reasoning) &&
          (!images || m.images) &&
          (!open || m.openWeights) &&
          (!quickStart || !m.alwaysThinks) &&
          (!here || serverAllows(server, m.id)) &&
          (!q || `${m.name} ${m.id} ${m.maker}`.toLowerCase().includes(q)),
      ),
      sort,
    );
  }, [all, query, sort, free, thinks, images, open, quickStart, here, server]);
  useEffect(() => setShownCount(PAGE), [query, sort, free, thinks, images, open, quickStart, here]);

  const choose = (id: string) => updateSettings({ chatModel: id === getConfig().chatModel ? '' : id });
  const toggleCompare = (id: string) => setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length < COMPARE_MAX ? [...c, id] : c));
  const shown = matching.slice(0, shownCount);
  const compared = compare.map((id) => byId.get(id)).filter((m): m is ChatModelInfo => Boolean(m));

  return (
    <div className="va-page">
      <PageHead job="Answers" provider="OpenRouter" route={r?.chat} onBack={onBack} />
      <p className="va-set-hint">
        OpenRouter runs the model that understands you, uses the app’s tools and writes the answer. It bills per token read and written.
      </p>
      {showKeys && server && (
        <KeyField
          provider="OpenRouter"
          placeholder="sk-or-…"
          href="https://openrouter.ai/settings/keys"
          server={server.chat && !limited}
          value={s.apiKey}
          onChange={(v) => updateSettings({ apiKey: v })}
          optional={limited ? 'Needed only for models this app’s server does not pass on.' : undefined}
        />
      )}

      <section className="va-set-group" aria-label="The chosen model">
        <h4 className="va-set-legend">Chosen model</h4>
        {answering !== chosenId && (
          <p className="va-notice-inline" role="status">
            This app’s server does not pass {chosen?.name ?? chosenId} on, so {byId.get(answering)?.name ?? answering} answers instead. Add your own OpenRouter
            key above to use it.
          </p>
        )}
        {r?.chat === 'key' && limited && !serverAllows(server, chosenId) && (
          <p className="va-set-hint">{chosen?.name ?? chosenId} answers through your own key.</p>
        )}
        <ChosenModel m={chosen} id={chosenId} />
        {s.chatModel && (
          <button type="button" className="va-link-btn va-align-start" onClick={() => updateSettings({ chatModel: '' })}>
            Back to the app’s model ({byId.get(getConfig().chatModel)?.name ?? getConfig().chatModel})
          </button>
        )}
      </section>

      <fieldset className="va-set-group">
        <legend className="va-set-legend">How it answers</legend>
        <Toggle
          checked={s.careful}
          onChange={(careful) => updateSettings({ careful })}
          hint={
            chosen && !chosen.reasoning
              ? `${chosen.name} cannot think first, so this changes nothing for it.`
              : 'The model thinks before a written answer: better on hard questions, slower and a little dearer. Spoken answers are always quick.'
          }
        >
          Careful written answers
        </Toggle>
        <span className="va-chooser-label">Pick the company that runs it by</span>
        <Segmented<ChatSort>
          label="Pick the company that runs it by"
          options={[
            { id: 'throughput', label: 'Fastest' },
            { id: 'latency', label: 'Quickest start' },
            { id: 'price', label: 'Cheapest' },
            { id: 'auto', label: 'OpenRouter decides' },
          ]}
          value={s.chatSort}
          onChange={(chatSort) => updateSettings({ chatSort })}
        />
        <p className="va-set-hint">
          {
            {
              throughput: 'The host that writes fastest. Measured best for voice: about half a second to the first words.',
              latency: 'The host that starts soonest. Usually as quick, but can be slow at busy times.',
              price: 'The cheapest host, whatever its speed.',
              auto: 'OpenRouter balances price and how reliable each host is.',
            }[s.chatSort]
          }
        </p>
        <Toggle
          checked={s.goodHostsOnly}
          onChange={(goodHostsOnly) => updateSettings({ goodHostsOnly })}
          hint="Skips companies that shrink the model to 4 bits, which garbles tool calls. A model no full-quality host runs will not answer with this on."
        >
          Full-quality hosts only
        </Toggle>
      </fieldset>

      <section className="va-set-group" aria-label="All models">
        <h4 className="va-set-legend">All models that can use tools</h4>
        <div className="va-search">
          <Search size={16} className="va-search-icon" />
          <label htmlFor={searchId} className="va-sr-only">
            Search models
          </label>
          <input
            id={searchId}
            type="search"
            className="va-input va-search-input"
            placeholder="Search by name or company (gemini, claude, llama…)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="va-chooser-filters">
          <label htmlFor={sortId} className="va-sr-only">
            Order
          </label>
          <select id={sortId} className="va-select va-select-inline" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            {SORTS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          {(
            [
              ['Quick to start', quickStart, setQuickStart],
              ['Free', free, setFree],
              ['Can think', thinks, setThinks],
              ['Reads images', images, setImages],
              ['Open weights', open, setOpen],
              ...(limited ? ([['Passed on by this server', here, setHere]] as const) : []),
            ] as const
          ).map(([label, on, set]) => (
            <label key={label} className="va-chip">
              <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
              {label}
            </label>
          ))}
        </div>
        {compared.length > 0 && (
          <>
            {compared.length < 2 && <p className="va-set-hint">Tick Compare on another model to see them side by side.</p>}
            <Compare models={compared} chosen={chosenId} onChoose={choose} onRemove={toggleCompare} />
          </>
        )}

        {error && (
          <p className="va-chooser-error" role="alert">
            {error}{' '}
            <button type="button" className="va-link-btn" onClick={reload}>
              Try again
            </button>
          </p>
        )}
        {!list && !error && <p className="va-set-hint">Loading the models from OpenRouter…</p>}
        {list && (
          <p className="va-chooser-hint" aria-live="polite">
            {matching.length} of {all.length} models. Prices from OpenRouter, {new Date(list.fetchedAt).toLocaleString()}.{' '}
            <button type="button" className="va-link-btn" onClick={reload} disabled={busy}>
              {busy ? 'Refreshing…' : 'Refresh'}
            </button>
            <br />A typical spoken answer reads {TYPICAL_ANSWER.read.toLocaleString()} tokens (instructions, tools, recent talk) and writes{' '}
            {TYPICAL_ANSWER.written}.
          </p>
        )}

        <div className="va-model-list">
          {shown.map((m) => {
            const on = m.id === chosenId;
            const picked = compare.includes(m.id);
            return (
              <div key={m.id} className={`va-model-row${on ? ' va-model-row-on' : ''}`}>
                <label className="va-model-main">
                  <input type="radio" name={name} value={m.id} checked={on} onChange={() => choose(m.id)} />
                  <span className="va-model-text">
                    <span className="va-model-name">
                      {m.name} <span className="va-voice-meta">{m.maker}</span>
                    </span>
                    <span className="va-model-stats">
                      {per100(m)} · reads {tokens(m.context)}
                      {m.intelligence !== undefined ? ` · score ${m.intelligence}` : ''}
                      {m.alwaysThinks ? ' · always thinks first' : m.reasoning ? ' · can think' : ''}
                      {limited && !serverAllows(server, m.id) ? ' · needs your key' : ''}
                    </span>
                  </span>
                  <span className="va-model-price">
                    {isFree(m) ? 'Free' : `${perMillion(m.inPerM)} / ${perMillion(m.outPerM)}`}
                    <span className="va-unit">{isFree(m) ? '' : 'per 1M read / written'}</span>
                  </span>
                </label>
                <label className="va-compare-tick">
                  <input type="checkbox" checked={picked} disabled={!picked && compare.length >= COMPARE_MAX} onChange={() => toggleCompare(m.id)} />
                  Compare
                </label>
              </div>
            );
          })}
          {list && matching.length === 0 && <p className="va-chooser-empty">No model matches all of these. Clear a filter or the search.</p>}
        </div>
        {matching.length > shownCount && (
          <button type="button" className="va-btn va-btn-secondary va-btn-sm va-more" onClick={() => setShownCount((n) => n + PAGE)}>
            Show {Math.min(PAGE, matching.length - shownCount)} more ({matching.length - shownCount} left)
          </button>
        )}
      </section>
    </div>
  );
}
