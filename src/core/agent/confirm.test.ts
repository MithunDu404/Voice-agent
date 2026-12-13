import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureSink, fakeServer, sse, toolCall, words } from '../../testing/fake-chat.ts';
import { VoiceAgent } from './agent.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('actions that need a yes', () => {
  const remove = (run: () => Promise<string>, undo?: () => void) => ({
    name: 'remove_task',
    description: 'Remove a task.',
    parameters: { type: 'object', properties: { id: { type: 'number' } } },
    run,
    undo,
    confirm: (a: { id: number }) => `Remove task ${a.id}?`,
    label: (a: { id: number }) => `Removed task ${a.id}`,
  });

  it('asks first, and runs only when the next turn says yes', async () => {
    fakeServer([sse([toolCall('remove_task', { id: 2 })]), sse([words('Remove task 2?')]), sse([toolCall('remove_task', { id: 2 })]), sse([words('Done.')])]);
    const run = vi.fn(async () => 'removed');
    const agent = new VoiceAgent({ system: 's', tools: [remove(run)] });
    await agent.ask('Remove task 2');
    expect(run).not.toHaveBeenCalled();
    expect(agent.state().confirm).toMatchObject({ tool: 'remove_task', question: 'Remove task 2?' });
    expect(agent.state().turns[1].steps?.[0]).toMatchObject({ status: 'waiting' });

    agent.answerConfirm(true);
    await vi.waitFor(() => expect(agent.state().busy).toBe(false));
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(agent.state().confirm).toBeNull();
    expect(agent.state().turns.at(-1)?.steps?.[0]).toMatchObject({ status: 'done', label: 'Removed task 2' });
  });

  it('never runs on an approval from an older turn or with other arguments', async () => {
    fakeServer([
      sse([toolCall('remove_task', { id: 2 })]),
      sse([words('Remove task 2?')]),
      sse([words('Sure, the weather is fine.')]),
      sse([toolCall('remove_task', { id: 2 })]),
      sse([words('Remove task 2?')]),
    ]);
    const run = vi.fn(async () => 'removed');
    const agent = new VoiceAgent({ system: 's', tools: [remove(run)] });
    await agent.ask('Remove task 2');
    await agent.ask('What about the weather?');
    expect(agent.state().turns[1].steps?.[0]).toMatchObject({ status: 'failed' });
    await agent.ask('Remove task 2');
    expect(run).not.toHaveBeenCalled();
  });

  it('undoes a finished action and tells the model next time', async () => {
    const bodies = fakeServer([sse([toolCall('add_task', { title: 'x' })]), sse([words('Added.')]), sse([words('Ok.')])]);
    const undo = vi.fn();
    const agent = new VoiceAgent({ system: 's', tools: [{ name: 'add_task', description: 'Add', run: () => 7, undo, label: () => 'Added x' }] });
    await agent.ask('Add x');
    const step = agent.state().turns[1].steps![0];
    expect(step).toMatchObject({ undoable: true, status: 'done' });
    await agent.undo(step.id);
    expect(undo).toHaveBeenCalledWith({ title: 'x' }, 7);
    expect(agent.state().turns[1].steps![0]).toMatchObject({ status: 'undone', undoable: false });
    await agent.ask('Thanks');
    expect(JSON.stringify(bodies.at(-1))).toContain('pressed Undo');
  });
});

describe('confirm runs directly', () => {
  it('tapped Yes with reply runs the tool directly with no second chat request, speaks reply, and supports undo', async () => {
    const bodies = fakeServer([sse([toolCall('remove_task', { id: 2, note: 'old' })]), sse([words('Remove task 2?')]), sse([words('Okay.')])]);
    const run = vi.fn(async () => 'removed');
    const undo = vi.fn();
    const agent = new VoiceAgent({
      system: 's',
      tools: [
        {
          name: 'remove_task',
          description: 'Remove task',
          parameters: { type: 'object', properties: { id: { type: 'number' }, note: { type: 'string' } }, required: ['id'] },
          run,
          undo,
          confirm: (a: { id: number }) => `Remove task ${a.id}?`,
          label: (a: { id: number }) => `Removed task ${a.id}`,
          reply: (a: { id: number }) => `Removed task ${a.id}.`,
        },
      ],
    });
    const { fixed } = captureSink(agent);

    await agent.ask('Remove task 2', { spoken: true });
    expect(bodies).toHaveLength(2);
    expect(run).not.toHaveBeenCalled();

    await agent.answerConfirm(true);
    expect(bodies).toHaveLength(2);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ id: 2, note: 'old' }, expect.objectContaining({ spoken: true }));
    expect(fixed).toEqual(['Removed task 2.']);
    expect(agent.state().confirm).toBeNull();
    const lastTurn = agent.state().turns.at(-1)!;
    expect(lastTurn.text).toBe('Removed task 2.');
    expect(lastTurn.steps?.[0]).toMatchObject({ status: 'done', label: 'Removed task 2', undoable: true });

    await agent.undo(lastTurn.steps![0].id);
    expect(undo).toHaveBeenCalledWith({ id: 2, note: 'old' }, 'removed');

    await agent.ask('What just happened?', { spoken: true });
    expect(JSON.stringify(bodies[2].messages)).toContain('confirmed');
  });

  it('tapped Yes without reply continues through the model after running the tool directly', async () => {
    const bodies = fakeServer([sse([toolCall('remove_task', { id: 5 })]), sse([words('Remove task 5?')]), sse([words('All done.')])]);
    const run = vi.fn(async () => ({ deleted: 5 }));
    const agent = new VoiceAgent({
      system: 's',
      tools: [
        {
          name: 'remove_task',
          description: 'Remove task',
          run,
          confirm: () => 'Remove task 5?',
          label: () => 'Removed 5',
        },
      ],
    });

    await agent.ask('Remove 5');
    await agent.answerConfirm(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(bodies).toHaveLength(3);
    const toolMsg = bodies[2].messages.find((m) => m.role === 'tool');
    expect(toolMsg?.tool_call_id).toBe('c1');
    expect(toolMsg?.content).toBe('<tool_result>{"deleted":5}</tool_result>');
    expect(agent.state().turns.at(-1)?.text).toBe('All done.');
  });

  it('tapped No records cancelled and shows Cancelled. with no chat request', async () => {
    const bodies = fakeServer([sse([toolCall('remove_task', { id: 2 })]), sse([words('Remove task 2?')]), sse([words('Okay.')])]);
    const run = vi.fn(async () => 'removed');
    const agent = new VoiceAgent({
      system: 's',
      tools: [{ name: 'remove_task', description: 'Remove', run, confirm: () => 'Remove task 2?' }],
    });

    await agent.ask('Remove 2');
    await agent.answerConfirm(false);
    expect(run).not.toHaveBeenCalled();
    expect(bodies).toHaveLength(2);
    expect(agent.state().confirm).toBeNull();
    expect(agent.state().turns[1].steps?.[0]).toMatchObject({ status: 'failed', label: 'Cancelled: Remove task 2?' });
    expect(agent.state().turns.at(-1)).toMatchObject({ role: 'assistant', text: 'Cancelled.' });

    await agent.ask('Next');
    expect(JSON.stringify(bodies[2].messages)).toContain('cancelled');
  });

  it('spoken confirmation compares args with sorted keys', async () => {
    fakeServer([sse([toolCall('act', { b: 2, a: 1 })]), sse([words('Do it?')]), sse([toolCall('act', { a: 1, b: 2 })]), sse([words('Done.')])]);
    const run = vi.fn(async () => 'ok');
    const agent = new VoiceAgent({
      system: 's',
      tools: [{ name: 'act', description: 'Act', run, confirm: () => 'Do it?' }],
    });

    await agent.ask('run act', { spoken: true });
    await agent.ask('yes', { spoken: true });
    expect(run).toHaveBeenCalledTimes(1);
  });
});
