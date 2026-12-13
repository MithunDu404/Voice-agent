import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type AgentOptions, type AgentState, VoiceAgent } from '../core/agent/agent.ts';
import { getSettings, getUsage, subscribe, type VoiceSettings, type VoiceUsage } from '../core/app/settings.ts';
import { getServerAbilities, probeServer, type Routes, routesFor, type ServerAbilities } from '../core/app/status.ts';
import type { SessionState } from '../core/pipeline/session.ts';

export function useVoiceSettings(): VoiceSettings {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}

export function useVoiceUsage(): VoiceUsage {
  return useSyncExternalStore(subscribe, getUsage, getUsage);
}

/** What the server can do, or null while it is being asked. */
export function useServerAbilities(): ServerAbilities | null {
  const v = useSyncExternalStore(subscribe, getServerAbilities, getServerAbilities);
  useEffect(() => {
    if (v === null) void probeServer();
  }, [v]);
  return v;
}

/** Where answers, hearing and speaking go, or null while the server is being asked. */
export function useRoutes(): Routes | null {
  const server = useServerAbilities();
  const s = useVoiceSettings();
  return server === null ? null : routesFor(server, s);
}

/** True when the agent can answer in writing. */
export function useChatReady(): boolean {
  const r = useRoutes();
  return r !== null && r.chat !== 'none';
}

/** True when talking works: answers, hearing and speaking can all be reached, and the browser can record. */
/**
 * Why voice can't start although the agent can answer in writing, in a sentence for the user. null when voice
 * works, is still being checked, or was turned off on purpose.
 */
export function useVoiceBlocker(): string | null {
  const r = useRoutes();
  const s = useVoiceSettings();
  if (!s.enabled || r === null || r.chat === 'none') return null;
  if (typeof AudioWorkletNode === 'undefined') return 'This browser cannot do voice. Try a recent Chrome, Edge or Safari.';
  if (r.stt === 'none') return 'Talking needs a Deepgram key, to hear you. Add one in Settings.';
  return null;
}

export function useVoiceAvailable(): boolean {
  const r = useRoutes();
  const s = useVoiceSettings();
  return s.enabled && r !== null && r.chat !== 'none' && r.stt !== 'none' && typeof AudioWorkletNode !== 'undefined';
}

export interface UseVoiceAgent extends AgentState, SessionState {
  agent: VoiceAgent;
  /** True while a spoken conversation runs. */
  on: boolean;
  ask: VoiceAgent['ask'];
  startVoice: () => Promise<void>;
  stopVoice: () => void;
  stopAnswer: () => void;
  setMuted: (on: boolean) => void;
  clear: () => void;
  /** Answers the waiting question (confirm): yes runs the action, no drops it. */
  answerConfirm: (yes: boolean) => void;
  /** Takes back a finished step that can be undone. */
  undo: (stepId: number) => Promise<void>;
  /** Push-to-talk: the talk key or button is down (true) or up (false). */
  hold: (on: boolean) => void;
  /** Keeps the microphone on when it is about to pause itself. */
  keepListening: () => void;
  /** Hold (true): not listening and not talking, but the conversation stays open. false resumes. */
  pause: (on: boolean) => void;
}

/**
 * One agent for the component's lifetime. `options` may change on every render (new context, new tools):
 * the latest ones are used for the next question. Ends voice when the component goes away.
 */
export function useVoiceAgent(options: AgentOptions): UseVoiceAgent {
  const ref = useRef<VoiceAgent | null>(null);
  ref.current ??= new VoiceAgent(options);
  const agent = ref.current;
  agent.options = options;
  const a = useSyncExternalStore(agent.subscribe, agent.state, agent.state);
  const s = useSyncExternalStore(agent.session.subscribe, agent.session.state, agent.session.state);

  // In development React mounts twice on purpose, so wait a moment and only stop if it really stayed unmounted.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.setTimeout(() => {
        if (!mounted.current) agent.session.stop();
      }, 0);
    };
  }, [agent]);

  return {
    ...a,
    ...s,
    agent,
    on: s.phase !== 'off' && s.phase !== 'error',
    ask: agent.ask,
    startVoice: agent.startVoice,
    stopVoice: agent.stopVoice,
    stopAnswer: agent.stopAnswer,
    setMuted: agent.session.setMuted,
    clear: agent.clear,
    answerConfirm: agent.answerConfirm,
    undo: agent.undo,
    hold: agent.session.hold,
    keepListening: agent.session.keepListening,
    pause: agent.session.pause,
  };
}

/** True when the user asked for less motion. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const m = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return reduced;
}
