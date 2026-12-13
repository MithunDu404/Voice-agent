import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureSink, fakeServer, sse, toolCall, words } from '../../testing/fake-chat.ts';
import { VoiceAgent } from './agent.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('limits and throttling', () => {
  it('caps undos at 20 entries by dropping the oldest', async () => {
    const answers = Array.from({ length: 22 }, () => [sse([toolCall('do_it', {})]), sse([words('Ok.')])]).flat();
    fakeServer(answers);
    const undone: number[] = [];
    let n = 0;
    const agent = new VoiceAgent({
      system: 's',
      tools: [
        {
          name: 'do_it',
          description: 'Do',
          run: () => ++n,
          undo: (_a, r: number) => undone.push(r),
        },
      ],
    });

    for (let i = 0; i < 22; i++) await agent.ask(`step ${i}`);
    const stepIds = agent
      .state()
      .turns.flatMap((t) => t.steps ?? [])
      .map((s) => s.id);
    expect(stepIds).toHaveLength(22);

    // Oldest 2 were dropped; 3rd (index 2) and last (index 21) remain undoable.
    await agent.undo(stepIds[0]);
    await agent.undo(stepIds[1]);
    expect(undone).toEqual([]);

    await agent.undo(stepIds[2]);
    await agent.undo(stepIds[21]);
    expect(undone).toEqual([3, 22]);
  });

  it('caps ask input at 1200 characters', async () => {
    const bodies = fakeServer([sse([words('Ok.')])]);
    const agent = new VoiceAgent({ system: 's' });
    await agent.ask('a'.repeat(1500));
    expect(agent.state().turns[0].text).toHaveLength(1200);
    expect(bodies[0].messages.at(-1)?.content).toHaveLength(1200);
  });

  it('throttles streamed state updates to 50 ms while keeping sink immediate and applying final text', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).endsWith('/status')) return new Response(JSON.stringify({ chat: true, stt: true, tts: true }));
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(ctrl) {
          const push = (t: string) => ctrl.enqueue(enc.encode(`data: ${JSON.stringify(words(t))}\n\n`));
          push('one ');
          setTimeout(() => push('two '), 10);
          setTimeout(() => push('three '), 20);
          setTimeout(() => push('four'), 30);
          setTimeout(() => {
            ctrl.enqueue(enc.encode('data: [DONE]\n\n'));
            ctrl.close();
          }, 35);
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });

    const agent = new VoiceAgent({ system: 's' });
    const { streamed } = captureSink(agent);
    const updates: string[] = [];
    agent.subscribe(() => {
      const text = agent.state().turns.at(-1)?.text ?? '';
      if (text && updates.at(-1) !== text) updates.push(text);
    });

    const p = agent.ask('stream test', { spoken: true });
    await vi.runAllTimersAsync();
    await p;

    expect(streamed).toEqual(['one ', 'one two ', 'one two three ', 'one two three four']);
    expect(updates).toEqual(['one', 'one two three four']);
    expect(agent.state().turns.at(-1)?.text).toBe('one two three four');
  });
});
