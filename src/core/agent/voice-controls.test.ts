import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureSink, fakeServer, sse, words } from '../../testing/fake-chat.ts';
import { getSettings, updateSettings } from '../app/settings.ts';
import { clampSpeed } from '../speech/voices.ts';
import { VoiceAgent, voiceSpeedTool } from './agent.ts';

afterEach(() => {
  vi.restoreAllMocks();
  updateSettings({ voiceSpeed: 1 });
});

describe('speaking speed', () => {
  it("stays in Sarvam's range, 0.5x to 2x", () => {
    expect(clampSpeed(1.8)).toBe(1.8);
    expect(clampSpeed(2.5)).toBe(2);
    expect(clampSpeed(0.2)).toBe(0.5);
    expect(clampSpeed(Number.NaN)).toBe(1);
    expect(clampSpeed(-1)).toBe(1);
  });

  it('"speak slower" and "faster" step the speed and stop at the limit', async () => {
    updateSettings({ voiceSpeed: 1 });
    const ctx = { spoken: true, signal: new AbortController().signal };
    expect(await voiceSpeedTool.run({ change: 'slower' }, ctx)).toEqual({ speed: 0.85, limit: false });
    expect(getSettings().voiceSpeed).toBe(0.85);
    await voiceSpeedTool.run({ change: 'slower' }, ctx);
    await voiceSpeedTool.run({ change: 'slower' }, ctx);
    expect(await voiceSpeedTool.run({ change: 'slower' }, ctx)).toEqual({ speed: 0.5, limit: false });
    expect(await voiceSpeedTool.run({ change: 'slower' }, ctx)).toEqual({ speed: 0.5, limit: true });
    expect(await voiceSpeedTool.run({ change: 'normal' }, ctx)).toEqual({ speed: 1, limit: false });
  });

  it('offers the speed tool only in spoken answers', async () => {
    const bodies = fakeServer([sse([words('Hi.')]), sse([words('Hi.')])]);
    const agent = new VoiceAgent({ system: 's' });
    captureSink(agent);
    await agent.ask('hello', { spoken: false });
    await agent.ask('hello', { spoken: true });
    expect(bodies[0].tools).toBeUndefined();
    expect(bodies[1].tools?.map((t) => t.function.name)).toEqual(['set_voice_speed']);
  });

  it('can be turned off', async () => {
    const bodies = fakeServer([sse([words('Hi.')])]);
    const agent = new VoiceAgent({ system: 's', voiceControls: false });
    captureSink(agent);
    await agent.ask('hello', { spoken: true });
    expect(bodies[0].tools).toBeUndefined();
  });
});
