import { getSettings, updateSettings } from '../app/settings.ts';
import { clampSpeed } from '../speech/voices.ts';
import type { AgentTool } from './types.ts';

const SPEED_STEP = 0.15;
/** Built in: "speak slower" and "faster" change the speaking speed in the settings. */
export const voiceSpeedTool: AgentTool<{ change: 'slower' | 'faster' | 'normal' }, { speed: number; limit: boolean }> = {
  name: 'set_voice_speed',
  description: 'Makes your spoken voice slower, faster, or back to normal speed. Use it when the user asks you to speak slower, faster, or normally.',
  parameters: {
    type: 'object',
    properties: { change: { type: 'string', enum: ['slower', 'faster', 'normal'] } },
    required: ['change'],
  },
  run: ({ change }) => {
    const s = getSettings();
    const want = change === 'normal' ? 1 : s.voiceSpeed + (change === 'faster' ? SPEED_STEP : -SPEED_STEP);
    const speed = Math.round(clampSpeed(want) * 100) / 100;
    updateSettings({ voiceSpeed: speed });
    return { speed, limit: change !== 'normal' && speed === s.voiceSpeed };
  },
  running: () => 'Changing the speaking speed',
  reply: ({ change }, r, lang) => {
    if (lang === 'hi') {
      if (r.limit) return r.speed > 1 ? 'यह पहले से सबसे तेज़ रफ़्तार है।' : 'यह पहले से सबसे धीमी रफ़्तार है।';
      return change === 'normal' ? 'ठीक है, सामान्य रफ़्तार पर वापस।' : change === 'slower' ? 'ठीक है, रफ़्तार कम कर दी।' : 'ठीक है, रफ़्तार बढ़ा दी।';
    }
    if (r.limit) return `That's already the ${r.speed > 1 ? 'fastest' : 'slowest'} speed.`;
    return change === 'normal' ? 'Okay, back to normal speed.' : change === 'slower' ? "Okay, I'll speak slower." : "Okay, I'll speak faster.";
  },
  label: (_a, r) => (r.limit ? `Already at the ${r.speed > 1 ? 'fastest' : 'slowest'} speed` : `Speaking speed ${r.speed}×`),
};
