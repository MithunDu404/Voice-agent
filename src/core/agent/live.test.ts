import { afterEach, describe, expect, it, vi } from 'vitest';
import { liveSetup, readLive, readLiveRequest } from '../providers/gemini-live.ts';
import { VoiceAgent } from './agent.ts';

afterEach(() => vi.restoreAllMocks());

/** An agent whose spoken conversation is a Gemini Live session; what it sends to Google is kept in `sent`. */
function liveAgent(tools: ConstructorParameters<typeof VoiceAgent>[0]['tools'] = []) {
  const agent = new VoiceAgent({ system: 'Be brief.', tools, context: () => 'On screen: a chart.' });
  const sent: unknown[] = [];
  vi.spyOn(agent.session, 'isLive').mockReturnValue(true);
  vi.spyOn(agent.session, 'sendLive').mockImplementation((m) => {
    sent.push(JSON.parse(m));
    return true;
  });
  const live = (e: Parameters<NonNullable<typeof agent.session.handlers.onLive>>[0]) => agent.session.handlers.onLive!(e);
  return { agent, sent, live };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('reading Gemini Live', () => {
  it('reads everything in one message, in the order to act on it', () => {
    const got = readLive(
      JSON.stringify({
        serverContent: {
          inputTranscription: { text: 'show sales' },
          modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAA=' } }] },
          outputTranscription: { text: 'Here' },
          turnComplete: true,
        },
        sessionResumptionUpdate: { resumable: true, newHandle: 'h1' },
      }),
    );
    expect(got.map((e) => e.kind)).toEqual(['heard', 'audio', 'said', 'done', 'handle']);
    expect(readLive(new TextEncoder().encode('{"toolCall":{"functionCalls":[{"id":"c1","name":"show_visual","args":{"kind":"bar_chart"}}]}}').buffer)).toEqual([
      { kind: 'tools', calls: [{ id: 'c1', name: 'show_visual', args: { kind: 'bar_chart' } }] },
    ]);
    expect(readLive('not json')).toEqual([]);
  });

  it('builds the setup from the page and the chosen voice, and keeps out what is not a tool', () => {
    const page = readLiveRequest({
      system: 'Be brief.',
      tools: [
        { name: 'show_visual', description: 'd' },
        { name: 'no spaces allowed', description: 'd' },
      ],
      handle: 'h1',
    })!;
    expect(page.tools.map((t) => t.name)).toEqual(['show_visual']);
    const s = liveSetup(page, { voice: 'Kore', language: 'hi-IN' });
    expect(s.generationConfig.speechConfig).toEqual({ voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } }, languageCode: 'hi-IN' });
    expect(s.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(s.sessionResumption).toEqual({ handle: 'h1' });
    expect(readLiveRequest({ system: 3, tools: [] })).toBeNull();
  });
});

describe('a Gemini Live conversation', () => {
  it('turns what it heard and said into the usual turns', () => {
    const { agent, live } = liveAgent();
    live({ kind: 'turn', text: 'how tall is everest' });
    live({ kind: 'said', text: ' About 8,849' });
    live({ kind: 'said', text: ' metres.' });
    expect(agent.state().busy).toBe(true);
    live({ kind: 'done' });
    const [q, a] = agent.state().turns;
    expect(q).toMatchObject({ role: 'user', text: 'how tall is everest', spoken: true });
    expect(a).toMatchObject({ role: 'assistant', text: 'About 8,849 metres.', pending: false });
    expect(agent.state().busy).toBe(false);
  });

  it('runs its tool calls here, shows them as steps, and sends the result back', async () => {
    const run = vi.fn(() => ({ shown: true, id: 'v1' }));
    const { agent, sent, live } = liveAgent([
      { name: 'show_visual', description: 'd', parameters: { type: 'object', properties: { kind: { type: 'string' } } }, run },
    ]);
    live({ kind: 'turn', text: 'chart my sales' });
    live({ kind: 'tools', calls: [{ id: 'c1', name: 'show_visual', args: { kind: 'bar_chart' } }] });
    await settle();
    expect(run).toHaveBeenCalledWith({ kind: 'bar_chart' }, expect.objectContaining({ spoken: true, callId: 'c1' }));
    expect(agent.state().turns[1].steps?.[0]).toMatchObject({ tool: 'show_visual', status: 'done' });
    expect(sent).toEqual([
      { toolResponse: { functionResponses: [{ id: 'c1', name: 'show_visual', response: { result: '{"shown":true,"id":"v1"}', scheduling: 'WHEN_IDLE' } }] } },
    ]);
  });

  it('carries on in the same answer when Google speaks again after a tool, instead of starting one with no question', () => {
    const { agent, live } = liveAgent();
    live({ kind: 'turn', text: 'chart my sales' });
    live({ kind: 'said', text: 'Here it is.' });
    live({ kind: 'done' });
    live({ kind: 'turn', text: '' });
    live({ kind: 'said', text: ' Sales rose.' });
    live({ kind: 'done' });
    expect(agent.state().turns.map((t) => t.text)).toEqual(['chart my sales', 'Here it is.\n\nSales rose.']);
  });

  it('keeps one answer when Google ends its turn at the tool call, before the tool is done, and then speaks', async () => {
    let finish!: (v: string) => void;
    const run = vi.fn(() => new Promise<string>((r) => (finish = r)));
    const { agent, sent, live } = liveAgent([{ name: 'show_visual', description: 'd', run }]);
    live({ kind: 'turn', text: 'show me a bar chart' });
    live({ kind: 'tools', calls: [{ id: 'c1', name: 'show_visual', args: {} }] });
    live({ kind: 'done' });
    await settle();
    finish('shown');
    await settle();
    expect(sent.filter((m) => 'toolResponse' in (m as object))).toHaveLength(1);
    live({ kind: 'turn', text: '' });
    live({ kind: 'said', text: 'Here is the chart.' });
    live({ kind: 'done' });
    const turns = agent.state().turns;
    expect(turns.map((t) => [t.role, t.text])).toEqual([
      ['user', 'show me a bar chart'],
      ['assistant', 'Here is the chart.'],
    ]);
    expect(turns[1].steps?.[0]).toMatchObject({ tool: 'show_visual', status: 'done' });
    expect(agent.state().busy).toBe(false);
  });

  it('runs an action that needs a yes only after the next turn, never from the same answer', async () => {
    const run = vi.fn(() => 'deleted');
    const { agent, live } = liveAgent([{ name: 'delete_chat', description: 'd', confirm: () => 'Delete the chat?', run }]);
    live({ kind: 'turn', text: 'delete this chat' });
    live({ kind: 'tools', calls: [{ id: 'c1', name: 'delete_chat', args: {} }] });
    await settle();
    // The model calls it again in the same answer: still not approved.
    live({ kind: 'tools', calls: [{ id: 'c2', name: 'delete_chat', args: {} }] });
    await settle();
    expect(run).not.toHaveBeenCalled();
    expect(agent.state().confirm?.question).toBe('Delete the chat?');
    live({ kind: 'done' });
    live({ kind: 'turn', text: 'yes' });
    live({ kind: 'tools', calls: [{ id: 'c3', name: 'delete_chat', args: {} }] });
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('keeps the yes/no open while Google asks it aloud after the tool turn, and a yes runs it', async () => {
    const run = vi.fn(() => 'added');
    const { agent, live } = liveAgent([
      { name: 'add_entries', description: 'd', parameters: { type: 'object', properties: { what: { type: 'string' } } }, confirm: () => 'Add it?', run },
    ]);
    live({ kind: 'turn', text: 'add 50 rupees for juice' });
    live({ kind: 'tools', calls: [{ id: 'c1', name: 'add_entries', args: { what: 'juice' } }] });
    live({ kind: 'done' });
    await settle();
    live({ kind: 'turn', text: '' });
    live({ kind: 'said', text: 'Shall I add it?' });
    live({ kind: 'done' });
    expect(agent.state().confirm?.question).toBe('Add it?');
    expect(agent.state().turns[1].steps?.[0]).toMatchObject({ status: 'waiting' });
    live({ kind: 'turn', text: 'yes' });
    live({ kind: 'tools', calls: [{ id: 'c2', name: 'add_entries', args: { what: 'Juice' } }] });
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    expect(agent.state().turns[1].steps?.[0]).toMatchObject({ status: 'done' });
  });

  it('puts what it says after a tool in a paragraph of its own', async () => {
    const { agent, live } = liveAgent([{ name: 'add_entries', description: 'd', run: () => 'added' }]);
    live({ kind: 'turn', text: 'add two' });
    live({ kind: 'said', text: 'Sending them' });
    live({ kind: 'said', text: ' now.' });
    live({ kind: 'tools', calls: [{ id: 'c1', name: 'add_entries', args: {} }] });
    live({ kind: 'done' });
    await settle();
    live({ kind: 'turn', text: '' });
    live({ kind: 'said', text: 'Both were' });
    live({ kind: 'said', text: ' added.' });
    expect(agent.state().turns[1].text).toBe('Sending them now.\n\nBoth were added.');
  });

  it('stops a tool Google takes back and sends it no answer', async () => {
    let signal!: AbortSignal;
    const run = vi.fn((_a: unknown, ctx: { signal: AbortSignal }) => {
      signal = ctx.signal;
      return new Promise<string>((r) => setTimeout(() => r('late'), 5));
    });
    const { sent, live } = liveAgent([{ name: 'look_up', description: 'd', run }]);
    live({ kind: 'turn', text: 'look it up' });
    live({ kind: 'tools', calls: [{ id: 'c1', name: 'look_up', args: {} }] });
    await settle();
    live({ kind: 'cancelled', ids: ['c1'] });
    expect(signal.aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(sent.filter((m) => 'toolResponse' in (m as object))).toHaveLength(0);
  });

  it('sends a typed question and a changed page to the session, and the answer joins the typed question', async () => {
    const { agent, sent, live } = liveAgent();
    agent.session.handlers.onLive!({ kind: 'done' });
    await agent.ask('and in 2020?');
    expect(sent.at(-1)).toEqual({ clientContent: { turns: [{ role: 'user', parts: [{ text: 'and in 2020?' }] }], turnComplete: true } });
    expect(JSON.stringify(sent[0])).toContain('page_context');
    live({ kind: 'turn', text: '' });
    live({ kind: 'said', text: 'In 2020, 12.' });
    live({ kind: 'done' });
    expect(agent.state().turns.map((t) => [t.role, t.text])).toEqual([
      ['user', 'and in 2020?'],
      ['assistant', 'In 2020, 12.'],
    ]);
  });
});
