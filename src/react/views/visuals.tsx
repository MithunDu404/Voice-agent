import { useEffect, useRef } from 'react';
import type { VoicePhase } from '../../core/pipeline/session.ts';
import { useReducedMotion } from '../hooks.ts';
import { ENGLISH_LABELS } from '../labels.ts';

export const PHASE_LABEL: Record<VoicePhase, string> = ENGLISH_LABELS.phase;

// Ink while it waits for you, green while it hears you, blue while it talks, violet while it thinks. Muted and
// errors are red: they are the states that must be seen at a glance.
const PHASE_COLOUR: Record<VoicePhase, string> = {
  off: '--va-muted',
  starting: '--va-muted',
  listening: '--va-ink',
  hearing: '--va-hear',
  thinking: '--va-think',
  speaking: '--va-speak',
  muted: '--va-mute',
  error: '--va-error',
};

export type Levels = () => { mic: number; out: number };
export type Spectrum = (into: Uint8Array<ArrayBuffer>) => void;

/** A plain dot, for the small places (the strip above the box, the pill). */
export function Orb({ phase, levels, size }: { phase: VoicePhase; levels: Levels; size: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const less = useReducedMotion();
  useEffect(() => {
    if (less) {
      if (ref.current) ref.current.style.transform = 'none';
      return;
    }
    let raf = 0;
    let restTimer = 0;
    let smooth = 0;
    const tick = () => {
      const { mic, out } = levels();
      const l = phase === 'speaking' ? out : phase === 'listening' || phase === 'hearing' ? mic : 0;
      smooth = smooth * 0.7 + l * 0.3;
      if (ref.current) ref.current.style.transform = `scale(${1 + smooth * 0.32})`;
      // Silence: look again ten times a second instead of sixty, which spares the battery.
      if (smooth < 0.002) restTimer = window.setTimeout(() => (raf = requestAnimationFrame(tick)), 100);
      else raf = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(restTimer);
    };
  }, [phase, levels, less]);
  const breathe = !less && (phase === 'thinking' || phase === 'starting');
  return (
    <div className="va-root va-orb-wrap" style={{ width: size * 1.35, height: size * 1.35 }} aria-hidden="true">
      <div
        ref={ref}
        className={`va-orb${breathe ? ' va-orb-breathe' : ''}`}
        style={{ width: size, height: size, backgroundColor: `var(${PHASE_COLOUR[phase]})` }}
      />
    </div>
  );
}

const BINS = 256;
const LOBES = 8;
const LOBE_ORDER = [0, 4, 2, 6, 1, 5, 3, 7];

/**
 * The voice picture: a dial, like a level meter on an instrument. A ring of fine ticks sits round a flat dot.
 * While someone talks, each tick grows with the loudness near its angle (eight sound bands, spread round the
 * ring so the whole dial moves, not one side). The dot takes the state's colour and swells a little with the
 * voice. While the answer is written, a short run of lit ticks sweeps round. With the mic off the dot is a ring.
 * Flat colour only: no gloss, no gradient, no halo.
 */
export function VoiceVisual({
  phase,
  spectrum,
  size,
  active = true,
}: {
  phase: VoicePhase;
  spectrum: Spectrum;
  size: number;
  /** False when no sound can arrive (a replay that has stopped): draw once and do not keep a frame loop going. */
  active?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const less = useReducedMotion();
  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext('2d');
    if (!el || !g) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.width = size * dpr;
    el.height = size * dpr;
    g.scale(dpr, dpr);
    const css = getComputedStyle(el);
    const colour = css.getPropertyValue(PHASE_COLOUR[phase]).trim() || '#888888';
    const rest = css.getPropertyValue('--va-border-strong').trim() || '#bbbbbb';

    // Fewer, finer ticks on a small dial so they never blur into a solid ring.
    const ticks = Math.max(28, Math.min(72, Math.round(size / 2.3)));
    const c = size / 2;
    const inner = size * 0.3;
    const minLen = Math.max(2.5, size * 0.045);
    const maxLen = size * 0.17;
    const width = size < 90 ? 1.5 : 2;
    const dot = Math.max(3.5, size * 0.075);

    const bins = new Uint8Array(BINS);
    const bands = new Float32Array(LOBES);
    const rel = new Float32Array(64);
    const level = new Float32Array(ticks);
    const live = active && (phase === 'listening' || phase === 'hearing' || phase === 'speaking');
    const sweeping = active && (phase === 'thinking' || phase === 'starting');
    let spin = 0;
    let core = 0;
    let raf = 0;
    let restTimer = 0;
    let still = 0;
    const t0 = performance.now();
    // The ticks' directions do not change: work them out once, not every frame.
    const tickCos = new Float32Array(ticks);
    const tickSin = new Float32Array(ticks);
    for (let i = 0; i < ticks; i++) {
      const a = (i / ticks) * Math.PI * 2 - Math.PI / 2;
      tickCos[i] = Math.cos(a);
      tickSin[i] = Math.sin(a);
    }

    const draw = () => {
      g.clearRect(0, 0, size, size);
      if (live && !less) spectrum(bins);
      else bins.fill(0);

      // The analyser reports decibels, so loud speech fills nearly every bin. Measure each bin against this
      // frame's own floor and peak instead: the loud parts of the voice stand out and the rest stay short.
      let peak = 0;
      let mean = 0;
      for (let b = 1; b < 64; b++) {
        peak = Math.max(peak, bins[b]);
        mean += bins[b];
      }
      mean /= 63;
      const floor = mean * 0.9;
      const gate = Math.min(1, peak / 150);
      for (let b = 0; b < 64; b++) rel[b] = peak > floor + 1 ? Math.max(0, (bins[b] - floor) / (peak - floor)) * gate : 0;

      // Eight bands spaced like hearing (about 90 Hz to 6 kHz).
      let sum = 0;
      for (let k = 0; k < LOBES; k++) {
        const lo = Math.round(64 ** (k / LOBES));
        const hi = Math.max(lo + 1, Math.round(64 ** ((k + 1) / LOBES)));
        let v = 0;
        for (let b = lo; b < hi; b++) v = Math.max(v, rel[b]);
        sum += v;
        const at = LOBE_ORDER[k];
        bands[at] += (v - bands[at]) * (v > bands[at] ? 0.45 : 0.12);
      }
      core += (sum / LOBES - core) * 0.2;
      spin += core * 0.012;
      for (let i = 0; i < ticks; i++) {
        const a = (i / ticks) * Math.PI * 2;
        let push = 0;
        for (let k = 0; k < LOBES; k++) {
          const d = Math.cos(a - (k / LOBES) * Math.PI * 2 - spin);
          if (d > 0) push += bands[k] * d * d * d;
        }
        // Each tick also follows one narrow bin of its own, so the edge is uneven like a real meter, not a sunburst.
        const own = rel[2 + ((i * 7) % 58)];
        // Neighbouring lobes overlap, so push can pass 1; scale it back before mixing in the tick's own bin.
        const next = Math.min(1, (push / 1.5) * (0.2 + 0.8 * own));
        level[i] += (next - level[i]) * (next > level[i] ? 0.5 : 0.18);
      }

      // Thinking: a short run of ticks lit round the dial, fading behind its head.
      const head = sweeping && !less ? (((performance.now() - t0) / 1300) % 1) * ticks : -1;

      g.lineCap = 'round';
      g.lineWidth = width;
      for (let i = 0; i < ticks; i++) {
        let lit = level[i];
        if (head >= 0) {
          const behind = (head - i + ticks) % ticks;
          lit = Math.max(lit, behind < ticks * 0.22 ? 1 - behind / (ticks * 0.22) : 0);
        } else if (sweeping) lit = 0.35;
        const len = minLen + (maxLen - minLen) * lit;
        const cos = tickCos[i];
        const sin = tickSin[i];
        g.beginPath();
        g.moveTo(c + cos * inner, c + sin * inner);
        g.lineTo(c + cos * (inner + len), c + sin * (inner + len));
        if (lit > 0.04 && phase !== 'muted') {
          g.strokeStyle = colour;
          g.globalAlpha = 0.45 + 0.55 * Math.min(1, lit * 1.6);
        } else {
          g.strokeStyle = rest;
          g.globalAlpha = 1;
        }
        g.stroke();
      }
      g.globalAlpha = 1;

      // The dot: flat, in the state's colour. A ring when the mic is off.
      const r = dot * (1 + core * 0.5);
      g.beginPath();
      g.arc(c, c, r, 0, Math.PI * 2);
      if (phase === 'muted' || phase === 'off') {
        g.lineWidth = Math.max(1.25, size * 0.012);
        g.strokeStyle = colour;
        g.stroke();
      } else {
        g.fillStyle = colour;
        g.fill();
      }

      const moving = !less && (live || sweeping || core > 0.002);
      // Listening in a quiet room: once the dial has settled, look ten times a second instead of sixty.
      let top = 0;
      for (let i = 0; i < ticks; i++) if (level[i] > top) top = level[i];
      still = !sweeping && peak < 20 && core < 0.002 && top < 0.01 ? still + 1 : 0;
      if (moving && still > 10) restTimer = window.setTimeout(() => (raf = requestAnimationFrame(draw)), 100);
      else if (moving) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(restTimer);
    };
  }, [phase, spectrum, size, active, less]);
  // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas with no tabIndex cannot take focus
  return <canvas ref={canvas} className="va-root va-visual" style={{ width: size, height: size }} aria-hidden="true" />;
}
