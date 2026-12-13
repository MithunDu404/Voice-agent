import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configureVoiceAgent } from 'voice-agent';
import 'voice-agent/styles.css';
import './demo.css';
import { App } from './App';

// debug: the timing line under each spoken answer, for measuring speed.
configureVoiceAgent({ appName: 'Voice agent demo', storageKey: 'voice-agent-demo', debug: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
