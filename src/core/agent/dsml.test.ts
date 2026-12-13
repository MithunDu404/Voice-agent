import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceAgent } from './agent.ts';
import { toolCallsFromText, visibleText } from './chat.ts';

const F = '｜';
const full = `I'll rewrite them. <${F}DSML${F}function_calls>
<${F}DSML${F}invoke name="edit_script_lines">
<${F}DSML${F}parameter name="edits" string="false">[{"id":"l1","textHi":"मेरे गाँव में"}]</${F}DSML${F}parameter>
<${F}DSML${F}parameter name="note" string="true">hi there</${F}DSML${F}parameter>
</${F}DSML${F}invoke>
</${F}DSML${F}function_calls>`;
describe('DSML tool calls in text', () => {
  it('reads a complete call and hides the markup', () => {
    const r = toolCallsFromText(full)!;
    expect(r.text).toBe("I'll rewrite them.");
    expect(r.broken).toBe(false);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0].function.name).toBe('edit_script_lines');
    expect(JSON.parse(r.calls[0].function.arguments)).toEqual({ edits: [{ id: 'l1', textHi: 'मेरे गाँव में' }], note: 'hi there' });
  });
  it('marks a cut-off call as broken and runs nothing', () => {
    const cut = full.slice(0, full.indexOf('"textHi"') + 12);
    const r = toolCallsFromText(cut)!;
    expect(r.broken).toBe(true);
    expect(r.calls).toHaveLength(0);
    expect(r.text).toBe("I'll rewrite them.");
  });
  it('leaves plain text alone and hides a half-written marker', () => {
    expect(toolCallsFromText('Done.')).toBeNull();
    expect(visibleText('Okay <｜DS')).toBe('Okay');
    expect(visibleText('a < b')).toBe('a < b');
  });
});

const sse = (chunks: object[]) => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n', { status: 200 });
const words = (text: string, finish?: string) => ({ choices: [{ delta: { content: text }, finish_reason: finish ?? null }] });

afterEach(() => vi.restoreAllMocks());

describe('VoiceAgent with tool calls written as text', () => {
  const edits = { type: 'object', properties: { edits: { type: 'array' } }, required: ['edits'] };
  function fake(answers: Response[]) {
    const bodies: { messages: { role: string; content: string }[]; max_tokens: number }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/status')) return new Response(JSON.stringify({ chat: true, stt: true, tts: true }));
      bodies.push(JSON.parse(String(init?.body)));
      return answers.shift()!;
    });
    return bodies;
  }

  it('runs nothing from a cut-off call and asks for smaller calls', async () => {
    const cut = full.slice(0, full.indexOf('"textHi"') + 12);
    const bodies = fake([sse([words(cut, 'length')]), sse([words(full)]), sse([words('Done.')])]);
    const run = vi.fn(async (a: { edits: unknown[] }) => ({ changed: a.edits.length }));
    const agent = new VoiceAgent({ system: 's', tools: [{ name: 'edit_script_lines', description: 'd', parameters: edits, run }] });
    await agent.ask('rewrite in Hindi');

    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toEqual({ edits: [{ id: 'l1', textHi: 'मेरे गाँव में' }], note: 'hi there' });
    expect(bodies[0].max_tokens).toBeGreaterThanOrEqual(2400);
    expect(bodies[1].messages.at(-1)?.content).toMatch(/cut off.*smaller calls/s);
    const answer = agent.state().turns[1];
    expect(answer.text).not.toMatch(/DSML/);
    expect(answer.steps?.filter((s) => s.status === 'failed')).toHaveLength(0);
  });

  it('reads an array sent as a JSON string', async () => {
    const call = {
      choices: [
        { delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'edit_script_lines', arguments: JSON.stringify({ edits: '[{"id":"l2"}]' }) } }] } },
      ],
    };
    fake([sse([call]), sse([words('Ok.')])]);
    const run = vi.fn(async () => ({ ok: true }));
    const agent = new VoiceAgent({ system: 's', tools: [{ name: 'edit_script_lines', description: 'd', parameters: edits, run }] });
    await agent.ask('go');
    expect(run).toHaveBeenCalledWith({ edits: [{ id: 'l2' }] }, expect.anything());
  });
});
