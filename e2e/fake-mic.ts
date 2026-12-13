import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the generated microphone sound is written. Chromium plays it, looped, as the microphone. */
export const FAKE_MIC = new URL('../.cache/fake-mic.wav', import.meta.url);

/** Chromium flags that use FAKE_MIC as the microphone, allow it without asking, and allow sound without a click. */
export const fakeMicArgs = (file: string) => [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  `--use-file-for-fake-audio-capture=${file}`,
  '--autoplay-policy=no-user-gesture-required',
];

const RATE = 48000;

/**
 * 1 s of near silence, 1.5 s of a voice-like sound (a 180 Hz buzz with harmonics, rising and falling four
 * times a second like syllables), then 2.5 s of near silence. Loud enough to open the speech gate, and the
 * quiet part is long enough for it to learn the room and close again.
 */
export function writeFakeMic(): string {
  const seconds = 5;
  const samples = new Int16Array(RATE * seconds);
  let seed = 7;
  for (let i = 0; i < samples.length; i++) {
    const t = i / RATE;
    seed = (seed * 16807) % 2147483647;
    const hiss = (seed / 2147483647 - 0.5) * 20;
    let v = hiss;
    if (t >= 1 && t < 2.5) {
      const syllable = 0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t);
      const buzz =
        Math.sin(2 * Math.PI * 180 * t) +
        0.5 * Math.sin(2 * Math.PI * 360 * t) +
        0.3 * Math.sin(2 * Math.PI * 720 * t) +
        0.2 * Math.sin(2 * Math.PI * 1400 * t);
      v += 9000 * syllable * buzz;
    }
    samples[i] = Math.max(-32768, Math.min(32767, Math.round(v)));
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.byteLength, 40);
  const path = fileURLToPath(FAKE_MIC);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.concat([header, Buffer.from(samples.buffer)]));
  return path;
}
