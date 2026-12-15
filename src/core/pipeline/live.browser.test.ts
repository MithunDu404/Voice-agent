import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket } from '../../testing/fake-socket.ts';
import { VoiceSession } from './session.ts';

/* Runs in Chromium with the fake microphone. Google is a FakeSocket; the server's token route is a stub. */

const setup = { model: 'models/gemini-4-live' };
let session: VoiceSession | null = null;

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/status')) return Response.json({ chat: false, stt: false, tts: false, live: true, models: [] });
      if (url.endsWith('/live-token')) return Response.json({ provider: 'gemini-live', token: 'live-1', url: 'wss://gemini.example/ws', setup });
      return new Response('not found', { status: 404 });
    }),
  );
});

afterEach(() => {
  session?.stop();
  session = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// 0.1 s of a quiet tone, as Gemini sends it: base64 16-bit 24 kHz PCM.
const tone = () => {
  const s = new Int16Array(2400).map((_, i) => Math.round(Math.sin(i / 8) * 3000));
  return btoa(String.fromCharCode(...new Uint8Array(s.buffer)));
};

async function talk() {
  const onLive = vi.fn();
  session = new VoiceSession({ onTurn: vi.fn(), onInterrupt: vi.fn(), onLive });
  await session.start([], async () => ({ system: 'Be brief.', tools: [{ name: 'show_visual', description: 'd' }] }));
  const ws = await vi.waitFor(() => FakeSocket.all.at(-1)!);
  await vi.waitFor(() => expect(ws.messages()[0]).toBe(JSON.stringify({ setup })));
  ws.reply({ setupComplete: {} });
  await vi.waitFor(() => expect(session!.state().phase).toBe('listening'));
  return { s: session, ws, onLive };
}

describe('a Gemini Live session', () => {
  it('asks the server for a token with the page instructions and tools, and opens with it', async () => {
    const { ws } = await talk();
    expect(ws.url).toBe('wss://gemini.example/ws?access_token=live-1');
    const asked = vi.mocked(fetch).mock.calls.find(([u]) => String(u).endsWith('/live-token'))!;
    expect(JSON.parse(String((asked[1] as RequestInit).body))).toEqual({ system: 'Be brief.', tools: [{ name: 'show_visual', description: 'd' }] });
  });

  it('shows what it hears, makes it the turn once the answer starts, and plays the answer', async () => {
    const { s, ws, onLive } = await talk();
    ws.reply({ serverContent: { interimInputTranscription: { text: 'kal ka' } } });
    expect(s.state()).toMatchObject({ phase: 'hearing', heard: 'kal ka' });
    ws.reply({ serverContent: { inputTranscription: { text: 'kal ka mausam' } } });
    ws.reply({
      serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: tone() } }] }, outputTranscription: { text: 'Kal' } },
    });
    expect(onLive).toHaveBeenNthCalledWith(1, { kind: 'turn', text: 'kal ka mausam' });
    expect(onLive).toHaveBeenNthCalledWith(2, { kind: 'said', text: 'Kal' });
    expect(s.state().phase).toBe('speaking');
    ws.reply({ serverContent: { turnComplete: true } });
    expect(onLive).toHaveBeenLastCalledWith({ kind: 'done' });
    await vi.waitFor(() => expect(s.state().phase).toBe('listening'), { timeout: 2000 });
  });

  it('stops playing at once when Google says it was talked over', async () => {
    const { s, ws, onLive } = await talk();
    ws.reply({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: tone() } }] } } });
    expect(s.state().phase).toBe('speaking');
    ws.reply({ serverContent: { interrupted: true } });
    expect(onLive).toHaveBeenLastCalledWith({ kind: 'interrupted' });
    expect(s.state().phase).not.toBe('speaking');
  });

  it('sends the microphone as 16 kHz PCM, and passes on what the app sends', async () => {
    const { s, ws } = await talk();
    await vi.waitFor(() => expect(ws.messages().some((m) => m.includes('"audio"'))).toBe(true), { timeout: 15_000, interval: 100 });
    expect(s.sendLive('{"clientContent":{}}')).toBe(true);
    expect(ws.messages()).toContain('{"clientContent":{}}');
  });
});
