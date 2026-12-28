import type { Page, Worker } from '@playwright/test';
import { expect, makeDue, open, setSettings, state, test } from './fixtures.ts';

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
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: tab.id! },
      func: () => '__tabTender' in globalThis,
    });
    return frame!.result ?? false;
  }, url);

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
