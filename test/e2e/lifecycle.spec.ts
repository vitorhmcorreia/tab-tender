import path from 'node:path';
import { chromium, type BrowserContext, type Worker } from '@playwright/test';
import { expect, forgetLeaving, makeDue, open, setSettings, state, tabId, test } from './fixtures.ts';

test('a due timer wakes the background after the browser stopped it', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await expect(ui.locator('.countdown')).toBeVisible();
  await forgetLeaving(worker);
  await ui.evaluate(async () => {
    const { state } = await chrome.storage.local.get<{ state: { timers: { dueAt: number }[] } }>('state');
    state.timers[0]!.dueAt = Date.now() + 1500;
    await chrome.storage.local.set({ state });
    await chrome.alarms.create('tick', { when: Date.now() + 1500 });
  });
  const cdp = await context.newCDPSession(ui);
  await cdp.send('ServiceWorker.enable');
  const stopped = new Promise<void>((resolve) =>
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      if (versions.some((v) => v.runningStatus === 'stopped')) resolve();
    }),
  );
  await cdp.send('ServiceWorker.stopAllWorkers');
  await stopped;
  await expect.poll(() => site.hits('/a')).toBe(2);
});

test('timers survive a browser restart', async ({ site }, info) => {
  const extension = path.resolve('dist/chromium');
  const launch = (): Promise<BrowserContext> =>
    chromium.launchPersistentContext(info.outputPath('profile'), {
      channel: 'chromium',
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
  const background = async (context: BrowserContext): Promise<Worker> =>
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));

  let context = await launch();
  let worker = await background(context);
  await setSettings(worker, () => undefined);
  await open(context, site.url('/a'));
  const before = await tabId(worker, site.url('/a'));
  await worker.evaluate(
    async ([tab, url]) => {
      const timer = {
        tabId: tab,
        url,
        origin: 'tab',
        ruleId: null,
        intervalSec: 300,
        dueAt: Date.now() + 300_000,
      };
      const rest = { hold: null, evenWhenViewing: false, lastRefreshAt: null, stopped: false };
      await chrome.storage.local.set({
        state: { timers: [{ ...timer, ...rest }], orphans: [], pausedAt: null },
      });
    },
    [before, site.url('/a')] as const,
  );
  await context.close();

  context = await launch();
  worker = await background(context);
  await expect.poll(async () => (await state(worker)).orphans.length).toBe(1);
  // The browser brings the tab back a little later, under another id.
  await open(context, site.url('/a'));
  await expect.poll(async () => (await state(worker)).timers.length).toBe(1);
  const after = await tabId(worker, site.url('/a'));
  expect(await state(worker)).toMatchObject({ timers: [{ tabId: after, intervalSec: 300 }], orphans: [] });
  expect(after).not.toBe(before);
  await context.newPage();
  await makeDue(worker);
  await expect.poll(() => site.hits('/a')).toBe(3);
  await context.close();
});

/** Delivers an event as if the browser had sent it; menus and shortcuts can't be clicked in a test. */
const fire = (worker: Worker, api: 'commands' | 'contextMenus', url: string, info: unknown): Promise<void> =>
  worker.evaluate(
    async ([name, address, detail]) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === address);
      const event = name === 'commands' ? chrome.commands.onCommand : chrome.contextMenus.onClicked;
      (event as unknown as { dispatch(...args: unknown[]): void }).dispatch(detail, tab);
    },
    [api, url, info] as const,
  );

test('shortcuts start, stop, save and copy', async ({ context, worker, site }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const url = site.url('/a?id=1&utm_source=x');
  const tab = await open(context, url);
  const badge = async (): Promise<string> =>
    worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), await tabId(worker, url));

  await fire(worker, 'commands', url, 'toggle-timer');
  await expect.poll(badge).toBe('✓');
  await expect.poll(badge).toBe('5m');
  await fire(worker, 'commands', url, 'toggle-timer');
  await expect.poll(async () => (await state(worker)).timers).toEqual([]);

  await fire(worker, 'commands', url, 'copy-link');
  await expect.poll(() => tab.evaluate(() => navigator.clipboard.readText())).toBe(site.url('/a?id=1'));

  await fire(worker, 'commands', url, 'save-tabs');
  await expect
    .poll(() =>
      worker.evaluate(async (u) => (await chrome.bookmarks.search({ url: u })).length, site.url('/a?id=1')),
    )
    .toBe(1);
});

test('the right-click menu sets a timer, excludes a site and copies a link', async ({
  context,
  worker,
  site,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const url = site.url('/a');
  const tab = await open(context, url);
  await fire(worker, 'contextMenus', url, { menuItemId: 'every:600' });
  await expect.poll(async () => (await state(worker)).timers[0]?.intervalSec).toBe(600);
  await fire(worker, 'contextMenus', url, { menuItemId: 'never' });
  await expect.poll(async () => (await state(worker)).timers).toEqual([]);
  await fire(worker, 'contextMenus', url, {
    menuItemId: 'copy-link',
    linkUrl: 'https://e.com/?id=2&fbclid=y',
  });
  await expect.poll(() => tab.evaluate(() => navigator.clipboard.readText())).toBe('https://e.com/?id=2');
});
