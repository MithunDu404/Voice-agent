import { describe, expect, it } from 'vitest';
import { FRAME_MS, frameDb, HOLD_MS, PRE_ROLL_MS, SpeechGate } from './gate.ts';

/** A 40 ms frame of a tone at the given loudness (dB below full scale), with a little noise under it. */
function frame(db: number, seed = 1): ArrayBuffer {
  const a = new Int16Array(640);
  const amp = 32768 * 10 ** (db / 20) * Math.SQRT2;
  let s = seed;
  for (let i = 0; i < a.length; i++) {
    s = (s * 16807) % 2147483647;
    a[i] = Math.round(amp * Math.sin((2 * Math.PI * 220 * i) / 16000) + (s / 2147483647 - 0.5) * 8);
  }
  return a.buffer;
}

function run(gate: SpeechGate, db: number, ms: number, hold = false) {
  let sent = 0;
  let closed = 0;
  for (let t = 0; t < ms; t += FRAME_MS) {
    const r = gate.push(frame(db, t + 7), hold);
    sent += r.send.length;
    if (r.closed) closed++;
  }
  return { sent, closed };
}

describe('the speech gate', () => {
  it('measures loudness', () => {
    expect(frameDb(new Int16Array(frame(-20)))).toBeCloseTo(-20, 0);
  });

  it('sends nothing while the room is quiet', () => {
    const g = new SpeechGate();
    expect(run(g, -70, 60_000).sent).toBe(0);
    expect(g.open).toBe(false);
  });

  it('opens on speech and sends the moments before it first', () => {
    const g = new SpeechGate();
    run(g, -70, 3000);
    const first = g.push(frame(-25));
    const second = g.push(frame(-25));
    const third = g.push(frame(-25));
    expect(first.send.length + second.send.length).toBe(0);
    expect(g.open).toBe(true);
    // The pre-roll holds the start of the first word.
    expect(third.send.length).toBe(PRE_ROLL_MS / FRAME_MS);
  });

  it('stays open through the pause that ends a turn, then closes once', () => {
    const g = new SpeechGate();
    run(g, -70, 3000);
    run(g, -25, 1000);
    const pause = run(g, -70, HOLD_MS - FRAME_MS);
    expect(pause.sent).toBe((HOLD_MS - FRAME_MS) / FRAME_MS);
    expect(pause.closed).toBe(0);
    const after = run(g, -70, 5000);
    expect(after.closed).toBe(1);
    expect(after.sent).toBe(1);
  });

  it('stays open while words are still being worked out', () => {
    const g = new SpeechGate();
    run(g, -70, 3000);
    run(g, -25, 500);
    expect(run(g, -70, 5000, true).closed).toBe(0);
    expect(g.open).toBe(true);
  });

  it('ignores a click shorter than the opening time', () => {
    const g = new SpeechGate();
    run(g, -70, 3000);
    g.push(frame(-20));
    g.push(frame(-20));
    expect(run(g, -70, 3000).sent).toBe(0);
  });

  it('learns a steady noise such as a fan, and then stops sending', () => {
    const g = new SpeechGate();
    run(g, -70, 3000);
    // The fan opens the gate at first, and is learned as noise within about five seconds.
    expect(run(g, -40, 8000).sent).toBeLessThan(6000 / FRAME_MS);
    expect(g.open).toBe(false);
    // From then on, a further minute of it costs nothing.
    expect(run(g, -40, 60_000).sent).toBe(0);
    // Speech over the fan still opens it.
    expect(run(g, -20, 400).sent).toBeGreaterThan(0);
  });

  it('keeps a long sentence open: speech has gaps between words', () => {
    const g = new SpeechGate();
    run(g, -70, 3000);
    let closed = 0;
    for (let i = 0; i < 40; i++) {
      closed += run(g, -25, 360).closed;
      closed += run(g, -65, 120).closed;
    }
    expect(closed).toBe(0);
  });
});
