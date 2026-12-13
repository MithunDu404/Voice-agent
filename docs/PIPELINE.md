# Voice Pipeline

This document explains how a voice turn flows through `src/core/`, how interruptions and echo work, and how the audio gate saves cost.

## Turn flow

```mermaid
sequenceDiagram
  participant Mic as Microphone (listener.ts)
  participant Gate as SpeechGate (gate.ts)
  participant DG as Deepgram WebSocket
  participant Agent as VoiceAgent (agent.ts / chat.ts)
  participant Split as SentenceSplitter (sentences.ts)
  participant Speak as Speaker (speaker.ts / tts.ts)

  Mic->>Gate: 16 kHz PCM frames (40 ms)
  Gate-->>DG: Pre-roll + speech frames (60 s token)
  DG-->>Mic: Live interim words & end of turn
  Mic->>Agent: onTurn(text)
  Agent->>Split: Streamed OpenRouter text (with tool rounds)
  Split-->>Speak: Speakable pieces (first cut at comma)
  Speak->>Speak: Join short pieces, max 2 /tts requests ahead
  Speak-->>Mic: Raw 24 kHz PCM via Web Audio
```

Each step maps to a file in `src/core/`:

| Step | File | What happens |
|---|---|---|
| Capture | `pipeline/listener.ts` | An `AudioWorkletNode` captures 16 kHz, 16-bit mono PCM in 40 ms frames. |
| Filter | `pipeline/gate.ts` | `SpeechGate` drops quiet frames and keeps only audio around speech. |
| Transcribe | `pipeline/listener.ts` | Streams audio over WebSocket to the Deepgram model chosen in Settings (`listenUrl` in `providers/deepgram.ts`): Nova-3 on `/v1/listen` (`language=multi` or one language) or Flux on `/v2/listen` (`flux-general-multi` with `language_hint=en,hi`, or `flux-general-en`), using a 60 s token from `POST /api/voice-agent/stt-token` (plus up to 40 `keyterms` when key terms are on). |
| Turn end | `pipeline/listener.ts` | Nova-3: ends a turn on `speech_final`, `UtteranceEnd`, or a silence after a final segment (`TURN_WAIT`: Quick 200 ms endpointing and 600 ms timer, Balanced `endpointingMs` (300) and 800 ms, Patient 700 and 1500 ms; `utterance_end_ms: 1200`). Flux: ends it on `TurnInfo` `EndOfTurn`, decided by Deepgram's model (`eot_threshold` 0.6, 0.7 or 0.85; `eot_timeout_ms` 3, 5 or 8 s); `Update` events show the words so far. |
| Session | `pipeline/session.ts` | `VoiceSession` tracks `VoicePhase` (`off`, `starting`, `listening`, `hearing`, `thinking`, `speaking`, `muted`, `error`) and coordinates mic and speaker. |
| Answer | `agent/agent.ts`, `agent/chat.ts` | `VoiceAgent` calls `streamChat` (`POST /api/voice-agent/chat`) using OpenRouter (`deepseek/deepseek-v4.1-flash` by default) and runs up to 4 `maxToolRounds`. |
| Split | `pipeline/sentences.ts` | `SentenceSplitter` strips markdown and links. It cuts the first piece at a comma (or `;:`) once 16+ chars arrive, and later pieces at sentence ends (`.!?।॥`). `forSpeech` then makes the text sayable: ₹ amounts become rupees (रुपये), Indian-grouped numbers become lakh and crore, `%` becomes percent, and links become just the domain. |
| Speech | `speech/tts.ts` | `requestSpeech` calls `POST /api/voice-agent/tts` for raw 24 kHz PCM from Sarvam (`/text-to-speech/stream`, `linear16`, body from `sarvamBody`): the chosen model (Bulbul v4 Flash or v3), voice, speed, pitch, loudness and expressiveness. `scriptLanguage` picks `hi` for Devanagari or `en`, sent as `language_code`. |
| Playback | `pipeline/speaker.ts` | `Speaker` joins waiting pieces in the same language up to 320 chars, keeps at most 2 requests in flight, and schedules PCM chunks on `AudioContext`. |

When voice starts, `POST /api/voice-agent/stt-token` also sends `HEAD` requests to Sarvam (when its key is set) and OpenRouter so TLS connections are warm before the first reply.

The microphone, the voice and the sound cues share one `AudioContext` (`audio.ts`), suspended when nothing uses it. Playback starts 30 ms ahead of the clock and keeps more in hand (up to 120 ms) only after the audio runs dry mid-sentence.

**Prompt order.** The system prompt, rules and history come first and the screen `context()` last, just before the question, so the start of the prompt stays the same between questions and model hosts can cache it. OpenRouter is asked for the fastest host that runs the model at 8 bits or better (`quantizations`), since 4-bit hosts garble tool calls.

**Tools.** The tools of one round run side by side. When every tool in the round has a `reply`, it is spoken at once instead of after the model writes it (about a second sooner); the model still gets its turn for anything more that was asked, told not to repeat the reply. A tool still running after 0.7 s in a spoken answer gets one short "One moment."

## Interruptions and echo

The microphone stays open while `Speaker` plays so the user can interrupt at any time. Browser echo cancellation removes most of the agent's voice, and `session.ts` handles what remains:

- **Echo filtering (`isBargeIn`)**: Words heard while speaking are compared to `Speaker.current`. If 60% or more of the heard words match, they are dropped with `listener.reset()`. For 1.5 s (`ECHO_MS`) after the voice stops, a stricter 85% threshold is used so replies that reuse a word ("yes, an example") still count.
- **Backchannels (`isBackchannel`)**: Short nodding phrases while the agent holds the floor (`ok`, `okay`, `yeah`, `haan ji`, up to 3 words) are ignored so the agent keeps talking.
- **Short words vs. fillers**: A lone filler (`uh`, `hmm`) does not interrupt. A real short word (`no`, `wait`, `why`) stops `Speaker` and aborts the active `streamChat` request.
- **Merging early interruptions**: If the user interrupts during `thinking` before any audio played, `VoiceSession` merges the new words with the earlier question.

## How the gate saves cost

Deepgram bills every second of audio sent to it, including silence. `SpeechGate` (`gate.ts`) keeps quiet rooms free:

- **Opening**: Needs 3 loud frames in a row (120 ms), each at least 12 dB above the room's noise floor and above -52 dB. A click or desk tap does not open it.
- **Pre-roll**: Sends the 600 ms (`PRE_ROLL_MS`) before the gate opened so the start of the first word is kept.
- **Hold**: Stays open for 2000 ms (`HOLD_MS`) after the last loud frame (and while `Listener` still has unended words) so Deepgram hears the pause that ends a turn.
- **Closing**: On Nova-3, sends `{ type: 'Finalize' }` when it shuts so Deepgram returns the last words right away. Flux refuses `Finalize` (it closes the connection), so nothing is sent; releasing push-to-talk sends `ForceEndTurn` instead.
- **Noise floor**: Tracks the quietest frame of the last 3000 ms, so it adapts to a fan within seconds.
- **Idle keep-alive**: While closed, `Listener` keeps the connection open. Nova-3: `{ type: 'KeepAlive' }` every 4 seconds (not billed); new connections send 0.1 s of silence first so Deepgram accepts it. Flux accepts no `KeepAlive` and closes after 60 s without audio, so it gets 0.1 s of silence every 30 s (billed: about USD 0.00003 an idle minute). Up to 8 seconds (200 frames) of speech are buffered if the socket is reconnecting.

Measured in preview: a quiet room sent 0 seconds of audio in 1 minute. A 2.3 s spoken question sent 4.6 s of audio.

## Quiet auto-pause

To stop a noisy room or a forgotten tab from running up bills, `VoiceSession` (`session.ts`) mutes the mic and sets `pausedForQuiet: true` automatically:

- **Noisy room**: Pauses after 2 minutes (`QUIET_PAUSE_MS = 120_000`) if audio keeps going to Deepgram without any recognized words.
- **Idle room**: Pauses after 10 minutes (`IDLE_PAUSE_MS = 600_000`) with no words at all.

## Timing each turn

Every spoken turn is timed from the last loud microphone frame (the end of the user's voice) to the agent's first sound, split into hearing (waiting for the final words), model (to the first written words, tool rounds included), first piece and voice (speech request and playback). `session.timings()` returns the last 20 and `lastTurn` is in the session state. With `configureVoiceAgent({ debug: true })`, or `localStorage['voice-agent-debug'] = '1'`, each turn is logged to the console and shown under the voice screen.

## Measured latencies

Measured in Chrome preview on 26-27 November 2026:

- **End of speech to first sound**: about 1.8 s (about 0.7 s is waiting for final words).
- **Spoken quiz answer (two model rounds)**: about 3.7 s.
- **Interruption stop time**: about 0.6 s.
- **Sarvam first audio**: 0.25 to 0.4 s for most voices, up to 0.8 s cold (measured 28 November 2026).
