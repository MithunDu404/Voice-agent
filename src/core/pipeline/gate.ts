/*
 * Decides which microphone audio is worth sending to Deepgram. Deepgram bills every second of audio it is sent,
 * silence included, so a room where nobody talks used to cost as much as talking. The gate sends audio only
 * around speech:
 *  - It opens when a few frames in a row are clearly louder than the room's own noise.
 *  - On opening it sends the last PRE_ROLL_MS first, so the start of the first word is not lost.
 *  - It stays open HOLD_MS after the last loud frame, so Deepgram hears the pause that ends a turn.
 *  - While it is closed, the connection is held open with KeepAlive messages, which are not billed.
 * The room's noise is the quietest frame of the last few seconds. Speech always has short gaps between words,
 * so this follows a fan that is switched on within seconds, but does not mistake a long sentence for noise.
 */

/** One frame of audio, 40 ms at 16 kHz. */
export const FRAME_MS = 40;
/** Audio kept from before the gate opened, sent first. */
export const PRE_ROLL_MS = 600;
/** How long the gate stays open after the last sound. Longer than Deepgram's end of turn (450 ms) and its
 * utterance end (1200 ms), so both still fire. */
export const HOLD_MS = 2000;
/** Loud frames in a row that open the gate: 120 ms, so a click or a tap on the desk does not. */
const OPEN_FRAMES = 3;
/** A frame counts as sound this far above the room's noise. */
const ABOVE_FLOOR_DB = 12;
/** And at least this loud, so a very quiet room does not open on breathing. */
const MIN_DB = -52;
/** The window the room's noise is measured over. */
const FLOOR_FRAMES = 3000 / FRAME_MS;

export function frameDb(frame: Int16Array): number {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  const rms = Math.sqrt(sum / Math.max(1, frame.length)) / 32768;
  return Math.max(-100, 20 * Math.log10(rms + 1e-9));
}

export class SpeechGate {
  private levels: number[] = [];
  private loudRun = 0;
  private quietMs = 0;
  private before: ArrayBuffer[] = [];
  open = false;
  /** The last frame was louder than the room: someone is speaking. */
  loud = false;

  /** The room's noise level now, in dB below full scale. */
  floor(): number {
    if (!this.levels.length) return -100;
    let min = this.levels[0];
    for (const l of this.levels) if (l < min) min = l;
    return min;
  }

  /**
   * Takes one frame and returns what to send now: nothing, this frame, or the pre-roll and this frame.
   * `hold` keeps the gate open, for example while words heard so far have not ended a turn yet.
   * `closed` is true on the frame where the gate shuts, so the caller can ask Deepgram to finish what it has.
   */
  push(frame: ArrayBuffer, hold = false): { send: ArrayBuffer[]; closed: boolean } {
    const db = frameDb(new Int16Array(frame));
    const loud = db > Math.max(this.floor() + ABOVE_FLOOR_DB, MIN_DB);
    this.levels.push(db);
    if (this.levels.length > FLOOR_FRAMES) this.levels.shift();
    this.loudRun = loud ? this.loudRun + 1 : 0;
    this.loud = loud;

    if (this.open) {
      this.quietMs = loud ? 0 : this.quietMs + FRAME_MS;
      if (this.quietMs >= HOLD_MS && !hold) {
        this.open = false;
        return { send: [frame], closed: true };
      }
      return { send: [frame], closed: false };
    }

    this.before.push(frame);
    if (this.before.length > PRE_ROLL_MS / FRAME_MS) this.before.shift();
    if (this.loudRun >= OPEN_FRAMES) {
      this.open = true;
      this.quietMs = 0;
      const send = this.before;
      this.before = [];
      return { send, closed: false };
    }
    return { send: [], closed: false };
  }

  /**
   * The turn has ended: stop sending now instead of HOLD_MS later (every second sent is billed). The room's
   * noise level is kept. If the speaker goes on, the gate opens again and the pre-roll keeps their first words.
   */
  closeAfterTurn() {
    this.open = false;
    this.quietMs = 0;
    this.loudRun = 0;
    this.before = [];
  }

  /** Close without sending anything more, for example when the microphone is muted. */
  clear() {
    this.before = [];
    this.loudRun = 0;
    this.quietMs = 0;
    this.open = false;
  }
}
