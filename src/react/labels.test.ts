import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { VoicePhase } from '../core/pipeline/session.ts';
import { ENGLISH_LABELS, HINDI_LABELS, LabelsProvider, useLabels, type VoiceLabels } from './labels.ts';
import { PHASE_LABEL } from './views/visuals.tsx';

function Probe() {
  const l = useLabels();
  return createElement(
    'div',
    null,
    createElement('span', { 'data-k': 'talk' }, l.talk),
    createElement('span', { 'data-k': 'send' }, l.send),
    createElement('span', { 'data-k': 'listening' }, l.phase.listening),
    createElement('span', { 'data-k': 'thinking' }, l.phase.thinking),
  );
}

describe('labels', () => {
  it('HINDI_LABELS has every VoicePhase key with non-empty strings', () => {
    const phases: VoicePhase[] = ['off', 'starting', 'listening', 'hearing', 'thinking', 'speaking', 'muted', 'error'];
    for (const p of phases) {
      expect(typeof HINDI_LABELS.phase[p]).toBe('string');
      expect(HINDI_LABELS.phase[p].length).toBeGreaterThan(0);
    }
    expect(PHASE_LABEL).toBe(ENGLISH_LABELS.phase);
  });

  it('a component reading useLabels without a provider gets English', () => {
    const html = renderToStaticMarkup(createElement(Probe));
    expect(html).toContain(`<span data-k="talk">${ENGLISH_LABELS.talk}</span>`);
    expect(html).toContain(`<span data-k="send">${ENGLISH_LABELS.send}</span>`);
    expect(html).toContain(`<span data-k="listening">${ENGLISH_LABELS.phase.listening}</span>`);
    expect(html).toContain(`<span data-k="thinking">${ENGLISH_LABELS.phase.thinking}</span>`);
  });

  it('a partial override merges with English including phase keys', () => {
    const partial = {
      talk: 'Speak',
      phase: { listening: 'Ready' } as VoiceLabels['phase'],
    };
    const html = renderToStaticMarkup(createElement(LabelsProvider, { labels: partial, children: createElement(Probe) }));
    expect(html).toContain('<span data-k="talk">Speak</span>');
    expect(html).toContain(`<span data-k="send">${ENGLISH_LABELS.send}</span>`);
    expect(html).toContain('<span data-k="listening">Ready</span>');
    expect(html).toContain(`<span data-k="thinking">${ENGLISH_LABELS.phase.thinking}</span>`);
  });

  it('LabelsProvider with HINDI_LABELS renders Hindi labels', () => {
    const html = renderToStaticMarkup(createElement(LabelsProvider, { labels: HINDI_LABELS, children: createElement(Probe) }));
    expect(html).toContain(`<span data-k="talk">${HINDI_LABELS.talk}</span>`);
    expect(html).toContain(`<span data-k="listening">${HINDI_LABELS.phase.listening}</span>`);
  });
});
