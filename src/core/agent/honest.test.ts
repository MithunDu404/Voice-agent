import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ChatBody, fakeServer, sse, toolCall, words } from '../../testing/fake-chat.ts';
import { VoiceAgent } from './agent.ts';
import { plainAnswer } from './plain-answer.ts';
import { tidyArgs } from './tool-args.ts';
import type { AgentOptions, AgentTool } from './types.ts';

afterEach(() => void vi.restoreAllMocks());

const calls = (...list: [string, object, string][]) => ({
  choices: [{ delta: { tool_calls: list.map(([name, args, id], index) => ({ index, id, function: { name, arguments: JSON.stringify(args) } })) } }],
});
/** An app with one thing to look up and one that saves. `saved` is the truth. */
function shop(options: Partial<AgentOptions> = {}, ask = true) {
  const saved: string[] = [];
  const add: AgentTool<{ what: string }, string> = {
    name: 'add',
    description: 'Adds',
    parameters: { type: 'object', properties: { what: { type: 'string' } }, required: ['what'] },
    changes: true,
    recall: true,
    ...(ask ? { confirm: (a) => `Add ${a.what}?` } : {}),
    label: (a) => `Add ${a.what}`,
    detail: (_a, r) => r,
    run: async ({ what }) => {
      await new Promise((r) => setTimeout(r, what === 'slow' ? 20 : 1));
      if (what === 'bad') throw new Error('refused');
      saved.push(what);
      return `saved ${what} as e${saved.length}`;
    },
  };
  const count: AgentTool = { name: 'count', description: 'Counts', run: () => `${saved.length} saved` };
  const agent = new VoiceAgent({ system: 's', tools: [add as AgentTool<any>, count], confirmInWords: false, plainYes: true, ...options });
  return { agent, saved };
}
const sent = (b: ChatBody) => JSON.stringify(b.messages);

describe('what is said and what was done agree', () => {
  it('a typed yes runs what was asked about, whatever the model would have said', async () => {
    const bodies = fakeServer([sse([toolCall('add', { what: 'tea' })]), sse([words('Tea is in.')])]);
    const { agent, saved } = shop();
    await agent.ask('add tea');
    expect(bodies).toHaveLength(1); // the screen asks: no second call just to word the question
    expect(saved).toEqual([]);
    await agent.ask('haan kar do');
    expect(saved).toEqual(['tea']);
    expect(agent.state().turns.map((t) => t.text)).toEqual(['add tea', '', 'haan kar do', 'Tea is in.']);
    expect(bodies[1].messages.filter((m) => m.role === 'tool').map((m) => m.content)).toEqual(['<tool_result>saved tea as e1</tool_result>']);
  });

  it('a typed no does nothing and needs no model', async () => {
    const bodies = fakeServer([sse([toolCall('add', { what: 'tea' })])]);
    const { agent, saved } = shop();
    await agent.ask('add tea');
    await agent.ask('no');
    expect([saved, bodies.length, agent.state().confirm]).toEqual([[], 1, null]);
    expect(agent.state().turns[1].steps?.[0]).toMatchObject({ status: 'failed', label: 'Cancelled: Add tea?' });
  });

  it('a yes with more in it goes to the model, and counts once', async () => {
    fakeServer([
      sse([toolCall('add', { what: 'tea' })]),
      sse([calls(['add', { what: 'Tea' }, 'a'], ['add', { what: 'bun' }, 'b'])]),
      sse([toolCall('add', { what: 'bun' }, 'c')]),
    ]);
    const { agent, saved } = shop();
    await agent.ask('add tea');
    await agent.ask('yes, and a bun as well');
    expect(saved).toEqual(['Tea']);
    expect(agent.state().confirm).toMatchObject({ question: 'Add bun?' });
  });

  it('several actions of one round wait together, and one yes does them all in order', async () => {
    const bodies = fakeServer([
      sse([calls(['add', { what: 'slow' }, 'a'], ['add', { what: 'bad' }, 'b'], ['add', { what: 'egg' }, 'c'])]),
      sse([words('Two of three.')]),
    ]);
    const { agent, saved } = shop();
    await agent.ask('add three');
    expect(agent.state().confirm?.all.map((a) => a.question)).toEqual(['Add slow?', 'Add bad?', 'Add egg?']);
    await agent.answerConfirm(true);
    expect(saved).toEqual(['slow', 'egg']);
    expect(
      agent
        .state()
        .turns.at(-1)
        ?.steps?.map((s) => s.status),
    ).toEqual(['done', 'failed', 'done']);
    expect(sent(bodies[1])).toContain('add did not work: The tool failed: refused');
  });

  it('the same change called again in a later round is not made twice; twice in one round is', async () => {
    const bodies = fakeServer([
      sse([calls(['add', { what: 'tea' }, 'a'], ['add', { what: 'tea' }, 'b'])]),
      sse([toolCall('add', { what: 'tea' }, 'c')]),
      sse([words('Two teas.')]),
    ]);
    const { agent, saved } = shop({}, false);
    await agent.ask('two teas');
    expect(saved).toEqual(['tea', 'tea']);
    expect(sent(bodies[2])).toContain('Already done');
    expect(agent.state().turns.at(-1)?.steps).toHaveLength(2);
  });

  it('a yes followed by the same call does not ask or run again', async () => {
    fakeServer([sse([toolCall('add', { what: 'tea' })]), sse([toolCall('add', { what: 'tea' }, 'again')]), sse([words('Done.')])]);
    const { agent, saved } = shop();
    await agent.ask('tea');
    await agent.answerConfirm(true);
    expect([saved, agent.state().confirm]).toEqual([['tea'], null]);
  });

  it('what comes after a change in one round sees it done', async () => {
    const bodies = fakeServer([sse([calls(['add', { what: 'slow' }, 'a'], ['count', {}, 'b'])]), sse([words('One.')])]);
    await shop({}, false).agent.ask('add and count');
    expect(sent(bodies[1])).toContain('1 saved');
  });

  it('later questions carry the calls and results, even of an answer that broke off', async () => {
    const bodies = fakeServer([
      sse([toolCall('add', { what: 'tea' })]),
      new Response('{"error":{"message":"down"}}', { status: 500 }),
      sse([words('It is there.')]),
    ]);
    const { agent, saved } = shop({}, false);
    await agent.ask('add tea');
    expect([saved.length, !!agent.state().turns.at(-1)?.error]).toEqual([1, true]);
    await agent.ask('did it work?');
    expect(bodies[2].messages.filter((m) => m.role !== 'system')).toMatchObject([
      { role: 'user', content: 'add tea' },
      { role: 'assistant', tool_calls: [{ id: 'c1', function: { name: 'add', arguments: '{"what":"tea"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '<tool_result>saved tea as e1</tool_result>' },
      { role: 'user', content: 'did it work?' },
    ]);
  });

  it('an answer that fails its check gets one more try, and the first words go', async () => {
    const check = (text: string, steps: { changes?: boolean; status: string }[]) =>
      /added/i.test(text) && !steps.some((s) => s.changes && s.status === 'done') ? 'No tool ran.' : undefined;
    const bodies = fakeServer([sse([words('Added it.')]), sse([toolCall('add', { what: 'tea' })]), sse([words('Added tea.')])]);
    const { agent, saved } = shop({ check }, false);
    await agent.ask('add tea');
    expect([saved, agent.state().turns.at(-1)?.text]).toEqual([['tea'], 'Added tea.']);
    expect(sent(bodies[1])).toContain('No tool ran.');

    const still = fakeServer([sse([words('Added it.')]), sse([words('Added, really.')])]);
    await agent.ask('add bun');
    expect([still.length, saved.length]).toEqual([2, 1]);
  });

  it('a change stopped half way says it may have been done', async () => {
    fakeServer([sse([toolCall('slow', {})])]);
    const agent = new VoiceAgent({
      system: 's',
      tools: [
        {
          name: 'slow',
          description: 'Slow',
          changes: true,
          recall: true,
          run: (_a, { signal }) => new Promise((_r, no) => signal.addEventListener('abort', () => no(new Error('aborted')))),
        },
      ],
    });
    const asked = agent.ask('go');
    await vi.waitFor(() => expect(agent.state().turns[1].steps?.[0]?.status).toBe('running'));
    agent.stopAnswer();
    await asked;
    expect(agent.state().turns[1].steps?.[0]).toMatchObject({ status: 'failed', result: expect.stringContaining('may or may not have been done') });
  });

  it('at its last round it may call nothing, and is told to say what was not done', async () => {
    const bodies = fakeServer([sse([toolCall('add', { what: 'tea' })]), sse([words('Tea only.')])]);
    await shop({ maxToolRounds: 1 }, false).agent.ask('add tea and more');
    expect(bodies[1]).toMatchObject({ tool_choice: 'none', tools: expect.any(Array) });
    expect(sent(bodies[1])).toContain('what was done and what was not');
  });

  it('a result known later takes the place of the first one', async () => {
    const bodies = fakeServer([sse([toolCall('add', { what: 'tea' })]), sse([words('Wait.')]), sse([words('Ok.')])]);
    const { agent } = shop({}, false);
    await agent.ask('tea');
    agent.settle('c1', 'It was taken back.');
    await agent.ask('and now?');
    expect(sent(bodies[2])).toContain('It was taken back.');
    expect(sent(bodies[2])).not.toContain('saved tea');
  });

  it('goes on with an answer when something happened elsewhere', async () => {
    const bodies = fakeServer([sse([words('First.')]), sse([words('Then.')])]);
    const { agent } = shop();
    await agent.ask('both');
    await agent.carryOn('The user said yes.');
    expect(agent.state().turns.map((t) => t.role)).toEqual(['user', 'assistant', 'assistant']);
    expect(bodies[1].messages.at(-1)).toEqual({ role: 'user', content: '(The user said yes.)' });
  });
});

describe('tool calls as hosts send them', () => {
  const piece = (tc: object) => ({ choices: [{ delta: { tool_calls: [tc] } }] });
  it('keeps two calls apart when the index is missing or the same', async () => {
    for (const index of [undefined, 0]) {
      fakeServer([
        sse([
          piece({ index, id: 'a', function: { name: 'add', arguments: '{"what":' } }),
          piece({ index, function: { arguments: '"tea"}' } }),
          piece({ index, id: 'b', function: { name: 'add', arguments: '{"what":"bun"}' } }),
        ]),
        sse([words('Ok.')]),
      ]);
      const { agent, saved } = shop({}, false);
      await agent.ask('both');
      expect(saved).toEqual(['tea', 'bun']);
    }
  });
  it('gives a call without an id one of its own', async () => {
    const bodies = fakeServer([sse([piece({ index: 0, function: { name: 'count', arguments: '' } })]), sse([words('0.')])]);
    await shop().agent.ask('count');
    expect(bodies[1].messages.at(-1)?.tool_call_id).toMatch(/^call_/);
  });
});

describe('arguments', () => {
  const schema = {
    type: 'object',
    $defs: {
      Entry: {
        type: 'object',
        properties: { amount: { type: 'number' }, day: { anyOf: [{ type: 'string', format: 'date' }, { type: 'null' }] }, tag: { type: 'string' } },
        required: ['amount'],
      },
    },
    properties: {
      entries: { type: 'array', items: { $ref: '#/$defs/Entry' } },
      n: { type: 'integer' },
      on: { type: 'boolean' },
      ids: { type: 'array', items: { type: 'string' } },
      kind: { type: 'string', enum: ['a'] },
      note: { type: 'string' },
    },
    required: ['entries'],
  };
  it('are read as the schema asks when there is only one way to', () => {
    expect(tidyArgs(schema, { entries: '[{"amount":"1,250.50","day":null,"tag":null}]', n: '3', on: 'true', ids: 'e1', kind: '', note: '' })).toEqual({
      entries: [{ amount: 1250.5, day: null }],
      n: 3,
      on: true,
      ids: ['e1'],
      note: '',
    });
    expect(tidyArgs(schema, { entries: { amount: 5 } })).toEqual({ entries: [{ amount: 5 }] });
  });
  it('are left alone when it is not clear', () => {
    const odd = { entries: [{ amount: 'about 5' }], n: 'three', extra: null };
    expect(tidyArgs(schema, odd)).toEqual(odd);
    expect(tidyArgs(undefined, { a: null })).toEqual({ a: null });
  });
});

describe('a plain yes or no', () => {
  it('is read in English, Hindi and Hinglish', () => {
    for (const yes of ['yes', 'Yes!', 'ok do it', 'haan kar do', 'Yeah, go ahead.', 'हाँ, कर दो', 'ji', 'yes please', 'ok, add it now'])
      expect([yes, plainAnswer(yes)]).toEqual([yes, true]);
    for (const no of ['no', 'Nope', 'nahi', 'mat karo', "don't do it", 'नहीं', 'cancel it please']) expect([no, plainAnswer(no)]).toEqual([no, false]);
    for (const else_ of ['', 'yes but 60', 'no, yes', 'ok thanks', 'please', 'all', 'yes add tea too', 'haan aur chai bhi', 'is it ok?', 'not yes'])
      expect([else_, plainAnswer(else_)]).toEqual([else_, undefined]);
  });
});
