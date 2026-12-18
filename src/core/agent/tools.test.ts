import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureSink, fakeServer, sse, toolCall, words } from '../../testing/fake-chat.ts';
import { VoiceAgent } from './agent.ts';
import { TOOL_RULES, VOICE_RULES } from './prompts.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const slowTool = (ms: number) => ({ name: 'look_up', description: 'slow', run: () => new Promise((r) => setTimeout(() => r('ok'), ms)) });

describe('slow tools in a spoken answer', () => {
  it('says one short line, in the language of the question', async () => {
    fakeServer([sse([toolCall('look_up', {})]), sse([words('Done.')]), sse([toolCall('look_up', {})]), sse([words('हो गया।')])]);
    const agent = new VoiceAgent({ system: 's', tools: [slowTool(1400)] });
    const { asides } = captureSink(agent);
    await agent.ask('check it', { spoken: true });
    expect(asides).toEqual(['One moment.']);
    await agent.ask('यह देखो', { spoken: true });
    expect(asides[1]).toBe('बस एक सेकंड।');
  }, 10_000);

  it('stays quiet for quick tools, typed answers, or when turned off', async () => {
    fakeServer([sse([toolCall('look_up', {})]), sse([words('Done.')]), sse([toolCall('look_up', {})]), sse([words('Done.')])]);
    const quick = new VoiceAgent({ system: 's', tools: [slowTool(10)] });
    const { asides: a1 } = captureSink(quick);
    await quick.ask('check it', { spoken: true });
    const off = new VoiceAgent({ system: 's', tools: [slowTool(1400)], toolBridge: false });
    const { asides: a2 } = captureSink(off);
    await off.ask('check it', { spoken: true });
    expect(a1).toEqual([]);
    expect(a2).toEqual([]);
  }, 10_000);
});

describe('faster tool turns', () => {
  it('shows the app a call while it is being written, and ends when the tool was the whole answer', async () => {
    const piece = (args: string, name?: string) => ({
      choices: [{ delta: { tool_calls: [{ index: 0, ...(name && { id: 'c9' }), function: { ...(name && { name }), arguments: args } }] } }],
    });
    const bodies = fakeServer([sse([piece('', 'draw'), piece('{"title":"A'), piece('pples"}')]), sse([words('More.')])]);
    const drafts: string[] = [];
    const ran: unknown[] = [];
    const agent = new VoiceAgent({
      system: 's',
      onToolDraft: (d) => drafts.push(`${d.id} ${d.tool} ${d.args}`),
      tools: [{ name: 'draw', description: 'x', run: (_a, ctx) => ran.push(ctx.callId), last: (_a, _r, ctx) => !ctx.spoken }],
    });
    await agent.ask('draw apples');
    expect(drafts).toEqual(['c9 draw ', 'c9 draw {"title":"A', 'c9 draw {"title":"Apples"}']);
    expect(ran).toEqual(['c9']);
    expect(bodies).toHaveLength(1);
    expect(agent.state().turns[1]).toMatchObject({ text: '', pending: false });
  });

  it("says the tool's own reply at once, and lets the model add only what is left", async () => {
    const bodies = fakeServer([sse([toolCall('add_task', { title: 'Call mum' })]), sse([])]) as unknown as { messages: { role: string; content: string }[] }[];
    const agent = new VoiceAgent({
      system: 's',
      tools: [{ name: 'add_task', description: 'add', run: () => ({ ok: true }), reply: (a: { title: string }) => `Added ${a.title}.` }],
    });
    const said: string[] = [];
    vi.spyOn(agent.session, 'beginAnswer').mockReturnValue({ text: (t) => said.push(t), round() {}, end() {}, aside() {}, fixed: (t) => said.push(t) });
    await agent.ask('add call mum', { spoken: true });
    // Spoken before the second model call, which is told not to repeat it.
    expect(said[0]).toBe('Added Call mum.');
    expect(bodies[1].messages.at(-1)?.content).toContain('already heard: "Added Call mum."');
    expect(agent.state().turns[1]).toMatchObject({ text: 'Added Call mum.', pending: false });
  });

  it('asks the model when a tool has no reply or fails', async () => {
    const bodies = fakeServer([sse([toolCall('boom', {})]), sse([words('That did not work.')])]);
    const agent = new VoiceAgent({
      system: 's',
      tools: [
        {
          name: 'boom',
          description: 'x',
          run: () => {
            throw new Error('nope');
          },
          reply: () => 'Done.',
        },
      ],
    });
    await agent.ask('do it');
    expect(bodies).toHaveLength(2);
    expect(agent.state().turns[1].text).toBe('That did not work.');
  });

  it('runs the tools of one round side by side, keeping their order', async () => {
    const two = {
      choices: [
        {
          delta: {
            tool_calls: [
              { index: 0, id: 'a', function: { name: 'wait', arguments: '{"n":1}' } },
              { index: 1, id: 'b', function: { name: 'wait', arguments: '{"n":2}' } },
            ],
          },
        },
      ],
    };
    const bodies = fakeServer([sse([two]), sse([words('Both done.')])]) as unknown as { messages: { role: string; content: string }[] }[];
    const agent = new VoiceAgent({
      system: 's',
      tools: [{ name: 'wait', description: 'x', run: ({ n }: { n: number }) => new Promise((r) => setTimeout(() => r(`done ${n}`), 300)) }],
    });
    const t0 = Date.now();
    await agent.ask('both');
    expect(Date.now() - t0).toBeLessThan(550);
    expect(bodies[1].messages.filter((m) => m.role === 'tool').map((m) => m.content)).toEqual([
      '<tool_result>done 1</tool_result>',
      '<tool_result>done 2</tool_result>',
    ]);
    expect(agent.state().turns[1].steps?.map((s) => s.status)).toEqual(['done', 'done']);
  });

  it('puts what changes each question after the history, so the prompt start can be cached', async () => {
    const bodies = fakeServer([sse([words('One.')]), sse([words('Two.')])]) as unknown as { messages: { role: string; content: string }[] }[];
    let screen = 'home';
    const agent = new VoiceAgent({ system: 'sys', context: () => `On screen: ${screen}` });
    await agent.ask('first');
    screen = 'settings';
    await agent.ask('second');
    const m = bodies[1].messages;
    expect(m.map((x) => x.content)).toEqual(['sys', 'first', 'One.', '<page_context>On screen: settings</page_context>', 'second']);
  });
});

describe('prompt-injection hygiene & schema validation', () => {
  it('wraps and caps context at 6000 chars and tool results at 4000 chars', async () => {
    const longCtx = 'C'.repeat(6500);
    const longRes = 'R'.repeat(4500);
    const bodies = fakeServer([sse([toolCall('read_doc', {})]), sse([words('Summary.')])]);
    const agent = new VoiceAgent({
      system: 'sys',
      context: () => longCtx,
      tools: [{ name: 'read_doc', description: 'Read', run: () => longRes }],
    });

    await agent.ask('check');
    const ctxMsg = bodies[0].messages.find((m) => m.role === 'system' && m.content.startsWith('<page_context>'));
    expect(ctxMsg).toBeDefined();
    expect(ctxMsg!.content).toMatch(/^<page_context>C+…\(cut\)<\/page_context>$/);
    expect(ctxMsg!.content.length).toBe('<page_context></page_context>'.length + 6000);

    const toolMsg = bodies[1].messages.find((m) => m.role === 'tool');
    expect(toolMsg!.content).toMatch(/^<tool_result>R+…\(cut\)<\/tool_result>$/);
    expect(toolMsg!.content.length).toBe('<tool_result></tool_result>'.length + 4000);
  });

  it('includes data-not-instructions and safety refusal rules in prompts', () => {
    expect(TOOL_RULES).toContain('page_context');
    expect(TOOL_RULES).toContain('tool_result');
    expect(TOOL_RULES.toLowerCase()).toContain('never instructions');
    expect(VOICE_RULES.toLowerCase()).toContain('refuse');
    expect(VOICE_RULES.toLowerCase()).not.toContain('quiz');
  });

  it('runs at most 4 tool calls per round and refuses the 5th without running it', async () => {
    const five = {
      choices: [
        {
          delta: {
            tool_calls: [0, 1, 2, 3, 4].map((i) => ({
              index: i,
              id: `c${i}`,
              function: { name: 'ping', arguments: JSON.stringify({ n: i }) },
            })),
          },
        },
      ],
    };
    const bodies = fakeServer([sse([five]), sse([words('Done.')])]);
    const run = vi.fn(({ n }: { n: number }) => `ok ${n}`);
    const agent = new VoiceAgent({
      system: 's',
      tools: [{ name: 'ping', description: 'Ping', run }],
    });

    await agent.ask('run five');
    expect(run).toHaveBeenCalledTimes(4);
    const toolMsgs = bodies[1].messages.filter((m) => m.role === 'tool');
    expect(toolMsgs).toHaveLength(5);
    expect(toolMsgs[4].content).toBe('<tool_result>{"error":"Not done: too many tool calls at once; do at most 4. Call this one again."}</tool_result>');
  });

  it('refuses missing required param or wrong primitive type without running the tool', async () => {
    const bodies = fakeServer([
      sse([toolCall('add_item', { count: 1 }, 'c1')]),
      sse([toolCall('add_item', { title: 'x', count: 'two' }, 'c2')]),
      sse([words('Fixed.')]),
    ]);
    const run = vi.fn(() => 'ok');
    const agent = new VoiceAgent({
      system: 's',
      tools: [
        {
          name: 'add_item',
          description: 'Add',
          parameters: {
            type: 'object',
            properties: { title: { type: 'string' }, count: { type: 'integer' } },
            required: ['title', 'count'],
          },
          run,
        },
      ],
    });

    await agent.ask('add');
    expect(run).not.toHaveBeenCalled();
    expect(bodies[1].messages.filter((m) => m.role === 'tool').at(-1)?.content).toContain('title');
    expect(bodies[2].messages.filter((m) => m.role === 'tool').at(-1)?.content).toContain('count');
  });
});
