import { test, expect } from '@playwright/test';

async function login(page) {
  await page.goto('/');
  await page.getByLabel('PIN').fill('1234');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /feed/i })).toBeVisible();
}

async function canvasHasContent(page) {
  return page.evaluate(() => {
    const c = document.querySelector('canvas.player-canvas');
    if (!c || !c.width) return false;
    const tmp = document.createElement('canvas');
    tmp.width = 64;
    tmp.height = 36;
    const ctx = tmp.getContext('2d');
    ctx.drawImage(c, 0, 0, 64, 36);
    const d = ctx.getImageData(0, 0, 64, 36).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    return sum / (d.length / 4) > 30;
  });
}

const audioTime = (page) => page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0);

for (const engine of ['webcodecs', 'mpeg1']) {
  test(`plays fixture with ${engine} engine`, async ({ page }) => {
    await login(page);
    await page.evaluate((e) => {
      const s = JSON.parse(localStorage.getItem('td.settings') || '{}');
      localStorage.setItem('td.settings', JSON.stringify({ ...s, engine: e }));
    }, engine);
    await page.goto('/#/watch/fixture/demo');
    await page.getByRole('button', { name: /play/i }).first().click();
    await expect.poll(() => audioTime(page), { timeout: 20000 }).toBeGreaterThan(1);
    await expect.poll(() => canvasHasContent(page), { timeout: 20000 }).toBe(true);
    expect(await page.locator('video').count()).toBe(0);

    // Pausing must release the fallback socket and allow playback to resume.
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    const pausedAt = await audioTime(page);
    await page.waitForTimeout(250);
    expect(await audioTime(page)).toBeCloseTo(pausedAt, 1);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => audioTime(page), { timeout: 20000 }).toBeGreaterThan(pausedAt + 0.3);
    await expect.poll(() => canvasHasContent(page)).toBe(true);

    // Seek with the on-screen controls.
    const before = await audioTime(page);
    await page.locator('.controls').evaluate((el) => el.classList.remove('hidden'));
    await page.getByRole('button', { name: /forward 10/i }).click();
    await expect.poll(() => audioTime(page), { timeout: 10000 }).toBeGreaterThan(before + 2);
  });
}

test('wrong pin is rejected', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('PIN').fill('9999');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/wrong pin/i)).toBeVisible();
});

test('probe page renders', async ({ page }) => {
  await page.goto('/probe/');
  await expect(page.getByText(/VideoDecoder/)).toBeVisible();
});

test('WebCodecs teardown cancels a pending decoder import', async ({ page }) => {
  await page.route('**/vendor/mediabunny.mjs', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: 'export class Input { constructor() { throw new Error("Input created after teardown"); } } export class UrlSource {} export class CanvasSink {} export const ALL_FORMATS = [];',
  }));
  await page.goto('/probe/');
  await page.evaluate(async () => {
    const { WebCodecsEngine } = await import('/js/player/engine-webcodecs.js');
    const engine = new WebCodecsEngine({ canvas: document.createElement('canvas'), audio: document.createElement('audio') });
    const loading = engine.load({ videoUrl: '/unused' });
    engine.destroy();
    await loading;
    engine.destroy();
  });
});
