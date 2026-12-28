import { expect, open, test } from './fixtures.ts';

test('the browser accepts every suggested shortcut', async ({ worker }) => {
  const commands = await worker.evaluate(() => chrome.commands.getAll());
  expect(commands).toHaveLength(4);
  expect(commands.filter((c) => !c.shortcut)).toEqual([]);
});

test('pages load all their files and log no errors', async ({ context, worker, site, popup }) => {
  const problems: string[] = [];
  context.on('requestfailed', (r) => problems.push(`failed: ${r.url()}`));
  context.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  const ui = await popup(await open(context, site.url('/a')));
  for (const name of ['Save', 'Tidy', 'Refresh']) await ui.getByRole('tab', { name }).click();
  const styled = (): Promise<string> => ui.evaluate(() => getComputedStyle(document.body).display);
  expect(await styled()).toBe('flex');
  await ui.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
  await expect(ui.getByRole('heading', { name: 'Backup' })).toBeVisible();
  expect(await styled()).toBe('grid');
  expect(problems.filter((p) => !p.includes('favicon.ico'))).toEqual([]);
});

test('settings: rules can be added, checked and removed', async ({ context, worker, site }) => {
  await open(context, site.url('/a'));
  const page = await open(context, `chrome-extension://${new URL(worker.url()).host}/options.html`);
  const form = page.locator('form.rule');
  await form.getByLabel('Address').fill('two words');
  await form.getByRole('button', { name: 'Add rule' }).click();
  await expect(page.getByRole('alert')).toContainText("That isn't an address");
  await form.getByLabel('Address').fill('127.0.0.1');
  await expect(form.getByText('1 open tab')).toBeVisible();
  await form.getByRole('button', { name: 'Add rule' }).click();
  await expect(page.locator('ol.rules li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Delete the rule for 127.0.0.1' }).click();
  await expect(page.getByText('No rules yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('ol.rules li')).toHaveCount(1);
});

test('settings: shows what cleaning would remove', async ({ context, worker }) => {
  const page = await open(context, `chrome-extension://${new URL(worker.url()).host}/options.html`);
  await page.getByLabel('Try a link').fill('https://e.com/?id=1&utm_source=x');
  await expect(page.locator('.result')).toContainText('https://e.com/?id=1');
  await expect(page.locator('.result')).toContainText('Removed: utm_source');
});

test('settings: shows the parameters removed by default', async ({ context, worker }) => {
  const page = await open(context, `chrome-extension://${new URL(worker.url()).host}/options.html`);
  const list = page.locator('details.built-in');
  await expect(list.getByText('fbclid', { exact: true })).toBeHidden();
  await list.getByText('Parameters removed by default').click();
  await expect(list.getByText('fbclid', { exact: true })).toBeVisible();
  await expect(list.getByText('youtube.com, youtu.be')).toBeVisible();
  await expect(list.getByText('but not while you browse')).toContainText('guccounter');
  // Saving a setting draws the page again, which must not close the list.
  await page.getByLabel('Also remove these parameters').fill('promo_*');
  await page.getByLabel('Never clean these sites').focus();
  await expect(page.locator('#toast')).toHaveText('Saved');
  await expect(list.getByText('fbclid', { exact: true })).toBeVisible();
});
