import { api, expect, graceOver, makeDue, open, setSettings, state, tabId, test } from './fixtures.ts';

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

test('a tab being viewed waits, also for a moment after it is left', async ({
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

  const recheckIn = async (): Promise<number> =>
    (await state(worker)).timers[0]!.hold!.recheckAt - Date.now();
  expect(await recheckIn()).toBeGreaterThan(60_000);
  await ui.bringToFront();
  await expect.poll(recheckIn).toBeLessThanOrEqual(30_000);
  expect(await reasons(worker)).toEqual(['viewing']);
  expect(site.hits('/a')).toBe(1);
  await graceOver(worker);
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

test('"Refresh all open tabs now" refreshes each page once and sets no timer', async ({
  context,
  worker,
  site,
  popup,
}) => {
  await setSettings(worker, (s) =>
    s.rules.push({ id: 'n', pattern: '127.0.0.1/never', action: 'never', intervalSec: 60, enabled: true }),
  );
  const tab = await open(context, site.url('/a'));
  for (const path of ['/timed', '/pinned', '/loud', '/never']) await open(context, site.url(path));
  await worker.evaluate(
    (id) => chrome.tabs.update(id, { pinned: true }),
    await tabId(worker, site.url('/pinned')),
  );
  await worker.evaluate(
    (id) => chrome.storage.session.set({ audible: { [id]: Date.now() } }),
    await tabId(worker, site.url('/loud')),
  );
  const ui = await popup(tab);
  const timed = await tabId(worker, site.url('/timed'));
  await api(ui, 'setTimer', { tabId: timed, intervalSec: 600 });
  await api(ui, 'setPaused', { paused: true });

  await ui.getByRole('button', { name: 'Refresh all open tabs now' }).click();
  // The safeguard for unsent text is off, so it asks first.
  await ui.getByRole('button', { name: 'Unsent text will be lost' }).click();
  await expect(
    ui.getByText('Refreshed 3 tabs. Skipped: 1 playing or with unsent text, 1 excluded.'),
  ).toBeVisible();
  await expect.poll(() => ['/a', '/timed', '/pinned'].map((p) => site.hits(p))).toEqual([2, 2, 2]);
  expect(['/loud', '/never'].map((p) => site.hits(p))).toEqual([1, 1]);
  const { timers } = await state(worker);
  expect(timers.map((t) => t.tabId)).toEqual([timed]);
  expect(timers[0]!.lastRefreshAt).not.toBeNull();
});

test('the end of "Refresh all open tabs now" leaves the Undo of a save alone', async ({
  context,
  worker,
  site,
  popup,
}) => {
  await setSettings(worker, (s) => (s.guards.typing = true));
  const tab = await open(context, site.url('/a'));
  for (const path of ['/b', '/c', '/d', '/e', '/last']) await open(context, site.url(path));
  const ui = await popup(tab);
  await ui.getByRole('button', { name: 'Refresh all open tabs now' }).click();
  await expect(ui.getByRole('button', { name: 'Refreshing the open tabs' })).toBeDisabled();
  await ui.getByRole('tab', { name: 'Save' }).click();
  await ui.getByRole('button', { name: /^Save 6 tabs/ }).click();
  await expect(ui.getByRole('button', { name: 'Undo' })).toBeVisible();
  expect(site.hits('/last')).toBe(1);

  await ui.getByRole('tab', { name: 'Refresh' }).click();
  await expect(ui.getByRole('button', { name: 'Refresh all open tabs now' })).toBeEnabled();
  expect(site.hits('/last')).toBe(2);
  await ui.waitForTimeout(300);
  await expect(ui.getByRole('button', { name: 'Undo' })).toBeVisible();
});

test('the result of "Refresh all open tabs now" replaces an Undo from before', async ({
  context,
  site,
  popup,
}) => {
  const ui = await popup(await open(context, site.url('/a')));
  await ui.getByRole('tab', { name: 'Save' }).click();
  await ui.getByRole('button', { name: /^Save 1 tab/ }).click();
  await expect(ui.getByRole('button', { name: 'Undo' })).toBeVisible();
  await ui.getByRole('tab', { name: 'Refresh' }).click();
  await ui.getByRole('button', { name: 'Refresh all open tabs now' }).click();
  await ui.getByRole('button', { name: 'Unsent text will be lost' }).click();
  await expect(ui.getByText('Refreshed 1 tab.')).toBeVisible();
});

test('"Refresh all open tabs now" and a due timer do not refresh a tab twice', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const paths = ['/a', '/b', '/c', '/d', '/e'];
  const tabs = [];
  for (const path of paths) tabs.push(await open(context, site.url(path)));
  const ui = await popup(tabs[0]!);
  await api(ui, 'setAll', { scope: null, intervalSec: 600 });
  // The timers go through the tabs the other way round, so that the two meet in the middle.
  await worker.evaluate(async () => {
    const { state } = await chrome.storage.local.get<{ state: { timers: { dueAt: number }[] } }>('state');
    const timers = state.timers.map((t, i) => ({ ...t, dueAt: Date.now() - 1 - i }));
    await chrome.storage.session.set({ attention: { tabId: -1, left: {} } });
    await chrome.storage.local.set({ state: { ...state, timers } });
  });
  // The button first: a tab its timer refreshed before that is rightly refreshed again.
  const answer = await ui.evaluate(async (): Promise<unknown> => {
    const reply: Promise<unknown> = chrome.runtime.sendMessage({
      kind: 'api',
      method: 'refreshAll',
      arg: {},
    });
    await chrome.alarms.create('tick', { when: Date.now() + 1 });
    return reply;
  });
  // Those the timer had just refreshed count too.
  expect(answer).toMatchObject({ value: { refreshed: 5, busy: 0 } });
  await ui.waitForTimeout(1500);
  expect(paths.map((path) => site.hits(path))).toEqual([2, 2, 2, 2, 2]);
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
  await ui.getByRole('button', { name: 'This page' }).click();
  await expect(ui.getByText('Never refreshed, because of the rule')).toBeVisible();
  expect((await state(worker)).timers).toEqual([]);
});

test('pausing stops everything until it is resumed', async ({ context, worker, site, popup }) => {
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

test('sound and a lost connection hold a refresh', async ({ context, worker, site, popup }) => {
  const tab = await open(context, site.url('/a'));
  const ui = await popup(tab);
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  const id = await tabId(worker, site.url('/a'));
  await worker.evaluate((x) => chrome.storage.session.set({ audible: { [x]: Date.now() } }), id);
  await makeDue(worker);
  await expect.poll(() => reasons(worker)).toEqual(['audio']);

  await worker.evaluate(async () => {
    await chrome.storage.session.remove('audible');
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
  });
  await worker.evaluate(() => globalThis.dispatchEvent(new Event('online')));
  await expect.poll(() => reasons(worker)).toEqual(['offline']);
  expect(site.hits('/a')).toBe(1);

  await worker.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    globalThis.dispatchEvent(new Event('online'));
  });
  await expect.poll(() => site.hits('/a')).toBe(2);
});

test('changing the interval of a held rule does not keep the background busy', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const ui = await popup(await open(context, site.url('/a')));
  const rule = { id: 'r', pattern: '127.0.0.1/a', action: 'refresh', intervalSec: 60, enabled: true };
  await api(ui, 'patchSettings', { patch: { rules: [rule] } });
  const id = await tabId(worker, site.url('/a'));
  await worker.evaluate((x) => chrome.storage.session.set({ audible: { [x]: Date.now() } }), id);
  await makeDue(worker);
  await expect.poll(() => reasons(worker)).toEqual(['audio']);
  // The time to look again has come.
  await worker.evaluate(async () => {
    const { state } = await chrome.storage.local.get<{ state: { timers: { hold: object }[] } }>('state');
    Object.assign(state.timers[0]!.hold, { recheckAt: Date.now() - 1 });
    await chrome.storage.local.set({ state });
  });
  await api(ui, 'patchSettings', { patch: { rules: [{ ...rule, intervalSec: 3600 }] } });
  expect(await reasons(worker)).toEqual([null]);
  const alarms = await worker.evaluate(async () => {
    let count = 0;
    const create = chrome.alarms.create.bind(chrome.alarms) as (...args: unknown[]) => Promise<void>;
    Object.assign(chrome.alarms, { create: (...args: unknown[]) => (count++, create(...args)) });
    await new Promise((r) => setTimeout(r, 1500));
    return count;
  });
  expect(alarms).toBeLessThan(3);
});

test('a timer set during a pause gets its own interval, not the pause too', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const ui = await popup(await open(context, site.url('/a')));
  await api(ui, 'setPaused', { paused: true });
  await worker.evaluate(async () => {
    const { state } = await chrome.storage.local.get<{ state: object }>('state');
    await chrome.storage.local.set({ state: { ...state, pausedAt: Date.now() - 7_200_000 } });
  });
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await expect(ui.locator('.countdown')).toHaveText('5:00');
  await ui.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(ui.locator('.countdown')).toHaveText(/^(5:00|4:5\d)$/);
});

test('a rule stopped in one tab can be started again', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) =>
    s.rules.push({ id: 'r', pattern: '127.0.0.1/auto', action: 'refresh', intervalSec: 60, enabled: true }),
  );
  const ui = await popup(await open(context, site.url('/auto')));
  await ui.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(ui.getByText('Stopped in this tab. The rule 127.0.0.1/auto still covers it.')).toBeVisible();
  await ui.getByRole('button', { name: 'Start again' }).click();
  await expect(ui.locator('.countdown')).toBeVisible();
});

test('"never refresh" can be undone, timer included', async ({ context, worker, site, popup }) => {
  const ui = await popup(await open(context, site.url('/a')));
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await ui.getByRole('button', { name: 'This page' }).click();
  await expect(ui.getByText('Never refreshed, because of the rule')).toBeVisible();
  await ui.getByRole('button', { name: 'Undo' }).click();
  await expect(ui.locator('.countdown')).toBeVisible();
  expect((await state(worker)).timers).toMatchObject([{ origin: 'tab', intervalSec: 300 }]);
});

test('undoing "never refresh" brings back every timer it ended, as it was', async ({
  context,
  worker,
  site,
  popup,
}) => {
  const tab = await open(context, site.url('/a'));
  await open(context, site.url('/b'));
  const ui = await popup(tab);
  await ui.getByRole('radio', { name: 'This window' }).check();
  await ui.getByRole('button', { name: '10m', exact: true }).click();
  await ui.getByRole('radio', { name: 'This tab' }).check();
  await ui.getByLabel("Also refresh while I'm viewing it").check();
  await expect.poll(async () => (await state(worker)).timers.some((t) => t.evenWhenViewing)).toBe(true);
  const byTab = async (): Promise<unknown> =>
    (await state(worker)).timers.toSorted((a, b) => a.tabId - b.tabId);
  const before = await byTab();
  await ui.locator('#never-site').click();
  await expect.poll(async () => (await state(worker)).timers).toEqual([]);
  await ui.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(byTab).toEqual(before);
});
