import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket } from '../../testing/fake-socket.ts';
import { updateSettings } from '../app/settings.ts';
import { Listener, type ListenerEvents } from './listener.ts';

/*
 * Runs in Chromium. The microphone is a generated file (e2e/fake-mic.ts): quiet, a second and a half of a
 * voice-like sound, then quiet again, looped. Deepgram is a FakeSocket, so nothing leaves the machine.
 */

const results = (transcript: string, extra: { is_final?: boolean; speech_final?: boolean } = {}) => ({
  type: 'Results',
  is_final: true,
  speech_final: false,
  channel: { alternatives: [{ transcript }] },
  ...extra,
});

const running: Listener[] = [];

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/status')) return Response.json({ chat: true, stt: true, tts: true, models: ['*'] });
      if (url.endsWith('/stt-token')) return Response.json({ token: 'short-lived' });
      return new Response('not found', { status: 404 });
    }),
  );
});

afterEach(() => {
  for (const l of running.splice(0)) l.stop();
  updateSettings({ sttModel: 'nova-3-multi', turnWait: 'balanced', keyterms: true });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function listen(keyterms: string[] = []) {
  const events = { onHearing: vi.fn(), onTurn: vi.fn(), onOpen: vi.fn(), onError: vi.fn(), onReconnecting: vi.fn() } satisfies ListenerEvents;
  const l = new Listener(events, keyterms);
  running.push(l);
  await l.start();
  await vi.waitFor(() => expect(events.onOpen).toHaveBeenCalled());
  return { l, events, ws: FakeSocket.all.at(-1)! };
}

describe('Listener in a real browser', () => {
  it('opens Deepgram with a short-lived token, the kit settings and the key terms', async () => {
    const { ws, events } = await listen(['Kanban']);
    const url = new URL(ws.url);
    expect(url.origin + url.pathname).toBe('wss://api.deepgram.com/v1/listen');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      model: 'nova-3',
      language: 'multi',
      encoding: 'linear16',
      sample_rate: '16000',
      endpointing: '300',
      keyterm: 'Kanban',
    });
    expect(ws.protocols).toEqual(['bearer', 'short-lived']);
    // A tenth of a second of silence first, so Deepgram accepts KeepAlive messages.
    expect(ws.audio()[0].byteLength).toBe(3200);
    expect(events.onError).not.toHaveBeenCalled();
  });

  it('sends the speech as 16 kHz, 40 ms frames, then finalizes when the room goes quiet', async () => {
    const { ws } = await listen();
    await vi.waitFor(() => expect(ws.messages()).toContain(JSON.stringify({ type: 'Finalize' })), { timeout: 15_000, interval: 100 });
    const frames = ws.audio().slice(1);
    expect(frames.length).toBeGreaterThan(10);
    for (const f of frames) expect(f.byteLength).toBe(1280);
    const loudest = Math.max(...frames.map((f) => Math.max(...new Int16Array(f).map(Math.abs))));
    expect(loudest).toBeGreaterThan(1000);
    // The quiet after the speech is not sent: a quiet room costs nothing.
    const sent = ws.audio().length;
    await new Promise((r) => setTimeout(r, 700));
    expect(ws.audio().length).toBe(sent);
  });

  it('shows words as they come and ends the turn on speech_final', async () => {
    const { ws, events } = await listen();
    ws.reply(results('add a task', { is_final: false }));
    expect(events.onHearing).toHaveBeenLastCalledWith('add a task');
    ws.reply(results('add a task call mum', { speech_final: true }));
    expect(events.onTurn).toHaveBeenCalledWith('add a task call mum');
  });

  it('ends a turn after a short silence when Deepgram marks no end', async () => {
    const { ws, events } = await listen();
    ws.reply(results('what is left,'));
    expect(events.onTurn).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(events.onTurn).toHaveBeenCalledWith('what is left,'), { timeout: 2000 });
  });

  it('ignores words that arrive while muted', async () => {
    const { l, ws, events } = await listen();
    l.setMuted(true);
    ws.reply(results('do not hear this', { speech_final: true }));
    expect(events.onTurn).not.toHaveBeenCalled();
    expect(l.sending()).toBe(false);
  });

  it('closes the connection and lets the microphone go on stop', async () => {
    const { l, ws } = await listen();
    const stopTrack = vi.spyOn(MediaStreamTrack.prototype, 'stop');
    l.stop();
    expect(ws.messages()).toContain(JSON.stringify({ type: 'CloseStream' }));
    expect(ws.readyState).toBe(FakeSocket.CLOSED);
    expect(stopTrack).toHaveBeenCalled();
    expect(l.sending()).toBe(false);
  });
});

const turnInfo = (event: string, transcript: string) => ({ type: 'TurnInfo', event, turn_index: 0, transcript });

describe('Listener with Flux', () => {
  beforeEach(() => updateSettings({ sttModel: 'flux-multi', turnWait: 'patient' }));

  it('opens /v2/listen with the Flux model, its turn settings and language hints', async () => {
    const { ws } = await listen(['Kanban']);
    const url = new URL(ws.url);
    expect(url.origin + url.pathname).toBe('wss://api.deepgram.com/v2/listen');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      model: 'flux-general-multi',
      eot_threshold: '0.85',
      eot_timeout_ms: '8000',
      keyterm: 'Kanban',
    });
    expect(url.searchParams.getAll('language_hint')).toEqual(['en', 'hi']);
    expect(ws.protocols).toEqual(['bearer', 'short-lived']);
  });

  it('sends the speech but never Finalize or KeepAlive, which Flux refuses by closing', async () => {
    const { ws } = await listen();
    // The voice in the fake microphone comes and goes: wait for the speech, then for the quiet after it.
    await vi.waitFor(() => expect(ws.audio().length).toBeGreaterThan(20), { timeout: 15_000, interval: 100 });
    const quietFrom = ws.audio().length;
    await vi.waitFor(
      async () => {
        const before = ws.audio().length;
        await new Promise((r) => setTimeout(r, 500));
        expect(ws.audio().length).toBe(before);
      },
      { timeout: 15_000, interval: 100 },
    );
    expect(ws.audio().length).toBeGreaterThanOrEqual(quietFrom);
    for (const m of ws.messages()) expect(JSON.parse(m).type).not.toMatch(/^(Finalize|KeepAlive)$/);
    // No tenth of a second of silence first: Flux needs no audio to accept keep-alives.
    expect(ws.audio()[0].byteLength).toBe(1280);
  });

  it('shows the turn as Flux updates it and ends it on EndOfTurn', async () => {
    const { ws, events } = await listen();
    ws.reply(turnInfo('StartOfTurn', 'kal'));
    ws.reply(turnInfo('Update', 'kal ka meeting'));
    expect(events.onHearing).toHaveBeenLastCalledWith('kal ka meeting');
    // Flux's words are not final before the end of the turn, so no quiet timer ends it early.
    await new Promise((r) => setTimeout(r, 1700));
    expect(events.onTurn).not.toHaveBeenCalled();
    ws.reply(turnInfo('EndOfTurn', 'kal ka meeting cancel karo'));
    expect(events.onTurn).toHaveBeenCalledWith('kal ka meeting cancel karo');
  });

  it('ends the turn at once with ForceEndTurn when push-to-talk is let go', async () => {
    const { l, ws, events } = await listen();
    ws.reply(turnInfo('Update', 'add milk'));
    l.hold(false);
    expect(ws.messages()).toContain(JSON.stringify({ type: 'ForceEndTurn' }));
    ws.reply(turnInfo('EndOfTurn', 'add milk'));
    expect(events.onTurn).toHaveBeenCalledWith('add milk');
  });
});

const ticket = { provider: 'gemini', token: 'one-use', url: 'wss://gemini.example/ws', setup: { model: 'models/gemini-transcribe-live-1' } };

describe('Listener with Gemini Transcribe Live', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/status')) return Response.json({ chat: true, stt: true, tts: true, models: ['*'] });
        if (url.endsWith('/stt-token')) return Response.json(ticket);
        return new Response('not found', { status: 404 });
      }),
    );
  });

  async function geminiListen(keyterms: string[] = []) {
    const events = { onHearing: vi.fn(), onTurn: vi.fn(), onOpen: vi.fn(), onError: vi.fn(), onReconnecting: vi.fn() } satisfies ListenerEvents;
    const l = new Listener(events, keyterms);
    running.push(l);
    await l.start();
    const ws = await vi.waitFor(() => FakeSocket.all.at(-1)!);
    await vi.waitFor(() => expect(ws.messages()[0]).toBe(JSON.stringify({ setup: ticket.setup })));
    expect(events.onOpen).not.toHaveBeenCalled();
    ws.reply({ setupComplete: {} });
    expect(events.onOpen).toHaveBeenCalled();
    return { l, events, ws };
  }

  it('opens with the one-use token and the setup the server wrote, and sends the key terms for it', async () => {
    const { ws } = await geminiListen(['Kanban']);
    expect(ws.url).toBe('wss://gemini.example/ws?access_token=one-use');
    const asked = vi.mocked(fetch).mock.calls.find(([u]) => String(u).endsWith('/stt-token'))!;
    expect(JSON.parse(String((asked[1] as RequestInit).body))).toEqual({ keyterms: ['Kanban'] });
  });

  it('sends the speech as base64 16 kHz PCM, then marks the end of the audio when the room goes quiet', async () => {
    const { ws } = await geminiListen();
    const end = JSON.stringify({ realtimeInput: { audioStreamEnd: true } });
    await vi.waitFor(() => expect(ws.messages()).toContain(end), { timeout: 15_000, interval: 100 });
    const audio = ws
      .messages()
      .filter((m) => m.includes('"audio"'))
      .map((m) => JSON.parse(m).realtimeInput.audio);
    expect(audio.length).toBeGreaterThan(10);
    expect(audio[0].mimeType).toBe('audio/pcm;rate=16000');
    expect(atob(audio[0].data).length).toBe(1280);
    expect(ws.audio()).toEqual([]);
  });

  it('shows interim words, keeps each final stretch, and ends the turn after a short silence', async () => {
    const { ws, events } = await geminiListen();
    ws.reply({ serverContent: { interimInputTranscription: { text: 'kal ka' } } });
    expect(events.onHearing).toHaveBeenLastCalledWith('kal ka');
    ws.reply({ serverContent: { inputTranscription: { text: 'kal ka meeting' } } });
    ws.reply({ serverContent: { inputTranscription: { text: 'cancel karo' } } });
    expect(events.onHearing).toHaveBeenLastCalledWith('kal ka meeting cancel karo');
    expect(events.onTurn).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(events.onTurn).toHaveBeenCalledWith('kal ka meeting cancel karo'), { timeout: 2000 });
  });

  it('opens a new session when Google says it is leaving, quietly, once no words are waiting', async () => {
    const { ws, events } = await geminiListen();
    ws.reply({ serverContent: { interimInputTranscription: { text: 'add milk' } } });
    ws.reply({ goAway: { timeLeft: '5s' } });
    expect(ws.readyState).toBe(FakeSocket.OPEN);
    ws.reply({ serverContent: { inputTranscription: { text: 'add milk' } } });
    await vi.waitFor(() => expect(events.onTurn).toHaveBeenCalledWith('add milk'), { timeout: 2000 });
    expect(ws.readyState).toBe(FakeSocket.CLOSED);
    await vi.waitFor(() => expect(FakeSocket.all.at(-1)).not.toBe(ws));
    expect(events.onReconnecting).not.toHaveBeenCalled();
  });

  it('sends no Deepgram CloseStream on stop', async () => {
    const { l, ws } = await geminiListen();
    l.stop();
    expect(ws.messages().some((m) => m.includes('CloseStream'))).toBe(false);
    expect(ws.readyState).toBe(FakeSocket.CLOSED);
  });
});

describe('Listener options', () => {
  it('uses the chosen Nova-3 language and wait, and leaves key terms out when they are off', async () => {
    updateSettings({ sttModel: 'nova-3', sttLanguage: 'en-IN', turnWait: 'quick', keyterms: false });
    const { ws } = await listen(['Kanban']);
    const q = new URL(ws.url).searchParams;
    expect(Object.fromEntries(q)).toMatchObject({ model: 'nova-3', language: 'en-IN', endpointing: '200' });
    expect(q.has('keyterm')).toBe(false);
  });
});
