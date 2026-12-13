import { type ReactNode, useEffect, useId, useRef } from 'react';
import type { Route } from '../../core/app/status.ts';
import { ChevronLeft } from '../icons.tsx';

/* Pieces shared by the settings pages. Native inputs throughout, so keyboards and screen readers work as usual. */

const ROUTE_TEXT: Record<Route, string> = { server: 'Key on the server', key: 'Your key', none: 'Needs a key' };

export function RoutePill({ route }: { route: Route | undefined }) {
  if (!route) return <span className="va-pill">Checking…</span>;
  return <span className={`va-pill va-pill-${route}`}>{ROUTE_TEXT[route]}</span>;
}

/** The top of a provider page: back, what the service does, who provides it, and whether it is set up. */
export function PageHead({ job, provider, route, onBack }: { job: string; provider: string; route: Route | undefined; onBack: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Arriving on a page moves focus to its heading, so a screen reader announces where the user is.
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="va-page-head">
      <button type="button" className="va-btn va-btn-quiet va-btn-sm va-page-back" onClick={onBack}>
        <ChevronLeft size={16} /> All settings
      </button>
      <div className="va-page-title-row">
        <h3 ref={heading} tabIndex={-1} className="va-page-title">
          {job} <span className="va-page-provider">· {provider}</span>
        </h3>
        <RoutePill route={route} />
      </div>
    </div>
  );
}

/** Where the key comes from: the server, or one the user pastes, which stays in this browser. */
export function KeyField({
  provider,
  placeholder,
  href,
  server,
  value,
  onChange,
  optional,
}: {
  provider: string;
  placeholder: string;
  href: string;
  server: boolean;
  value: string;
  onChange: (v: string) => void;
  optional?: string;
}) {
  const id = useId();
  if (server) return <p className="va-set-hint">The app’s server holds the {provider} key, so nothing to set up here.</p>;
  return (
    <div className="va-set-field">
      <label htmlFor={id} className="va-set-key-name">
        Your {provider} key
        <a className="va-set-get" href={href} target="_blank" rel="noopener noreferrer">
          Get a key
        </a>
      </label>
      <input
        id={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        className="va-input"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="va-set-hint">
        Kept in this browser and sent only to {provider}. Give it a spending limit there.{optional ? ` ${optional}` : ''}
      </span>
    </div>
  );
}

/** A row of choices, one of which is on: radio buttons drawn as a segmented control. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="va-seg-field">
      <legend className="va-sr-only">{label}</legend>
      <div className="va-seg">
        {options.map((o) => (
          <label key={o.id} className={`va-seg-btn${o.id === value ? ' va-seg-btn-on' : ''}`}>
            <input type="radio" className="va-sr-only" name={name} value={o.id} checked={o.id === value} onChange={() => onChange(o.id)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Toggle({ checked, onChange, children, hint }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="va-set-toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {children}
        {hint && <span className="va-set-hint va-block">{hint}</span>}
      </span>
    </label>
  );
}

/** A slider with its value, the ends in words, and a way back to normal. */
export function Slider({
  label,
  value,
  min,
  max,
  step,
  normal,
  show,
  low,
  high,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  normal: number;
  show: (v: number) => string;
  low: string;
  high: string;
  onChange: (v: number) => void;
}) {
  const id = useId();
  const off = Math.abs(value - normal) > step / 2;
  return (
    <div className="va-slider">
      <div className="va-slider-head">
        <label htmlFor={id} className="va-chooser-label">
          {label}
        </label>
        <span className="va-speed-val">{show(value)}</span>
        <button type="button" className="va-link-btn" onClick={() => onChange(normal)} disabled={!off} aria-label={`Set ${label.toLowerCase()} back to normal`}>
          Reset
        </button>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        onChange={(e) => onChange(Number(e.target.value))}
        className="va-range"
      />
      <div className="va-slider-ends" aria-hidden="true">
        <span>{low}</span>
        <span>{high}</span>
      </div>
    </div>
  );
}

/** Where the prices come from and when they were read. */
export function PriceSource({ checked, href, extra }: { checked: string; href: string; extra?: string }) {
  return (
    <p className="va-set-hint">
      Pay-as-you-go prices from{' '}
      <a href={href} target="_blank" rel="noopener noreferrer" className="va-set-link">
        the provider’s price page
      </a>
      , checked {checked}.{extra ? ` ${extra}` : ''}
    </p>
  );
}

/** One fact about a model, as a term and its value. */
export function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="va-fact">
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}
