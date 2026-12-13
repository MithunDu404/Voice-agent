import { vi } from 'vitest';
import type { VoiceAgent } from '../core/agent/agent.ts';
import type { AnswerSink } from '../core/pipeline/session.ts';

/** A fake OpenRouter stream: the given chunks as server-sent events. */
export const sse = (chunks: object[]) =>
  new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n', {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });

export const toolCall = (name: string, args: unknown, id = 'c1', index = 0) => ({
  choices: [{ delta: { tool_calls: [{ index, id, function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } }] } }],
});

export const words = (text: string) => ({ choices: [{ delta: { content: text } }] });

/** What the page sent to POST /chat. */
export interface ChatBody {
  messages: { role: string; content: string; tool_call_id?: string }[];
  tools?: { function: { name: string } }[];
  [key: string]: unknown;
}

/** Answers each chat request with the next response, and records what was sent. */
export function fakeServer(answers: Response[]): ChatBody[] {
  const bodies: ChatBody[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input).endsWith('/status')) return new Response(JSON.stringify({ chat: true, stt: true, tts: true }));
    bodies.push(JSON.parse(String(init?.body)));
    return answers.shift()!;
  });
  return bodies;
}

/** Records what the agent would say, instead of speaking it. */
export function captureSink(agent: VoiceAgent) {
  const streamed: string[] = [];
  const fixed: string[] = [];
  const asides: string[] = [];
  const sink: AnswerSink = {
    text: (t) => streamed.push(t),
    round() {},
    end() {},
    aside: (l) => asides.push(l),
    fixed: (t) => fixed.push(t),
  };
  vi.spyOn(agent.session, 'beginAnswer').mockReturnValue(sink);
  return { streamed, fixed, asides };
}
