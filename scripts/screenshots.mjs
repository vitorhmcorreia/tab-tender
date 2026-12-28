// Takes the README and store screenshots from the real extension with sample tabs.
//   node scripts/screenshots.mjs [folder]    (default: store/screenshots)
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const out = path.resolve(process.argv[2] ?? 'store/screenshots');
const extension = path.resolve('dist/chromium');
await mkdir(out, { recursive: true });

const PAGES = {
  'https://grafana.example.com/d/api-latency?orgId=1': 'API latency - Grafana',
  'https://ci.example.com/pipelines/main': 'main #4812 passed - Pipelines',
  'https://news.example.org/tech?utm_source=newsletter&utm_medium=email': 'Technology news',
  'https://news.example.org/tech': 'Technology news',
  'https://status.example.net/': 'All systems operational',
  'https://mail.example.com/inbox': 'Inbox (3)',
  'https://docs.example.com/guides/alerts?fbclid=IwAR0x&section=2': 'Alerting guide',
};

/** A plain coloured square with the page's first letter, so rows look like real tabs. */
const icon = (title) => {
  const hue = [...title].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="hsl(${hue} 55% 42%)"/><text x="16" y="23" font-family="sans-serif" font-weight="700" font-size="20" text-anchor="middle" fill="#fff">${title[0].toUpperCase()}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};

for (const scheme of ['light', 'dark']) {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    colorScheme: scheme,
    deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  await context.route(/example\.(com|org|net)/, (route) => {
    const title = PAGES[route.request().url()] ?? 'Example';
    return route.fulfill({
      contentType: 'text/html',
      body: `<title>${title}</title><link rel="icon" href="${icon(title)}">`,
    });
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const [blank] = context.pages();
  for (const url of Object.keys(PAGES)) await (await context.newPage()).goto(url);
  await blank.close();
  const origin = `chrome-extension://${new URL(worker.url()).host}`;

  const id = await worker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const find = (text) => tabs.find((t) => t.url.includes(text));
    await chrome.tabs.update(find('//mail').id, { pinned: true });
    const timer = (tab, intervalSec, left, extra = {}) => ({
      tabId: tab.id,
      url: tab.url,
      origin: 'tab',
      ruleId: null,
      intervalSec,
      dueAt: Date.now() + left * 1000,
      hold: null,
      evenWhenViewing: false,
      lastRefreshAt: null,
      stopped: false,
      ...extra,
    });
    const rule = (pattern, action, intervalSec) => ({
      id: crypto.randomUUID(),
      pattern,
      action,
      intervalSec,
      enabled: true,
    });
    // Recent sound makes the engine itself put this timer on hold.
    await chrome.storage.session.set({ audible: { [find('docs').id]: Date.now() + 60_000 } });
    await chrome.storage.local.set({
      settings: {
        guards: { locked: false },
        rules: [
          rule('grafana.example.com', 'refresh', 300),
          rule('ci.example.com/pipelines', 'refresh', 60),
          rule('mail.example.com', 'never', 300),
        ],
      },
      state: {
        pausedAt: null,
        orphans: [],
        timers: [
          timer(find('grafana'), 300, 252),
          timer(find('ci.'), 60, 41),
          timer(find('status'), 900, 611),
          timer(find('docs'), 1800, -1),
        ],
      },
    });
    // The sample tabs were opened a second ago, which would count as just viewed.
    const { attention } = await chrome.storage.session.get('attention');
    await chrome.storage.session.set({ attention: { ...attention, left: {} } });
    await chrome.alarms.create('tick', { when: Date.now() + 50 });
    const folder = await chrome.bookmarks.create({ title: 'Tab Tender' });
    for (const [title, n] of [
      ['2026-12-21 18:05', 9],
      ['Kitchen renovation', 14],
    ]) {
      const set = await chrome.bookmarks.create({ parentId: folder.id, title });
      for (let i = 0; i < n; i++)
        await chrome.bookmarks.create({
          parentId: set.id,
          title: `Page ${i}`,
          url: `https://example.com/${i}`,
        });
    }
    return find('grafana').id;
  });

  const popup = await context.newPage();
  await popup.setViewportSize({ width: 392, height: 600 });
  await popup.goto(`${origin}/popup.html?tab=${id}`);
  await popup.evaluate(() => localStorage.setItem('protect', 'no'));
  await popup.reload();
  for (const name of ['refresh', 'save', 'tidy']) {
    await popup.locator(`#tab-${name}`).click();
    await popup.waitForTimeout(250);
    await popup.screenshot({ path: path.join(out, `popup-${name}-${scheme}.png`) });
  }
  await popup.setViewportSize({ width: 1120, height: 800 });
  // Locked was only off so that the real computer's lock screen can't show up in the popup.
  await worker.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, guards: {} } });
  });
  await popup.goto(`${origin}/options.html`);
  await popup.waitForTimeout(250);
  await popup.screenshot({ path: path.join(out, `settings-${scheme}.png`), fullPage: true });
  await context.close();
}
