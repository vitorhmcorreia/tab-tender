import { expect, makeDue, open, setSettings, state, tabId, test } from './fixtures.ts';

const reasons = async (worker: Parameters<typeof state>[0]): Promise<(string | null)[]> =>
  (await state(worker)).timers.map((t) => t.hold?.reason ?? null);

test('a timer refreshes a background tab and starts over', async ({ context, worker, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await expect(ui.locator('.countdown')).toHaveText(/^(5:00|4:5\d)$/);

  await makeDue(worker);
  await expect.poll(() => site.hits('/a')).toBe(2);
  const [timer] = (await state(worker)).timers;
  expect(timer!.dueAt).toBeGreaterThan(Date.now() + 290_000);
  expect(timer!.lastRefreshAt).not.toBeNull();
});

test('a tab being viewed waits, then refreshes as soon as it is left', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await expect(ui.locator('.countdown')).toBeVisible();
  await tab.bringToFront();
  await makeDue(worker);
  await expect.poll(() => reasons(worker)).toEqual(['viewing']);
  const id = await tabId(worker, site.url('/a'));
  const amber = [154, 91, 0, 255];
  await expect
    .poll(() => worker.evaluate((x) => chrome.action.getBadgeBackgroundColor({ tabId: x }), id))
    .toEqual(amber);
  expect(site.hits('/a')).toBe(1);

  await ui.bringToFront();
  await expect.poll(() => site.hits('/a')).toBe(2);
  expect(await reasons(worker)).toEqual([null]);
});

test('"also refresh while viewing" overrides that for one tab', async ({ context, worker, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await ui.getByLabel("Also refresh while I'm viewing it").check();
  await expect.poll(async () => (await state(worker)).timers[0]?.evenWhenViewing).toBe(true);
  await tab.bringToFront();
  await makeDue(worker);
  await expect.poll(() => site.hits('/a')).toBe(2);
});

test('all tabs: skips pinned and excluded ones', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) =>
    s.rules.push({ id: 'n', pattern: '127.0.0.1/never', action: 'never', intervalSec: 60, enabled: true }),
  );
  const tab = await open(context, site.url('/a'));
  await open(context, site.url('/b'));
  await open(context, site.url('/never'));
  await open(context, site.url('/pinned'));
  await worker.evaluate(
    (id) => chrome.tabs.update(id, { pinned: true }),
    await tabId(worker, site.url('/pinned')),
  );

  const ui = await popup(tab);
  await ui.getByRole('radio', { name: 'This window' }).check();
  await expect(ui.getByText('Applies to 2 tabs')).toContainText('1 pinned, 1 excluded');
  await ui.getByRole('button', { name: '10m', exact: true }).click();
  await expect(ui.getByText('Refreshing 2 tabs every 10m')).toBeVisible();

  await makeDue(worker);
  await expect.poll(() => [site.hits('/a'), site.hits('/b')]).toEqual([2, 2]);
  expect([site.hits('/never'), site.hits('/pinned')]).toEqual([1, 1]);

  await ui.getByRole('button', { name: 'Stop all' }).click();
  await expect.poll(async () => (await state(worker)).timers).toEqual([]);
});

test('rules start and stop with the address, and "never" ends a running timer', async ({
  context,
  worker,
  site,
  popup,
}) => {
  await setSettings(worker, (s) =>
    s.rules.push({ id: 'r', pattern: '127.0.0.1/auto', action: 'refresh', intervalSec: 60, enabled: true }),
  );
  const tab = await open(context, site.url('/auto/1'));
  await expect.poll(async () => (await state(worker)).timers.map((t) => t.origin)).toEqual(['rule']);
  await tab.goto(site.url('/other'));
  await expect.poll(async () => (await state(worker)).timers).toEqual([]);

  const ui = await popup(tab);
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await expect(ui.locator('.countdown')).toBeVisible();
  await ui.getByRole('button', { name: 'this page' }).click();
  await expect(ui.getByText('Never refreshed, because of the rule')).toBeVisible();
  expect((await state(worker)).timers).toEqual([]);
});

test('pausing stops everything and resuming keeps the time left', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await ui.getByRole('button', { name: 'Pause all timers' }).click();
  await expect(ui.getByText('All timers are paused.')).toBeVisible();
  await makeDue(worker);
  await ui.waitForTimeout(400);
  expect(site.hits('/a')).toBe(1);
  await ui.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect.poll(() => site.hits('/a')).toBe(2);
});

test('closing a tab forgets its timer', async ({ context, worker, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await expect.poll(async () => (await state(worker)).timers.length).toBe(1);
  await tab.close();
  await expect.poll(async () => (await state(worker)).timers).toEqual([]);
  await expect.poll(() => worker.evaluate(async () => (await chrome.alarms.getAll()).length)).toBe(0);
});

test('refuses intervals it cannot keep', async ({ context, site, popup }) => {
  const ui = await popup(await open(context, site.url('/a')));
  await ui.getByLabel('Other interval').fill('10s');
  await ui.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(ui.getByRole('alert')).toHaveText('The shortest interval is 30 seconds.');
  await ui.getByLabel('Other interval').fill('45s');
  await ui.keyboard.press('Enter');
  await expect(ui.locator('.countdown')).toHaveText(/^0:4\d$/);
});
