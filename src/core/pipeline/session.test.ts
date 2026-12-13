import { describe, expect, it } from 'vitest';
import { isBackchannel, isBargeIn } from './session.ts';

describe('nodding along', () => {
  it('lets the tutor keep talking for okay, yeah, haan ji', () => {
    expect(isBackchannel('Okay.')).toBe(true);
    expect(isBackchannel('yeah, right')).toBe(true);
    expect(isBackchannel('haan ji')).toBe(true);
    expect(isBackchannel('हाँ जी')).toBe(true);
  });
  it('still stops for a real question or a no', () => {
    expect(isBackchannel('okay but why')).toBe(false);
    expect(isBackchannel('no')).toBe(false);
    expect(isBackchannel('wait')).toBe(false);
    expect(isBackchannel('')).toBe(false);
  });
  it('takes a short word as a turn when nothing is being said', () => {
    expect(isBargeIn('No.', '')).toBe(true);
    expect(isBargeIn('why', '')).toBe(true);
    expect(isBargeIn('uh', '')).toBe(false);
  });
});

describe('talking over the tutor', () => {
  const said = 'Write-back is fast, but the cache can lose writes if it crashes.';
  it('ignores the tutor’s own voice coming back through the speakers', () => {
    expect(isBargeIn('the cache can lose writes', said)).toBe(false);
  });
  it('stops for the learner', () => {
    expect(isBargeIn('wait, what about fsync', said)).toBe(true);
    expect(isBargeIn('stop', said)).toBe(true);
    expect(isBargeIn('रुको एक मिनट', said)).toBe(true);
  });
  it('ignores a single short sound', () => {
    expect(isBargeIn('uh', said)).toBe(false);
    expect(isBargeIn('', said)).toBe(false);
  });
});

describe('the moment after the tutor stops', () => {
  const said = 'Do you want an example of a cache miss?';
  it('still drops a near-exact echo of the last words', () => {
    expect(isBargeIn('do you want an example of a cache miss', said, 0.85)).toBe(false);
  });
  it('takes a reply that reuses some of those words', () => {
    expect(isBargeIn('yes an example please', said, 0.85)).toBe(true);
  });
});
