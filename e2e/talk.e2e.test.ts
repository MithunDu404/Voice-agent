import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Demo, mockServices, startDemo, talkOnce } from './harness.ts';

/*
 * One spoken turn through the demo app, end to end: the microphone (a generated file) goes through the
 * speech gate to "Deepgram", the turn goes to "OpenRouter", which calls the app's own add_task tool, and the
 * reply is spoken by "Sarvam". Every outside service is mocked in the browser (harness.ts).
 */

let demo: Demo;
beforeAll(async () => {
  demo = await startDemo();
});
afterAll(async () => demo?.close());

describe('a spoken turn in the demo app', () => {
  it('hears the user, runs the app tool, and speaks the reply', async () => {
    const page = await demo.browser.newPage();
    const seen = await mockServices(page);
    await page.goto(demo.url);
    await talkOnce(page);

    expect(seen.audioFrames).toBeGreaterThan(5);
    expect(seen.chat[0]).toMatchObject({ model: 'deepseek/deepseek-v4.1-flash', provider: { sort: 'throughput' } });
    expect(seen.chat[0].messages.at(-1)).toMatchObject({ role: 'user', content: 'add call mum' });
    expect(new URL(seen.deepgram[0]).pathname).toBe('/v1/listen');
    await expect.poll(() => seen.tts.map((t) => t.text), { timeout: 10_000 }).toContain('Added call mum.');
    expect(seen.tts[0]).toMatchObject({ model: 'bulbul:v4-flash', voice: 'ishita_enhi_companion' });
    await expect.poll(() => page.locator('.va-root').getByText('Added “call mum”').count()).toBeGreaterThan(0);
    expect(seen.escaped).toEqual([]);
    await page.close();
  });

  it("uses the models chosen in Settings: OpenRouter's, Deepgram Flux and Sarvam v3", async () => {
    const page = await demo.browser.newPage();
    const seen = await mockServices(page);
    await page.addInitScript(() =>
      localStorage.setItem(
        'voice-agent-demo',
        JSON.stringify({ chatModel: 'google/gemini-4-neon', chatSort: 'price', sttModel: 'flux-multi', ttsModel: 'bulbul:v3', voice: 'ritu', voicePitch: 0.1 }),
      ),
    );
    await page.goto(demo.url);
    await talkOnce(page);

    expect(seen.chat[0]).toMatchObject({ model: 'google/gemini-4-neon', provider: { sort: 'price' } });
    const dg = new URL(seen.deepgram[0]);
    expect(dg.pathname).toBe('/v2/listen');
    expect(dg.searchParams.get('model')).toBe('flux-general-multi');
    await expect.poll(() => seen.tts.length, { timeout: 10_000 }).toBeGreaterThan(0);
    expect(seen.tts[0]).toMatchObject({ model: 'bulbul:v3', voice: 'ritu', pitch: 0.1 });
    expect(seen.escaped).toEqual([]);
    await page.close();
  });
});
