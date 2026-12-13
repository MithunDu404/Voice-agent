import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { voiceAgent } from 'voice-agent/vite';

export default defineConfig({
  // A local demo on your own keys: any chat model picked in Settings is passed on.
  plugins: [react(), voiceAgent({ allowedModels: ['*'] })],
  server: { port: 5199 },
});
