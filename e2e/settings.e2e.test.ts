import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Demo, mockServices, startDemo } from './harness.ts';

/*
 * The provider settings in the demo app, driven like a user would: compare and choose an OpenRouter model, a
 * Deepgram model and a Sarvam model and voice, with the mouse and with the keyboard alone. Screenshots of each
 * page go to .cache/screens, light and dark, wide and phone-sized, to look at.
 */

const SHOTS = fileURLToPath(new URL('../.cache/screens/', import.meta.url));
let demo: Demo;
beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  demo = await startDemo();
});
afterAll(async () => demo?.close());

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('voice-agent-demo') ?? '{}'));
/** Segmented controls are radio buttons drawn as buttons: the user clicks the label. */
const seg = (page: Page, label: string) => page.locator('label.va-seg-btn').getByText(label, { exact: true }).click();
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });

async function openSettings(page: Page, opts: { dark?: boolean; width?: number } = {}) {
  await page.setViewportSize({ width: opts.width ?? 760, height: 900 });
  await page.emulateMedia({ colorScheme: opts.dark ? 'dark' : 'light' });
  const seen = await mockServices(page);
  await page.goto(demo.url);
  await page.getByRole('button', { name: 'Voice settings' }).click();
  await expect.poll(() => page.locator('.va-service').count()).toBe(3);
  return seen;
}

describe('provider settings', () => {
  it('shows the three services with their model, price and key status, and a cost estimate', async () => {
    const page = await demo.browser.newPage();
    const seen = await openSettings(page);
    const cards = page.locator('.va-service');
    await expect.poll(() => cards.nth(0).textContent()).toContain('DeepSeek V4.1 Flash');
    expect(await cards.nth(0).textContent()).toContain('$0.12 read / $0.48 written per 1M tokens');
    expect(await cards.nth(1).textContent()).toContain('Nova-3 Multilingual');
    expect(await cards.nth(1).textContent()).toContain('USD 0.0071 a minute of speech, key terms included');
    expect(await cards.nth(2).textContent()).toContain('Ishita, companion');
    expect(await cards.nth(2).textContent()).toContain('₹2 (USD 0.023) per 1,000 characters');
    for (let i = 0; i < 3; i++) expect(await cards.nth(i).textContent()).toContain('Key on the server');
    expect(await page.locator('.va-estimate-total').textContent()).toMatch(/A 10-minute conversation costs about USD 0\.\d+ with these choices\./);
    await shot(page, '1-overview-light');
    expect(seen.escaped).toEqual([]);
    await page.close();
  });

  it('compares OpenRouter models side by side and chooses one', async () => {
    const page = await demo.browser.newPage();
    const seen = await openSettings(page);
    await page.locator('.va-service').nth(0).click();
    await expect.poll(() => page.locator('.va-model-row').count()).toBe(12);
    // Batch-only models are left out: the fixture has 13 models, one of them :batch.
    expect(await page.locator('.va-chooser-hint').first().textContent()).toContain('12 of 12 models');
    expect(await page.locator('.va-chosen').textContent()).toContain('DeepSeek V4.1 Flash');

    await page.getByRole('button', { name: 'Show the companies that run it' }).click();
    await expect.poll(() => page.locator('.va-chosen tbody tr').count()).toBe(8);

    await page.getByPlaceholder(/Search by name or company/).fill('gemini');
    await expect.poll(() => page.locator('.va-model-row').count()).toBe(2);
    await page.getByPlaceholder(/Search by name or company/).fill('');
    await page.locator('.va-model-row', { hasText: 'Gemini 4 Neon' }).getByLabel('Compare').check();
    await page.locator('.va-model-row', { hasText: 'Claude Haiku 5.5' }).getByLabel('Compare').check();
    await expect.poll(() => page.locator('.va-table-compare thead th').count()).toBe(2);
    expect(await page.locator('.va-table-compare').textContent()).toContain('100 spoken answers');
    await shot(page, '2-openrouter-compare');

    await page.locator('.va-table-compare').getByRole('button', { name: 'Choose' }).first().click();
    expect((await saved(page)).chatModel).toBe('google/gemini-4-neon');
    expect(await page.locator('.va-chosen').textContent()).toContain('Gemini 4 Neon');
    expect(await page.locator('.va-badge-warn').first().textContent()).toBe('Always thinks first');

    await seg(page, 'Cheapest');
    expect((await saved(page)).chatSort).toBe('price');
    await page.getByLabel('Free', { exact: true }).check();
    await expect.poll(() => page.locator('.va-model-row').count()).toBe(2);

    await page.getByRole('button', { name: 'All settings' }).click();
    await expect.poll(() => page.locator('.va-service').nth(0).textContent()).toContain('Gemini 4 Neon');
    expect(seen.escaped).toEqual([]);
    await page.close();
  });

  it('chooses a Deepgram model, its language and how long it waits', async () => {
    const page = await demo.browser.newPage();
    await openSettings(page);
    await page.locator('.va-service').nth(1).click();
    await expect.poll(() => page.locator('.va-card-pick').count()).toBe(4);
    await page.getByRole('radio', { name: /Nova-3, one language/ }).check();
    await page.getByLabel('Language', { exact: true }).selectOption('en-IN');
    await seg(page, 'Patient');
    expect(await page.getByText(/Nova-3 ends a turn after 700 ms of silence/).count()).toBe(1);
    await page.getByRole('radio', { name: /Flux Multilingual/ }).check();
    expect(await page.getByText(/Flux ends a turn when it is 85% sure/).count()).toBe(1);
    await page.getByLabel('Key terms').uncheck();
    expect(await saved(page)).toMatchObject({ sttModel: 'flux-multi', sttLanguage: 'en-IN', turnWait: 'patient', keyterms: false });
    await shot(page, '3-deepgram');
    await page.getByRole('button', { name: 'All settings' }).click();
    expect(await page.locator('.va-service').nth(1).textContent()).toContain('USD 0.0078 a minute of speech');
    await page.close();
  });

  it('chooses a Sarvam model, finds a voice, and shapes how it sounds', async () => {
    const page = await demo.browser.newPage();
    await openSettings(page);
    await page.locator('.va-service').nth(2).click();
    expect(await page.locator('.va-chooser-hint').first().textContent()).toMatch(/\d+ of 191 voices/);
    await seg(page, 'Male');
    await seg(page, 'Hindi');
    await page.getByPlaceholder(/Search by name or style/).fill('customer');
    await page.getByRole('radio', { name: /^Shubh Male, Hindi.*customer care/ }).check();
    expect((await saved(page)).voice).toBe('shubh_hi_customer');
    await page.getByRole('slider', { name: 'Pitch' }).fill('0.2');
    expect((await saved(page)).voicePitch).toBeCloseTo(0.2);
    await page.getByRole('button', { name: 'Set pitch back to normal' }).click();
    expect((await saved(page)).voicePitch).toBe(0);
    await page.getByPlaceholder(/Search by name or style/).fill('');
    await shot(page, '4-sarvam-v4');

    await page.getByRole('radio', { name: /Bulbul v3/ }).check();
    expect(await saved(page)).toMatchObject({ ttsModel: 'bulbul:v3', voice: 'ishita' });
    expect(await page.locator('.va-chooser-hint').first().textContent()).toMatch(/of 37 voices/);
    await page.getByRole('button', { name: 'All settings' }).click();
    expect(await page.locator('.va-service').nth(2).textContent()).toContain('₹3');
    await page.close();
  });

  it('works with the keyboard alone, and focus lands where the user is', async () => {
    const page = await demo.browser.newPage();
    await openSettings(page);
    await page.locator('.va-service').nth(1).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toContain('Hearing');
    // Arrow keys move between the models, as in any radio group.
    await page.getByRole('radio', { name: /Nova-3 Multilingual/ }).focus();
    await page.keyboard.press('ArrowDown');
    expect((await saved(page)).sttModel).toBe('nova-3');
    await page.getByRole('button', { name: 'All settings' }).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toContain('va-service');
    expect(await page.evaluate(() => document.activeElement?.textContent)).toContain('Hearing');
    await page.close();
  });

  it('reads well in dark mode and on a phone', async () => {
    const dark = await demo.browser.newPage();
    await openSettings(dark, { dark: true });
    await shot(dark, '5-overview-dark');
    await dark.locator('.va-service').nth(0).click();
    await expect.poll(() => dark.locator('.va-model-row').count()).toBe(12);
    await shot(dark, '6-openrouter-dark');
    await dark.close();

    const phone = await demo.browser.newPage();
    await openSettings(phone, { width: 390 });
    await shot(phone, '7-overview-phone');
    await phone.locator('.va-service').nth(0).click();
    await expect.poll(() => phone.locator('.va-model-row').count()).toBe(12);
    // Nothing is wider than the screen.
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await shot(phone, '8-openrouter-phone');
    await phone.locator('.va-page-back').click();
    await phone.locator('.va-service').nth(2).click();
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await shot(phone, '9-sarvam-phone');
    await phone.close();
  });
});
