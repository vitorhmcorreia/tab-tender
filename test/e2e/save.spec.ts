import type { Worker } from '@playwright/test';
import { api, expect, open, setSettings, test } from './fixtures.ts';

const folder = (worker: Worker): Promise<{ title: string; urls: string[] }[]> =>
  worker.evaluate(async () => {
    const parents = (await chrome.bookmarks.search({ title: 'Tab Tender' })).filter((n) => !n.url);
    if (parents.length !== 1) return parents.map((p) => ({ title: p.title, urls: ['more than one folder'] }));
    const [tree] = await chrome.bookmarks.getSubTree(parents[0]!.id);
    return tree!.children!.map((s) => ({ title: s.title, urls: (s.children ?? []).map((c) => c.url!) }));
  });

test('saves the window with clean links, without repeats, and undoes it', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const tab = await open(context, site.url('/a?id=1&utm_source=x'));
  await open(context, site.url('/a?id=1'));
  await open(context, site.url('/b'));
  const ui = await popup(tab);
  await ui.getByRole('tab', { name: 'Save' }).click();
  await expect(ui.getByText('Removes 1 tracker')).toBeVisible();
  await ui.getByLabel('Folder name').fill('Research');
  await ui.getByRole('button', { name: 'Save 2 tabs to bookmarks' }).click();
  await expect(ui.getByText('Saved 2 tabs to “Research”')).toBeVisible();
  expect(await folder(worker)).toEqual([{ title: 'Research', urls: [site.url('/a?id=1'), site.url('/b')] }]);

  await ui.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => folder(worker)).toEqual([]);
});

test('saving again under the same name only adds what is new', async ({ context, worker, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await ui.getByRole('tab', { name: 'Save' }).click();
  await ui.getByLabel('Folder name').fill('Research');
  await ui.getByRole('button', { name: /^Save 1 tab/ }).click();
  await expect(ui.getByText('Saved 1 tab to')).toBeVisible();
  await open(context, site.url('/b'));
  await ui.getByLabel('Folder name').fill('Research');
  // The preview knows what the folder already holds.
  await ui.getByRole('button', { name: /^Save 1 tab/ }).click();
  await expect
    .poll(() => folder(worker))
    .toEqual([{ title: 'Research', urls: [site.url('/a'), site.url('/b')] }]);

  // Undoing the second save must not take the first one with it.
  await ui.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => folder(worker)).toEqual([{ title: 'Research', urls: [site.url('/a')] }]);
});

test('closes saved tabs when asked, and undo brings them back', async ({ context, worker, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  await open(context, site.url('/b'));
  const ui = await popup(tab);
  await ui.getByRole('tab', { name: 'Save' }).click();
  await ui.getByLabel('Close tabs once saved').check();
  await expect(ui.getByLabel('Close tabs once saved')).toBeChecked();
  await ui.getByRole('button', { name: /^Save 2 tabs/ }).click();
  const urls = (): Promise<string[]> =>
    worker.evaluate(async () =>
      (await chrome.tabs.query({})).map((t) => t.url!).filter((u) => u.startsWith('http')),
    );
  await expect.poll(urls).toEqual([]);
  await ui.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await urls()).sort()).toEqual([site.url('/a'), site.url('/b')]);
  expect(await folder(worker)).toEqual([]);
});

test('opens a saved set in a new window', async ({ context, worker, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  await open(context, site.url('/b'));
  const ui = await popup(tab);
  await ui.getByRole('tab', { name: 'Save' }).click();
  await ui.getByLabel('Folder name').fill('Set');
  await ui.getByRole('button', { name: /^Save 2 tabs/ }).click();
  await ui.getByRole('button', { name: 'Open in a new window: Set' }).click();
  await expect
    .poll(() =>
      worker.evaluate(async () =>
        (await chrome.windows.getAll({ populate: true })).map((w) => w.tabs!.length),
      ),
    )
    .toContain(2);
  await expect.poll(() => [site.hits('/a'), site.hits('/b')]).toEqual([2, 2]);
});

test('closes duplicates and brings them back', async ({ context, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  await open(context, site.url('/a?utm_source=x'));
  await open(context, site.url('/a'));
  const ui = await popup(tab);
  await ui.getByRole('tab', { name: 'Tidy' }).click();
  await ui.getByRole('button', { name: 'Close 2 duplicates' }).click();
  await expect(ui.getByText('No page is open twice.')).toBeVisible();
  await ui.getByRole('button', { name: 'Undo' }).click();
  await expect(ui.getByRole('button', { name: 'Close 2 duplicates' })).toBeVisible();
});

test('copies clean links as Markdown', async ({ context, site, popup }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const ui = await popup(await open(context, site.url('/a?utm_source=x')));
  await ui.getByRole('tab', { name: 'Tidy' }).click();
  await ui.getByRole('radio', { name: 'Markdown' }).check();
  await ui.getByRole('button', { name: 'Copy 1 link' }).click();
  await expect(ui.getByText('Copied 1 link')).toBeVisible();
  expect(await ui.evaluate(() => navigator.clipboard.readText())).toBe(`[Page /a](${site.url('/a')})`);
  await expect
    .poll(() => ui.evaluate(async () => (await chrome.storage.local.get('cleaned'))['cleaned']))
    .toMatchObject({ links: 1, trackers: 1 });
});

test('two quick saves make one folder, and the second keeps the first undo', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const ui = await popup(await open(context, site.url('/a')));
  const save = { scope: null, name: 'S', unticked: [] };
  await Promise.all([api(ui, 'save', save), api(ui, 'save', save)]);
  expect(await folder(worker)).toEqual([{ title: 'S', urls: [site.url('/a')] }]);
  await api(ui, 'undo');
  expect(await folder(worker)).toEqual([]);
});

test('says what it closed when everything was saved already', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) => (s.save.closeAfter = false));
  const ui = await popup(await open(context, site.url('/a')));
  await ui.getByRole('tab', { name: 'Save' }).click();
  await ui.getByLabel('Folder name').fill('S');
  await ui.getByRole('button', { name: /^Save 1 tab/ }).click();
  await expect(ui.getByText('Saved 1 tab to')).toBeVisible();
  await ui.getByLabel('Folder name').fill('S');
  await expect(ui.getByRole('button', { name: 'Nothing to save' })).toBeDisabled();
  await api(ui, 'patchSettings', { patch: { save: { closeAfter: true } } });
  expect(await api(ui, 'save', { scope: null, name: 'S', unticked: [] })).toMatchObject({
    value: { saved: 0, closed: 1, present: 1 },
  });
  await api(ui, 'undo');
  await expect.poll(() => context.pages().filter((p) => p.url() === site.url('/a')).length).toBe(1);
});

test('after undoing a save, the same tabs can be saved again', async ({ context, worker, site, popup }) => {
  const ui = await popup(await open(context, site.url('/a')));
  await ui.getByRole('tab', { name: 'Save' }).click();
  await ui.getByRole('button', { name: /^Save 1 tab/ }).click();
  await expect(ui.getByRole('button', { name: 'Nothing to save' })).toBeVisible();
  await ui.getByRole('button', { name: 'Undo' }).click();
  await expect(ui.getByText('Sets you save appear here')).toBeVisible();
  await ui.getByRole('button', { name: /^Save 1 tab/ }).click();
  await expect.poll(async () => (await folder(worker)).map((f) => f.urls)).toEqual([[site.url('/a')]]);
});
