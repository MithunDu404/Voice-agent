import { join } from 'node:path';
import { loadEnv, type Plugin } from 'vite';
import { optionsFromEnv, type VoiceAgentServerOptions } from './handler.ts';
import { voiceAgentMiddleware } from './node.ts';

/*
 * Vite plugin: the voice-agent routes on `vite dev` and `vite preview`. Keys come from .env.local
 * (OPENROUTER_API_KEY, DEEPGRAM_API_KEY, SARVAM_API_KEY, no VITE_ prefix, so they never reach the bundle).
 *   plugins: [react(), voiceAgent()]
 * A built static copy (dist/) has no server: there the routes need a serverless function, or users paste keys.
 */
export function voiceAgent(overrides: VoiceAgentServerOptions = {}): Plugin {
  let opts: VoiceAgentServerOptions = {};
  return {
    name: 'voice-agent',
    configResolved(config) {
      const env = loadEnv(config.mode, config.envDir || config.root, '');
      // Saved voice samples live with the project, outside dist and src, so they last across restarts.
      opts = { sampleDir: join(config.root, '.cache', 'voice-samples'), ...optionsFromEnv(env), ...overrides };
    },
    configureServer(server) {
      server.middlewares.use(voiceAgentMiddleware(opts));
    },
    configurePreviewServer(server) {
      server.middlewares.use(voiceAgentMiddleware(opts));
    },
  };
}

export default voiceAgent;
