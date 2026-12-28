import { api, expect, makeDue, open, setSettings, state, tabId, test } from './fixtures.ts';

test.use({ sound: true });

test('a tab that really plays is neither refreshed nor closed', async ({ context, worker, site, popup }) => {
  await setSettings(worker, (s) => (s.save.closeAfter = true));
  const tab = await open(context, site.url('/a'));
  const id = await tabId(worker, site.url('/a'));
  await worker.evaluate((x) => chrome.tabs.update(x, { muted: true }), id);
  await tab.locator('#name').click(); // Browsers allow sound only after a click.
  await tab.evaluate(async () => {
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    tone.connect(audio.destination);
    tone.start();
    await audio.resume();
  });
  // Written by the background when the browser reports the sound.
  const heard = (): Promise<string[]> =>
    worker.evaluate(async () => {
      const { audible } = await chrome.storage.session.get<{ audible?: object }>('audible');
      return Object.keys(audible ?? {});
    });
  await expect.poll(heard).toEqual([String(id)]);

  const ui = await popup(tab);
  await ui.getByRole('button', { name: '5m', exact: true }).click();
  await makeDue(worker);
  await expect.poll(async () => (await state(worker)).timers[0]?.hold?.reason).toBe('audio');
  expect(await api(ui, 'save', { scope: null, name: 'S', unticked: [] })).toMatchObject({
    value: { saved: 1, closed: 0, kept: 1 },
  });
  expect(site.hits('/a')).toBe(1);
});
