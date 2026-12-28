// Composes the store images from the screenshots: 1280x800 for listings, 440x280 and
// 1400x560 for promotion tiles. Run `npm run screenshots` first.
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const data = async (file) => {
  const type = file.endsWith('.svg') ? 'svg+xml' : 'png';
  return `data:image/${type};base64,${(await readFile(file)).toString('base64')}`;
};
const shot = (name) => data(`store/screenshots/${name}.png`);
const mark = await data('static/icons/mark.svg');

const slide = async (title, text, name, dark) => `
  <main class="slide ${dark ? 'dark' : ''}">
    <div><img class="mark" src="${mark}"><h1>${title}</h1><p>${text}</p></div>
    <img class="popup" src="${await shot(name)}">
  </main>`;
const tile = (cls) =>
  `<main class="tile ${cls}"><img src="${mark}"><div><h1>Tab Tender</h1><p>Fresh tabs, clean links.</p></div></main>`;

const images = {
  'listing-1-refresh': [
    1280,
    800,
    await slide(
      'Keep tabs fresh',
      'One tab, a window or all of them, on a timer. It waits while you’re viewing the tab or it’s playing sound.',
      'popup-refresh-light',
    ),
  ],
  'listing-2-save': [
    1280,
    800,
    await slide(
      'Save the whole window',
      'Into a dated folder, without pinned tabs, repeats or tracking parameters.',
      'popup-save-light',
    ),
  ],
  'listing-3-tidy': [
    1280,
    800,
    await slide(
      'Close the copies',
      'Finds pages that are open twice, even when their links differ in tracking. Undo brings them back.',
      'popup-tidy-dark',
      true,
    ),
  ],
  'tile-440x280': [440, 280, tile('small')],
  'tile-1400x560': [1400, 560, tile('large')],
};

const css = `
  * { box-sizing: border-box; margin: 0 }
  body { font-family: system-ui, sans-serif; color: #16211b }
  main { width: 100vw; height: 100vh; display: flex; align-items: center; background: #dcebe2; overflow: hidden }
  .slide { justify-content: space-between; padding: 0 110px }
  .slide > div { width: 520px }
  .slide h1 { font-size: 60px; line-height: 1.08; letter-spacing: -0.025em; margin: 28px 0 20px }
  .slide p { font-size: 25px; line-height: 1.45; color: #3c4d44 }
  .mark { width: 72px }
  .popup { height: 690px; border-radius: 14px; box-shadow: 0 24px 60px rgb(20 50 35 / .28) }
  .dark { background: #1c2a23; color: #eef4f0 } .dark p { color: #b4c4bb }
  .tile { justify-content: center; gap: 7%; }
  .tile h1 { letter-spacing: -0.025em } .tile p { color: #3c4d44 }
  .small img { width: 96px } .small h1 { font-size: 38px } .small p { font-size: 18px }
  .large img { width: 230px } .large h1 { font-size: 104px } .large p { font-size: 40px }`;

const browser = await chromium.launch();
for (const [name, [width, height, html]] of Object.entries(images)) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>${css}</style>${html}`);
  await page.screenshot({ path: `store/${name}.png` });
  await page.close();
}
await browser.close();
