import type { Page, Worker } from '@playwright/test';
import { cleanRules } from '../../src/core/clean-rules.ts';
import type { Settings } from '../../src/core/types.ts';
import { api, expect, open, stopBackground, test, type Site } from './fixtures.ts';

test.use({ pageAccess: true });

/** Settings must go through the background here, because it installs the browser's rules. */
async function browseClean(ui: Page, cleaning: Partial<Settings['cleaning']> = {}): Promise<void> {
  const patch = { cleaning: { auto: true, ...cleaning } };
  expect(await api(ui, 'patchSettings', { patch })).toMatchObject({ ok: true });
}
const cleaned = (worker: Worker): Promise<unknown> =>
  worker.evaluate(async () => (await chrome.storage.local.get('cleaned'))['cleaned']);
const panel = async (popup: (tab: Page) => Promise<Page>, tab: Page): Promise<Page> => {
  const ui = await popup(tab);
  await ui.getByRole('tab', { name: 'Tidy' }).click();
  return ui;
};
const visit = async (tab: Page, site: Site, path: string): Promise<string> => {
  await tab.goto(site.url(path));
  return tab.url().replace(site.url(''), '');
};

test('the browser accepts every rule', async ({ context, worker, site, popup }) => {
  const ui = await popup(await open(context, site.url('/a')));
  await browseClean(ui, { extraParams: ['ref', 'promo_*'], leaveAlone: ['shop.com/a/*/b'] });
  const options = { extraParams: ['ref', 'promo_*'], leaveAlone: ['shop.com/a/*/b'] };
  const installed = await worker.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
  expect(installed).toHaveLength(cleanRules(options, false).length);
  await api(ui, 'patchSettings', { patch: { cleaning: { auto: false } } });
  expect(await worker.evaluate(() => chrome.declarativeNetRequest.getDynamicRules())).toEqual([]);
});

test('cleans an address before the site sees it', async ({ context, worker, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await browseClean(ui, { extraParams: ['ref', 'promo_*'], history: true });
  const dirty = '/a?utm_source=x&q=a%20b+c&promo_a=1&utm_medium=y&sig=A%2Bb%3D&fbclid=1&ref=2#top';
  expect(await visit(tab, site, dirty)).toBe('/a?q=a%20b+c&sig=A%2Bb%3D#top');
  expect(site.addresses.filter((x) => /utm|promo|fbclid|ref/.test(x))).toEqual([]);

  await expect.poll(() => cleaned(worker)).toMatchObject({ links: 1, trackers: 5 });
  expect(await cleaned(worker)).toMatchObject({
    history: [{ from: site.url(dirty), to: site.url('/a?q=a%20b+c&sig=A%2Bb%3D#top') }],
  });
});

test('cleans where a redirect leads, and a clicked link', async ({ context, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  await browseClean(await popup(tab));
  expect(await visit(tab, site, '/to?utm_foo=1&id=1')).toBe('/a?id=1');
  await tab.locator('#link').click();
  await tab.waitForURL(site.url('/x?id=1'));
  expect(site.addresses.filter((x) => x.startsWith('/a?utm') || x.startsWith('/x?id=1&'))).toEqual([]);
});

test('changes nothing while it is off, for sent forms, and for sites left alone', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const tab = await open(context, site.url('/a'));
  expect(await visit(tab, site, '/a?utm_source=1')).toBe('/a?utm_source=1');
  const ui = await popup(tab);
  await browseClean(ui, { leaveAlone: ['127.0.0.1/alone'] });
  expect(await visit(tab, site, '/alone?utm_source=1')).toBe('/alone?utm_source=1');
  // Chromium would rewrite the rest of these addresses.
  for (const path of ['/a?wsdl&fbclid=1', '/a?a=1&&b=2&fbclid=1'])
    expect(await visit(tab, site, path)).toBe(path);
  await tab.evaluate(() => {
    const form = document.querySelector('form')!;
    form.method = 'post';
    form.action = '/sent?utm_source=1';
    form.submit();
  });
  await tab.waitForURL(site.url('/sent?utm_source=1'));
  expect(await cleaned(worker)).toBeUndefined();
});

test('gives up on a site that puts the parameter back', async ({ context, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  await browseClean(await popup(tab));
  // The first visit may still end in the browser's error page; the next one must work.
  await tab.goto(site.url('/insists')).catch(() => undefined);
  await expect.poll(() => visit(tab, site, '/insists').catch(() => 'error')).toBe('/insists?fbclid=again');
});

for (const host of ['127.0.0.1', 'plain.test'])
  test(`gives up on a page that puts it back with a changing address, and says so: ${host}`, async ({
    context,
    site,
    popup,
  }) => {
    const tab = await open(context, site.url('/a', host));
    await browseClean(await popup(tab));
    await tab.goto(site.url('/restless', host), { waitUntil: 'commit' });
    await expect.poll(() => tab.url()).toContain('fbclid=1');
    const loads = site.hits('/restless');
    expect(loads).toBeLessThan(30);
    await tab.waitForTimeout(500);
    expect(site.hits('/restless')).toBe(loads);

    const ui = await panel(popup, tab);
    await expect(ui.getByText('This site kept putting trackers back')).toBeVisible();
    await ui.getByRole('button', { name: 'Clean it again' }).click();
    await expect(ui.getByText('Cleaning links here.', { exact: true })).toBeVisible();
    await tab.goto(site.url('/b?utm_source=1', host));
    expect(tab.url()).toBe(site.url('/b', host));
  });

// Each load takes too long for the limit on plain `http`, so this needs the browser's header.
test('gives up on a slow page that puts it back', async ({ context, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  await browseClean(await popup(tab));
  await tab.goto(site.url('/restless-slow'));
  await expect.poll(() => tab.url(), { timeout: 15_000 }).toContain('fbclid=1');
});

test('gives up on a page that also fetches pages ahead of time', async ({ context, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  await browseClean(await popup(tab));
  // Chromium doesn't do it for a page that isn't in view.
  await tab.bringToFront();
  await tab.goto(site.url('/restless-ahead'), { waitUntil: 'commit' });
  // Without this the test would prove nothing.
  await expect.poll(() => site.hits('/ahead')).toBeGreaterThan(1);
  await expect.poll(() => tab.url()).toContain('fbclid=1');
});

test('an update forgets the sites it left alone, in the browser too', async ({ context, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await browseClean(ui);
  await tab.goto(site.url('/restless'), { waitUntil: 'commit' });
  await expect.poll(() => tab.url()).toContain('fbclid=1');
  const rules = (): Promise<number> =>
    ui.evaluate(async () => (await chrome.declarativeNetRequest.getSessionRules()).length);
  await expect.poll(rules).toBe(1);
  // What an update does: the background starts again without its notes, but the rule stays.
  await stopBackground(context, ui);
  await ui.evaluate(() => chrome.storage.session.clear());
  expect(await rules()).toBe(1);
  await api(ui, 'listSets');
  await expect.poll(rules).toBe(0);
});

for (const [host, clicks] of [
  // More than the limit on plain `http`, so this needs the browser's header.
  ['127.0.0.1', 8],
  ['plain.test', 5],
] as const)
  test(`keeps cleaning when a person opens one link again and again: ${host}`, async ({
    context,
    site,
    popup,
  }) => {
    const tab = await open(context, site.url('/a', host));
    await browseClean(await popup(tab));
    for (let i = 0; i < clicks; i++) {
      await tab.goto(site.url('/b?utm_source=1', host));
      expect(tab.url()).toBe(site.url('/b', host));
    }
    for (const [link, clean] of [
      ['#link', '/x?id=1'],
      // Here both the link and the redirect after it bring a tracker.
      ['#mail', '/a?id=1'],
    ] as const) {
      // The same page again, without going back: nothing but the click says it is a person.
      for (let i = 0; i < clicks; i++) {
        const before = site.addresses.length;
        await tab.locator(link).click();
        // The address stays the same, so only the site can tell that it was asked again.
        await expect.poll(() => site.addresses.slice(before)).toContain(clean);
        await tab.waitForURL(site.url(clean, host));
      }
      await tab.goto(site.url('/b', host));
    }
    expect(site.addresses.filter((x) => x.includes('utm'))).toEqual([]);
  });

test('the popup can leave a site alone, and undo it', async ({ context, worker, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  await browseClean(await popup(tab));
  const ui = await panel(popup, tab);
  await ui.getByRole('button', { name: "Don't clean this site" }).click();
  await expect(ui.getByText('Not cleaning links here.')).toBeVisible();
  // The popup shows a change the moment it is stored, just before the browser has the new rules.
  await expect.poll(() => visit(tab, site, '/b?utm_source=1')).toBe('/b?utm_source=1');
  await ui.getByRole('button', { name: 'Undo' }).click();
  await expect(ui.getByText('Cleaning links here.', { exact: true })).toBeVisible();
  await expect.poll(() => visit(tab, site, '/b?utm_source=1')).toBe('/b');
  await expect.poll(() => cleaned(worker)).toMatchObject({ history: [] });
});

test('cleans pasted links and copies them', async ({ context, worker, site, popup }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const ui = await panel(popup, await open(context, site.url('/a')));
  await ui.getByLabel('Clean links from a text').fill('Hello');
  await expect(ui.getByText('No web link found.')).toBeVisible();
  await ui
    .getByLabel('Clean links from a text')
    .fill('Read https://e.com/a?utm_source=x&id=1, then\nhttps://youtu.be/abc?si=2');
  await expect(ui.getByText('Removes 2 trackers')).toBeVisible();
  await ui.getByRole('button', { name: 'Copy 2 links' }).click();
  await expect(ui.getByText('Copied 2 links')).toBeVisible();
  expect(await ui.evaluate(() => navigator.clipboard.readText())).toBe(
    'https://e.com/a?id=1\nhttps://youtu.be/abc',
  );
  await expect.poll(() => cleaned(worker)).toMatchObject({ links: 2, trackers: 2, history: [] });
});

test('settings: the list appears, is copied from, and goes when switched off', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const tab = await open(context, site.url('/a'));
  await browseClean(await popup(tab));
  const page = await open(context, `chrome-extension://${new URL(worker.url()).host}/options.html`);
  await expect(page.getByLabel('Also clean addresses while I browse')).toBeChecked();
  await page.getByLabel('Keep a list of cleaned links').check();
  await expect(
    page.getByText('Links cleaned while you browse, copy or open them appear here.'),
  ).toBeVisible();
  await visit(tab, site, '/a?utm_source=1&id=7');
  await expect(page.locator('.cleaned li')).toHaveCount(1);
  await expect(page.locator('.cleaned li')).toContainText('Removed: utm_source');
  await expect(page.locator('#cleaned-totals')).toHaveText('1 link cleaned · 1 tracker removed');
  await page.getByLabel('Keep a list of cleaned links').uncheck();
  await expect(page.locator('.cleaned li')).toHaveCount(0);
  expect(await cleaned(worker)).toMatchObject({ links: 1, history: [] });
  await page.getByRole('button', { name: 'Clear list and totals' }).click();
  await expect(page.locator('#cleaned-totals')).toHaveText('0 links cleaned · 0 trackers removed');
});

test('the menu opens a clean link next to its page', async ({ context, worker, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  await popup(tab);
  await worker.evaluate(async (link) => {
    const page = (await chrome.tabs.query({})).find((t) => t.url?.endsWith('/a'))!;
    const clicked = chrome.contextMenus.onClicked as unknown as {
      dispatch(info: object, tab: object): void;
    };
    clicked.dispatch({ menuItemId: 'open-link', linkUrl: link }, page);
  }, site.url('/x?id=1&utm_source=mail'));
  await expect.poll(() => context.pages().map((p) => p.url())).toContain(site.url('/x?id=1'));
});

test('access that was asked for cleaning switches on cleaning, and nothing else', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const ui = await popup(await open(context, site.url('/a')));
  const granted = (): Promise<void> =>
    worker.evaluate(() => {
      const event = chrome.permissions.onAdded as unknown as { dispatch(p: object): void };
      event.dispatch({ origins: ['http://*/*', 'https://*/*'] });
    });
  const on = (): Promise<unknown> =>
    worker.evaluate(async () => {
      const { settings: s } = await chrome.storage.local.get<{ settings: Settings }>('settings');
      return [s.cleaning.auto, s.guards.typing];
    });
  // Given in the browser's own settings, for no reason we know.
  await api(ui, 'expectAccess', { purpose: null });
  await granted();
  await expect
    .poll(() => worker.evaluate(async () => 'accessFor' in (await chrome.storage.session.get('accessFor'))))
    .toBe(false);
  expect(await on()).toEqual([false, false]);
  await api(ui, 'expectAccess', { purpose: 'cleaning' });
  await granted();
  await expect.poll(on).toEqual([true, false]);
  await api(ui, 'expectAccess', { purpose: 'typing' });
  await granted();
  await expect.poll(on).toEqual([true, true]);
});
