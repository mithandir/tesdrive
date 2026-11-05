import { test, expect } from '@playwright/test';

// The server rate-limits PIN logins (5/min), so only the first test logs in through the UI;
// the others reuse its session cookie.
let sessionCookies = null;
async function login(page) {
  if (sessionCookies) {
    await page.context().addCookies(sessionCookies);
    await page.goto('/');
  } else {
    await page.goto('/');
    await page.getByLabel('PIN').fill('1234');
    await page.keyboard.press('Enter');
  }
  await expect(page.getByRole('button', { name: /feed/i })).toBeVisible();
  sessionCookies ??= await page.context().cookies();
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

async function useEngine(page, engine) {
  await page.evaluate((e) => {
    const s = JSON.parse(localStorage.getItem('td.settings') || '{}');
    localStorage.setItem('td.settings', JSON.stringify({ ...s, engine: e }));
  }, engine);
}

// Media time as shown by the controls ("m:ss / m:ss"); works for range and restart-mode audio alike.
async function mediaTime(page) {
  const text = (await page.locator('.controls .time').textContent()) ?? '';
  const m = /^(?:(\d+):)?(\d+):(\d{2})/.exec(text.trim());
  return m ? (Number(m[1] ?? 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]) : 0;
}

const showControls = (page) => page.locator('.controls').evaluate((el) => el.classList.remove('hidden'));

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
    const { AudioClock } = await import('/js/player/audio-clock.js');
    const engine = new WebCodecsEngine({ canvas: document.createElement('canvas'), clock: new AudioClock(document.createElement('audio')) });
    const loading = engine.load({ videoUrl: '/unused' });
    engine.destroy();
    await loading;
    engine.destroy();
  });
});

const ENGINES = ['webcodecs', 'mpeg1'];

for (const engine of ENGINES) {
  test(`multi-track mkv (restart audio) with ${engine}: play and seek`, async ({ page }) => {
    await login(page);
    await useEngine(page, engine);
    await page.goto('/#/watch/fixture/multi');
    await page.getByRole('button', { name: /play/i }).first().click();
    await expect.poll(() => mediaTime(page), { timeout: 20000 }).toBeGreaterThanOrEqual(1);
    await expect.poll(() => canvasHasContent(page), { timeout: 20000 }).toBe(true);
    expect(await page.locator('video').count()).toBe(0);
    expect(await page.locator('audio').evaluate((a) => a.src)).toContain('/media/multi/audio?track=1');

    // +10 s button: the audio stream is re-opened at the target (restart seeking).
    await showControls(page);
    await page.getByRole('button', { name: /forward 10/i }).click();
    await expect.poll(() => mediaTime(page), { timeout: 20000 }).toBeGreaterThanOrEqual(10);
    expect(await page.locator('audio').evaluate((a) => a.src)).toMatch(/start=\d/);
  });

  test(`audio track switch keeps playing near the same position with ${engine}`, async ({ page }) => {
    await login(page);
    await useEngine(page, engine);
    await page.goto('/#/watch/fixture/multi');
    await page.getByRole('button', { name: /play/i }).first().click();
    await expect.poll(() => mediaTime(page), { timeout: 20000 }).toBeGreaterThanOrEqual(2);
    await showControls(page);
    const before = await mediaTime(page);
    await page.getByLabel('Audio track').selectOption({ label: 'Deutsch' });
    await expect.poll(() => page.locator('audio').evaluate((a) => a.src), { timeout: 20000 }).toContain('track=2');
    await expect.poll(() => page.locator('audio').evaluate((a) => a.src)).toMatch(/start=\d/);
    // still (or again) playing, and not restarted from zero
    await expect.poll(() => mediaTime(page), { timeout: 20000 }).toBeGreaterThanOrEqual(before);
    expect(await mediaTime(page)).toBeLessThan(before + 8);
    await expect.poll(() => page.locator('audio').evaluate((a) => a.paused), { timeout: 20000 }).toBe(false);
  });

  test(`subtitles overlay shows the cue at 1s with ${engine}`, async ({ page }) => {
    await login(page);
    await useEngine(page, engine);
    await page.goto('/#/watch/fixture/multi');
    await page.getByRole('button', { name: /play/i }).first().click();
    await expect.poll(() => mediaTime(page), { timeout: 20000 }).toBeGreaterThanOrEqual(1);
    await showControls(page);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByLabel('Subtitles').selectOption({ label: 'English' });
    // click the progress bar at 1/12 of its width -> seek to ~1 s of the 12 s clip
    const bar = page.locator('.progress');
    const box = await bar.boundingBox();
    await bar.click({ position: { x: box.width / 12 + 1, y: box.height / 2 } });
    await expect(page.locator('.subtitle-overlay')).toContainText('Hello subtitle', { timeout: 10000 });
    // the choice is remembered for next time
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('td.settings')).subtitleLang)).toBe('eng');
    await page.getByLabel('Subtitles').selectOption({ label: 'Off' });
    await expect(page.locator('.subtitle-overlay')).toBeHidden();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('td.settings')).subtitleLang)).toBeNull();
  });
}

test('progress is reported: start while playing, stop after leaving', async ({ page }) => {
  await login(page);
  await useEngine(page, 'webcodecs');
  await page.goto('/#/watch/fixture/multi');
  await page.getByRole('button', { name: /play/i }).first().click();
  await expect.poll(() => mediaTime(page), { timeout: 20000 }).toBeGreaterThanOrEqual(1);
  await page.goto('/#/fixture/feed');
  await expect(page.getByRole('heading', { name: 'Feed' })).toBeVisible();
  await expect.poll(async () => {
    const res = await page.request.get('/api/p/fixture/debug/progress');
    const events = (await res.json()).filter((e) => e.id === 'multi').map((e) => e.event);
    return events.includes('start') && events.includes('stop');
  }, { timeout: 10000 }).toBe(true);
  const events = (await (await page.request.get('/api/p/fixture/debug/progress')).json()).filter((e) => e.id === 'multi');
  expect(events[0].event).toBe('start');
  expect(events.at(-1).event).toBe('stop');
  expect(events.at(-1).position).toBeGreaterThan(0);
});

test('folder cards open the folder with its name as heading', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: 'Fixture folder' }).click();
  await expect(page).toHaveURL(/#\/fixture\/channel\/fx-folder$/);
  await expect(page.getByRole('heading', { name: 'Fixture folder' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Multi-track MKV' })).toBeVisible();
  await expect(page.locator('.badge.folder')).toHaveCount(0);
});

test('legacy unscoped routes redirect to the current provider', async ({ page }) => {
  await login(page);
  await page.goto('/#/subs');
  await expect(page).toHaveURL(/#\/fixture\/subs$/);
  await page.goto('/#/channel/fx');
  await expect(page).toHaveURL(/#\/fixture\/channel\/fx$/);
  await page.goto('/#/search?q=demo');
  await expect(page).toHaveURL(/#\/fixture\/search\?q=demo$/);
  await expect(page.getByRole('button', { name: 'Demo test pattern' })).toBeVisible();
});

test('provider switch is hidden when only one provider is usable', async ({ page }) => {
  await login(page);
  await expect(page.locator('.provider-switch')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Feed', exact: true })).toBeVisible();
});

test('provider switch swaps provider, tab labels and not-connected banner', async ({ page }) => {
  const providers = [
    { id: 'youtube', name: 'YouTube', connected: false, connectUrl: '/api/youtube/connect' },
    { id: 'fixture', name: 'Fixture', connected: true },
    { id: 'jellyfin', name: 'Jellyfin', connected: true, loginForm: true, account: 'marius @ Home' },
  ];
  await page.route('**/api/providers', (route) => route.fulfill({ json: providers }));
  await page.route('**/api/p/jellyfin/subscriptions**', (route) => route.fulfill({
    status: 409, json: { error: 'Jellyfin is not connected', code: 'not_connected' },
  }));
  await page.route('**/api/p/jellyfin/feed**', (route) => route.fulfill({
    json: { items: [
      { id: 'm1', title: 'Some Movie', kind: 'video', duration: 5400, progress: 0.4 },
      { id: 'f1', title: 'Show', kind: 'folder' },
    ] },
  }));
  await login(page);
  const sw = page.getByRole('group', { name: 'Provider' });
  await expect(sw.getByRole('button')).toHaveText(['Fixture', 'Jellyfin']);
  await expect(sw.getByRole('button', { name: 'Fixture' })).toHaveAttribute('aria-pressed', 'true');

  await sw.getByRole('button', { name: 'Jellyfin' }).click();
  await expect(page).toHaveURL(/#\/jellyfin\/feed$/);
  await expect(sw.getByRole('button', { name: 'Jellyfin' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Home', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Libraries', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Some Movie' })).toBeVisible();
  await expect(page.locator('.card-progress i')).toHaveAttribute('style', /width:40%/);
  await expect(page.locator('.badge.folder')).toHaveCount(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('td.settings')).provider)).toBe('jellyfin');

  // saved provider survives a reload and legacy URLs follow it
  await page.goto('/#/subs');
  await expect(page).toHaveURL(/#\/jellyfin\/subs$/);
  await expect(page.getByRole('heading', { name: 'Libraries' })).toBeVisible();
  // not connected: the banner names the provider
  await expect(page.getByRole('alert')).toContainText('Jellyfin is not connected');
});

test('settings: jellyfin login form shows errors and connects', async ({ page }) => {
  let connected = false;
  await page.route('**/api/providers', async (route) => {
    const res = await route.fetch();
    const list = await res.json();
    await route.fulfill({ json: list.map((p) => (p.id === 'jellyfin'
      ? { ...p, loginForm: true, connected, account: connected ? 'marius @ Home Jellyfin' : undefined } : p)) });
  });
  let body;
  await page.route('**/api/jellyfin/login', (route) => {
    body = route.request().postDataJSON();
    if (body.password === 'good') { connected = true; return route.fulfill({ status: 204 }); }
    return route.fulfill({ status: 422, json: { error: 'Jellyfin login failed: Invalid username or password', code: 'bad_request' } });
  });
  await login(page);
  await page.goto('/#/settings');
  await page.getByLabel('Server URL').fill('http://jellyfin.local:8096');
  await page.getByLabel('Username').fill('marius');
  await page.getByLabel('Password').fill('bad');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Jellyfin login failed');
  expect(body).toEqual({ url: 'http://jellyfin.local:8096', username: 'marius', password: 'bad' });
  // a failed Jellyfin login must not log the user out of the app
  await expect(page.getByLabel('Server URL')).toBeVisible();

  await page.getByLabel('Password').fill('good');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('marius @ Home Jellyfin')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  await expect(page.getByLabel('Server URL')).toHaveCount(0);
});

test('closing the watch tab reports stop at its current position', async ({ page, context }) => {
  await login(page);
  await useEngine(page, 'webcodecs');
  const before = (await (await page.request.get('/api/p/fixture/debug/progress')).json()).length;
  await page.goto('/#/watch/fixture/multi');
  await page.getByRole('button', { name: /play/i }).first().click();
  await expect.poll(() => mediaTime(page), { timeout: 20000 }).toBeGreaterThanOrEqual(1);
  await page.close();
  await expect.poll(async () => {
    const events = await (await context.request.get('http://localhost:8099/api/p/fixture/debug/progress')).json();
    return events.slice(before).some((e) => e.id === 'multi' && e.event === 'stop' && e.position > 0);
  }).toBe(true);
});

for (const engine of ENGINES) {
  test(`sponsor segment is skipped automatically with ${engine}`, async ({ page }) => {
    await login(page);
    await useEngine(page, engine);
    await page.goto('/#/watch/fixture/demo');
    await page.getByRole('button', { name: /play/i }).first().click();
    await expect(page.locator('.player-toast')).toHaveText('Skipped sponsor', { timeout: 20000 });
    await expect.poll(() => mediaTime(page), { timeout: 10000 }).toBeGreaterThanOrEqual(4);
    await expect(page.locator('.progress-segments i')).toHaveCount(1);
  });
}

test('disabled skip category plays the segment', async ({ page }) => {
  await login(page);
  await page.goto('/#/settings');
  const sponsor = page.getByRole('checkbox', { name: 'Sponsor' });
  await expect(sponsor).toBeChecked();
  await sponsor.uncheck();
  await page.goto('/#/watch/fixture/demo');
  await page.getByRole('button', { name: /play/i }).first().click();
  await expect.poll(() => mediaTime(page), { timeout: 20000 }).toBeGreaterThanOrEqual(5);
  await expect(page.locator('.player-toast')).toBeHidden();
  await expect(page.locator('.progress-segments i')).toHaveCount(0);
});
