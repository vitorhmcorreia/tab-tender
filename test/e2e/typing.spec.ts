import type { Page, Worker } from '@playwright/test';
import { api, expect, graceOver, makeDue, open, setSettings, state, test } from './fixtures.ts';

test.use({ pageAccess: true });

const reason = async (worker: Worker): Promise<string | null | undefined> =>
  (await state(worker)).timers[0]?.hold?.reason;

/** Starts a timer with the typing safeguard on and waits until the page is being watched. */
async function watched(worker: Worker, tab: Page, ui: Page): Promise<void> {
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await expect.poll(() => isWatched(worker, tab.url())).toBe(true);
}
const isWatched = (worker: Worker, url: string): Promise<boolean> =>
  worker.evaluate(async (u) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === u)!;
    // A page that is just reloading can't answer. Then it isn't watched yet.
    const [frame] = await chrome.scripting
      .executeScript({ target: { tabId: tab.id! }, func: () => '__tabTender' in globalThis })
      .catch(() => []);
    return frame?.result ?? false;
  }, url);

/** Long enough never to answer, and just long enough to answer only the second question. */
const STALLS = { never: 7000, late: 2600 };

/** Keeps a page too busy to answer for a while. */
async function stall(tab: Page, ms: number): Promise<void> {
  await tab.evaluate((ms) => {
    setTimeout(() => {
      const end = Date.now() + ms;
      while (Date.now() < end);
    }, 50);
  }, ms);
  await new Promise((resolve) => setTimeout(resolve, 200));
}

for (const field of ['#name', '#note', '#rich']) {
  test(`text in ${field} holds the refresh until it is cleared`, async ({ context, worker, site, popup }) => {
    await setSettings(worker, (s) => (s.guards.typing = true));
    const tab = await open(context, site.url('/a'));
    const ui = await popup(tab);
    await watched(worker, tab, ui);

    await tab.bringToFront();
    await tab.locator(field).pressSequentially('draft');
    await ui.bringToFront();
    await makeDue(worker);
    await expect.poll(() => reason(worker)).toBe('typing');
    expect(site.hits('/a')).toBe(1);

    await tab.bringToFront();
    await tab.locator(field).press('ControlOrMeta+a');
    await tab.locator(field).press('Delete');
    await ui.bringToFront();
    await graceOver(worker);
    await expect.poll(() => site.hits('/a')).toBe(2);
  });
}

test('text typed before the timer was set counts too', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) => (s.guards.typing = true));
  const tab = await open(context, site.url('/a'));
  await tab.locator('#note').fill('written earlier');
  const ui = await popup(tab);
  await watched(worker, tab, ui);
  await makeDue(worker);
  await expect.poll(() => reason(worker)).toBe('typing');
});

test('the page is watched again after each refresh', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) => (s.guards.typing = true));
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await watched(worker, tab, ui);
  await makeDue(worker);
  await expect.poll(() => site.hits('/a')).toBe(2);
  await tab.waitForLoadState();
  await expect.poll(() => isWatched(worker, site.url('/a'))).toBe(true);
});

test('a rich editor written in before the timer was set counts too', async ({
  context,
  worker,
  site,
  popup,
}) => {
  await setSettings(worker, (s) => (s.guards.typing = true));
  const tab = await open(context, site.url('/a'));
  await tab.locator('#rich').pressSequentially('long message');
  const ui = await popup(tab);
  await watched(worker, tab, ui);
  await makeDue(worker);
  await expect.poll(() => reason(worker)).toBe('typing');
});

test('a timer that comes from a new rule is protected too', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) => (s.guards.typing = true));
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  const rule = { id: 'r', pattern: '127.0.0.1/a', action: 'refresh', intervalSec: 60, enabled: true };
  await api(ui, 'patchSettings', { patch: { rules: [rule] } });
  await tab.bringToFront();
  await tab.locator('#note').pressSequentially('draft');
  await ui.bringToFront();
  await makeDue(worker);
  await expect.poll(() => reason(worker)).toBe('typing');
  expect(await tab.locator('#note').inputValue()).toBe('draft');
});

test('a silent video holds the refresh while it plays', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) => (s.guards.typing = true));
  const tab = await open(context, site.url('/a'));
  await tab.evaluate(async () => {
    const canvas = document.createElement('canvas');
    const paint = canvas.getContext('2d')!;
    setInterval(() => paint.fillRect(0, 0, Math.random() * 99, 9), 30);
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = canvas.captureStream();
    document.body.append(video);
    await video.play();
  });
  const ui = await popup(tab);
  await watched(worker, tab, ui);
  await makeDue(worker);
  await expect.poll(() => reason(worker)).toBe('audio');
  expect(site.hits('/a')).toBe(1);
});

test('the popup offers the safeguard once a timer runs', async ({ context, worker, site, popup }) => {
  const ui = await popup(await open(context, site.url('/a')));
  await expect(ui.getByRole('button', { name: 'Turn on' })).toHaveCount(0);
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await ui.getByRole('button', { name: 'Turn on' }).click();
  await expect(ui.getByText('Refreshes will wait for unsent text')).toBeVisible();
  const on = await worker.evaluate(async () => {
    const { settings } = await chrome.storage.local.get<{ settings: { guards: { typing: boolean } } }>(
      'settings',
    );
    return settings.guards.typing;
  });
  expect(on).toBe(true);
});

test('closing saved tabs spares the one with a draft', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) => {
    s.guards.typing = true;
    s.save.closeAfter = true;
  });
  const draft = await open(context, site.url('/draft'));
  await draft.locator('#note').fill('half a letter');
  const ui = await popup(await open(context, site.url('/b')));
  await ui.getByRole('tab', { name: 'Save' }).click();
  await ui.getByRole('button', { name: /^Save 2 tabs/ }).click();
  await expect(ui.getByText('Closed 1 tab. 1 tab stayed open')).toBeVisible();
  expect(await draft.locator('#note').inputValue()).toBe('half a letter');
});

for (const [when, ms] of Object.entries(STALLS)) {
  test(`closing saved tabs spares one that does not answer in time: ${when}`, async ({
    context,
    worker,
    site,
    popup,
  }) => {
    await setSettings(worker, (s) => {
      s.guards.typing = true;
      s.save.closeAfter = true;
    });
    const draft = await open(context, site.url('/draft'));
    await draft.locator('#note').fill('half a letter');
    const ui = await popup(await open(context, site.url('/b')));
    await ui.getByRole('tab', { name: 'Save' }).click();
    await stall(draft, ms);
    await ui.getByRole('button', { name: /^Save 2 tabs/ }).click();
    await expect(ui.getByText('Closed 1 tab. 1 tab stayed open')).toBeVisible({ timeout: 10_000 });
    expect(await draft.locator('#note').inputValue()).toBe('half a letter');
  });
}

test('"Refresh all open tabs now" spares the tab with a draft', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) => (s.guards.typing = true));
  const draft = await open(context, site.url('/draft'));
  await draft.locator('#note').fill('half a letter');
  const ui = await popup(await open(context, site.url('/b')));
  await ui.getByRole('button', { name: 'Refresh all open tabs now' }).click();
  await expect(ui.getByText('Refreshed 1 tab. Skipped: 1 playing or with unsent text.')).toBeVisible();
  await expect.poll(() => site.hits('/b')).toBe(2);
  expect(site.hits('/draft')).toBe(1);
  expect(await draft.locator('#note').inputValue()).toBe('half a letter');
});

for (const [when, ms] of Object.entries(STALLS)) {
  test(`"Refresh all open tabs now" spares a page that does not answer in time: ${when}`, async ({
    context,
    worker,
    site,
    popup,
  }) => {
    await setSettings(worker, (s) => (s.guards.typing = true));
    const draft = await open(context, site.url('/draft'));
    await draft.locator('#note').fill('half a letter');
    const ui = await popup(await open(context, site.url('/b')));
    await stall(draft, ms);
    await ui.getByRole('button', { name: 'Refresh all open tabs now' }).click();
    await expect(ui.getByText('Refreshed 1 tab. Skipped: 1')).toBeVisible({ timeout: 10_000 });
    expect(await draft.locator('#note').inputValue()).toBe('half a letter');
    expect(site.hits('/draft')).toBe(1);
  });
}

test('"Refresh all open tabs now" stops asking once the safeguard is on', async ({
  context,
  site,
  popup,
}) => {
  const ui = await popup(await open(context, site.url('/a')));
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await ui.getByRole('button', { name: 'Refresh all open tabs now' }).click();
  await expect(ui.getByRole('button', { name: 'Unsent text will be lost' })).toBeVisible();
  await ui.getByRole('button', { name: 'Turn on' }).click();
  await expect(ui.getByRole('button', { name: 'Refresh all open tabs now' })).toBeVisible();
});

test('a tab whose rule was stopped is not watched', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) => {
    s.guards.typing = true;
    s.rules.push({ id: 'r', pattern: '127.0.0.1/a', action: 'refresh', intervalSec: 60, enabled: true });
  });
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await ui.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(ui.getByRole('button', { name: 'Start again' })).toBeVisible();
  await tab.goto(site.url('/a/2'));
  await expect.poll(async () => (await state(worker)).timers[0]?.url).toBe(site.url('/a/2'));
  await tab.waitForTimeout(500);
  expect(await isWatched(worker, site.url('/a/2'))).toBe(false);
});
