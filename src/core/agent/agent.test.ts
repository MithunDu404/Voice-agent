import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, sse, toolCall, words } from '../../testing/fake-chat.ts';
import { VoiceAgent } from './agent.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('VoiceAgent', () => {
  it("runs the app's tools, then answers in words", async () => {
    const bodies = fakeServer([
      sse([words('Let me check. '), toolCall('get_weather', { city: 'Pune' })]),
      sse([words('It is 24 degrees in Pune.'), { usage: { cost: 0.0001 } }]),
    ]);
    const run = vi.fn(async ({ city }: { city: string }) => ({ city, tempC: 24 }));
    const agent = new VoiceAgent({
      system: 'You are a helpful assistant.',
      context: () => 'On screen: the home page.',
      tools: [
        {
          name: 'get_weather',
          description: 'Weather for a city',
          parameters: { type: 'object', properties: { city: { type: 'string' } } },
          run,
          label: (a) => `Checked the weather in ${a.city}`,
        },
      ],
    });
    await agent.ask('What is the weather in Pune?');

    expect(run).toHaveBeenCalledWith({ city: 'Pune' }, expect.objectContaining({ spoken: false }));
    const [user, answer] = agent.state().turns;
    expect(user).toMatchObject({ role: 'user', text: 'What is the weather in Pune?' });
    // Text written before the tool round stays.
    expect(answer.text).toBe('Let me check. It is 24 degrees in Pune.');
    expect(answer.steps).toMatchObject([{ tool: 'get_weather', label: 'Checked the weather in Pune', ok: true, status: 'done' }]);
    expect(answer.pending).toBe(false);
    expect(agent.state().busy).toBe(false);

    // The first request carried the system prompt, tool rules, context and the tool; the second the tool result.
    const first = bodies[0] as { messages: { role: string; content: string }[]; tools: { function: { name: string } }[] };
    expect(first.messages.map((m) => m.role)).toEqual(['system', 'system', 'system', 'user']);
    expect(first.messages[2].content).toBe('<page_context>On screen: the home page.</page_context>');
    expect(first.tools[0].function.name).toBe('get_weather');
    const second = bodies[1] as { messages: { role: string; content: string }[] };
    expect(second.messages.find((m) => m.role === 'tool')?.content).toBe('<tool_result>{"city":"Pune","tempC":24}</tool_result>');
  });

  it('reports a failing tool to the model instead of crashing', async () => {
    const bodies = fakeServer([sse([toolCall('boom', {})]), sse([words('Sorry, that did not work.')])]);
    const agent = new VoiceAgent({
      system: 's',
      tools: [
        {
          name: 'boom',
          description: 'fails',
          run: () => {
            throw new Error('no network');
          },
        },
      ],
    });
    await agent.ask('go');
    const answer = agent.state().turns[1];
    expect(answer.steps?.[0]).toMatchObject({ ok: false });
    expect((bodies[1] as { messages: { role: string; content: string }[] }).messages.find((m) => m.role === 'tool')?.content).toMatch(/no network/);
  });

  it('shows a plain error when the service refuses', async () => {
    fakeServer([new Response(JSON.stringify({ error: { message: 'nope' } }), { status: 401 })]);
    const agent = new VoiceAgent({ system: 's' });
    await agent.ask('hi');
    expect(agent.state().turns[1].error).toMatch(/did not accept the key/);
  });

  it('sends earlier turns as history', async () => {
    const bodies = fakeServer([sse([words('One.')]), sse([words('Two.')])]);
    const agent = new VoiceAgent({ system: 's' });
    await agent.ask('first');
    await agent.ask('second');
    const msgs = (bodies[1] as { messages: { role: string; content: string }[] }).messages;
    expect(msgs.slice(1).map((m) => `${m.role}:${m.content}`)).toEqual(['user:first', 'assistant:One.', 'user:second']);
  });
});

describe('speed settings', () => {
  it('asks OpenRouter for its fastest company and Deepgram for a 300 ms turn end by default', async () => {
    const { getConfig } = await import('../app/config.ts');
    // Fastest host, and never one that runs the model at 4 bits (garbled tool calls).
    expect(getConfig().chatRouting).toEqual({ sort: 'throughput', quantizations: ['fp8', 'fp16', 'bf16', 'fp32', 'unknown'] });
    expect(getConfig().endpointingMs).toBe(300);
  });
});
