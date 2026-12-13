/*
 * One AudioContext for the whole kit: the microphone, the agent's voice and the sound cues. Separate contexts
 * run on separate clocks, and the browser's echo cancellation works best when what is played and what is
 * recorded share one. It is created on the first use (from a click, so the browser lets it play), suspended
 * when nothing uses it, and resumed when something does again.
 */

let ctx: AudioContext | null = null;
let users = 0;

/** Takes the shared context. Call releaseAudio() once when done with it. */
export function acquireAudio(): AudioContext {
  if (!ctx || ctx.state === 'closed') ctx = new AudioContext();
  users++;
  // "interrupted" (a phone call on iOS) needs resuming too, not only "suspended".
  if (ctx.state !== 'running') void ctx.resume().catch(() => {});
  return ctx;
}

/** Gives the shared context back. When nobody uses it, it is suspended, which frees the audio device. */
export function releaseAudio() {
  users = Math.max(0, users - 1);
  if (!users && ctx && ctx.state === 'running') void ctx.suspend().catch(() => {});
}
