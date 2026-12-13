import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHAT_MODEL } from './config.ts';
import { DEFAULT_SETTINGS, updateSettings } from './settings.ts';
import { routesFor, serverAllows, usableChatModel, voiceAvailable } from './status.ts';

const server = (models: string[], keys = { chat: true, stt: true, tts: true }) => ({ ...keys, models });
const s = DEFAULT_SETTINGS;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  updateSettings({ apiKey: '', deepgramKey: '', sarvamKey: '' });
});

describe('which chat model answers', () => {
  it('uses the chosen model when the server passes it on', () => {
    expect(serverAllows(server(['*']), 'any/model')).toBe(true);
    expect(usableChatModel(server(['*']), { ...s, chatModel: 'google/gemini-4-neon' })).toBe('google/gemini-4-neon');
  });
  it("falls back to the app's model when the server does not pass the chosen one on and there is no own key", () => {
    const only = server([DEFAULT_CHAT_MODEL]);
    expect(routesFor(only, { ...s, chatModel: 'x/y' }).chat).toBe('server');
    expect(usableChatModel(only, { ...s, chatModel: 'x/y' })).toBe(DEFAULT_CHAT_MODEL);
  });
  it("sends a model the server does not pass on through the user's own key", () => {
    const own = { ...s, chatModel: 'x/y', apiKey: 'sk-or-1' };
    expect(routesFor(server([DEFAULT_CHAT_MODEL]), own).chat).toBe('key');
    expect(usableChatModel(server([DEFAULT_CHAT_MODEL]), own)).toBe('x/y');
  });
  it('without a server key, needs the user key', () => {
    const none = server([], { chat: false, stt: false, tts: false });
    expect(routesFor(none, s)).toEqual({ chat: 'none', stt: 'none', tts: 'none' });
    expect(routesFor(none, { ...s, apiKey: 'a', deepgramKey: 'b', sarvamKey: 'c' })).toEqual({ chat: 'key', stt: 'key', tts: 'key' });
  });
});

describe('talking', () => {
  it('works with answers and hearing, even without a voice', () => {
    vi.stubGlobal('AudioWorkletNode', class {});
    updateSettings({ apiKey: 'sk-or-test', deepgramKey: 'dg-test', sarvamKey: '' });
    expect(voiceAvailable()).toBe(true);
    updateSettings({ deepgramKey: '' });
    expect(voiceAvailable()).toBe(false);
  });
});
