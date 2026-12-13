import { createVoiceAgentHandler, optionsFromEnv, type VoiceAgentServerOptions } from './handler.ts';

/*
 * Next.js App Router: put this in app/api/voice-agent/[route]/route.ts
 *
 *   import { voiceAgentRoute } from 'voice-agent/next';
 *   export const { GET, POST } = voiceAgentRoute();
 *   export const runtime = 'nodejs';
 *
 * Keys come from process.env (.env.local in development, the project's environment variables on Vercel).
 */
export function voiceAgentRoute(overrides: VoiceAgentServerOptions = {}) {
  let handle: ReturnType<typeof createVoiceAgentHandler> | null = null;
  const run = async (req: Request) => {
    handle ??= createVoiceAgentHandler({ ...optionsFromEnv(process.env), ...overrides });
    return (await handle(req)) ?? new Response('Not found', { status: 404 });
  };
  return { GET: run, POST: run };
}
