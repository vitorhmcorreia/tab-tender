// Smoke test in a real Firefox: the extension installs, its background starts, a timer
// refreshes a page, a save lands in the bookmarks, a rule reacts to a visit, and addresses
// are cleaned while browsing. Runs a copy that already has the access to web pages.
// Needs geckodriver on the PATH. FIREFOX_BIN picks another Firefox.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { Builder, By, Key } from 'selenium-webdriver';
import firefox from 'selenium-webdriver/firefox.js';

const UUID = 'c3f0a3de-0f5b-4b52-9a4e-6f1d2f5a7b10';
const ID = 'tab-tender@vitorhmcorreia.github.io';
const page = (name) => `moz-extension://${UUID}/${name}`;

const hits = new Map();
const addresses = [];
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  hits.set(pathname, (hits.get(pathname) ?? 0) + 1);
  addresses.push(req.url);
  res.setHeader('content-type', 'text/html');
  // Puts the tracker back by script, each time with another address.
  if (pathname.startsWith('/restless') && !req.url.includes('fbclid')) {
    const go = `location.replace('${pathname}?t=${addresses.length}&fbclid=1')`;
    return res.end(`<script>setTimeout(() => ${go}, ${pathname === '/restless-slow' ? 2500 : 0})</script>`);
  }
  res.end(`<title>Page ${pathname}</title><a id="link" href="/x?id=1&utm_source=mail">link</a>`);
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const url = (p) => `http://127.0.0.1:${server.address().port}${p}`;

const xpi = path.resolve('dist/firefox-test.xpi');
const copy = path.resolve('dist/firefox-test');
rmSync(xpi, { force: true });
rmSync(copy, { recursive: true, force: true });
cpSync('dist/firefox', copy, { recursive: true });
const { optional_host_permissions, ...manifest } = JSON.parse(readFileSync(`${copy}/manifest.json`, 'utf8'));
writeFileSync(
  `${copy}/manifest.json`,
  JSON.stringify({ ...manifest, host_permissions: optional_host_permissions }),
);
execFileSync('zip', ['-qr', xpi, '.'], { cwd: copy });

const options = new firefox.Options()
  .addArguments('-headless')
  .setPreference('extensions.webextensions.uuids', JSON.stringify({ [ID]: UUID }));
if (process.env.FIREFOX_BIN) options.setBinary(process.env.FIREFOX_BIN);
// Firefox lets a driver open extension pages only with this flag.
const service = new firefox.ServiceBuilder(process.env.GECKODRIVER ?? 'geckodriver').addArguments(
  '--allow-system-access',
);
const driver = await new Builder()
  .forBrowser('firefox')
  .setFirefoxOptions(options)
  .setFirefoxService(service)
  .build();

/** Runs async code in the extension page that is open. */
const run = (fn, ...args) =>
  driver
    .executeAsyncScript(
      `const done = arguments[arguments.length - 1];
     (${fn})(...Array.from(arguments).slice(0, -1)).then((value) => done({ value }), (e) => done({ error: String(e) }));`,
      ...args,
    )
    .then((r) => {
      if (r.error) throw new Error(r.error);
      return r.value;
    });
async function eventually(what, check, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    // Firefox can fail for a moment while it writes bookmarks.
    last = await Promise.resolve()
      .then(check)
      .catch(() => false);
    if (last) return console.log(`ok  ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`${what} (last: ${JSON.stringify(last)})`);
}

/** Finds an element and acts on it, again if the page redrew in between. */
const act = (what, id, action) =>
  eventually(what, async () => {
    await action(await driver.findElement(By.id(id)));
    return true;
  });

try {
  await driver.installAddon(xpi, true);
  await driver.get(url('/a?utm_source=x'));
  await driver.switchTo().newWindow('tab');
  await driver.get(page('popup.html'));
  const tab = await run(async () => (await chrome.tabs.query({})).find((t) => t.title === 'Page /a').id);
  // Whether the real computer is locked must not matter here.
  await run(async () => chrome.storage.local.set({ settings: { guards: { locked: false } } }));
  await driver.get(page(`popup.html?tab=${tab}`));

  await act('the interval button works', 'every-300', (el) => el.click());
  await eventually('a timer starts', () =>
    driver.findElements(By.css('.countdown')).then((x) => x.length === 1),
  );
  await run(async () => {
    const { state } = await chrome.storage.local.get('state');
    state.timers[0].dueAt = Date.now() - 1;
    // Pretend the page was left long ago.
    const { attention } = await chrome.storage.session.get('attention');
    await chrome.storage.session.set({ attention: { ...attention, left: {} } });
    await chrome.storage.local.set({ state });
    await chrome.alarms.create('tick', { when: Date.now() + 50 });
  });
  await eventually('it refreshes the page', () => hits.get('/a') === 2);
  await act('refreshing all open tabs asks first', 'refresh-all', (el) => el.click());
  await eventually('and has not refreshed anything yet', async () => {
    const label = await driver.findElement(By.id('refresh-all')).getText();
    return label.startsWith('Unsent text will be lost') && hits.get('/a') === 2;
  });
  await act('and can be confirmed', 'refresh-all', (el) => el.click());
  await eventually('it refreshes the open page once more', () => hits.get('/a') === 3);

  await act('the Save panel opens', 'tab-save', (el) => el.click());
  await act('the folder gets a name', 'set-name', (el) => el.sendKeys('Set'));
  await act('the Save button works', 'save', (el) => el.click());
  await eventually('a save lands in the bookmarks, cleaned', () =>
    run(async () => {
      const [set] = (await chrome.bookmarks.search({ title: 'Set' })).filter((n) => !n.url);
      return set ? (await chrome.bookmarks.getChildren(set.id)).map((n) => n.url).join() : '';
    }).then((urls) => urls === url('/a')),
  );
  await act('Undo is offered', 'toast-action', (el) => el.click());
  await eventually('undo removes it', () =>
    run(async () => (await chrome.bookmarks.search({ title: 'Set' })).length === 0),
  );

  await driver.get(page('options.html'));
  await act('a rule is typed', 'new-pattern', (el) => el.sendKeys('127.0.0.1/auto', Key.ENTER));
  await eventually('the settings page saves a rule', () =>
    driver.findElements(By.css('ol.rules li')).then((x) => x.length === 1),
  );
  await act('the default parameters are opened', 'built-in', (el) => el.click());
  await eventually('and can be read', () =>
    driver.findElement({ css: 'details.built-in .names' }).then(async (el) => {
      const text = await el.getText();
      return text.includes('utm_*') && text.includes('fbclid');
    }),
  );
  const options = await driver.getWindowHandle();
  await driver.switchTo().newWindow('tab');
  await driver.get(url('/auto'));
  await driver.switchTo().window(options);
  await eventually('the rule starts a timer by itself', () =>
    run(async () => (await chrome.storage.local.get('state')).state.timers.some((t) => t.origin === 'rule')),
  );

  const refused = await run(async () => {
    const patch = {
      cleaning: { auto: true, history: true, extraParams: ['promo_*'], leaveAlone: ['127.0.0.1/alone'] },
    };
    const reply = await chrome.runtime.sendMessage({ kind: 'api', method: 'patchSettings', arg: { patch } });
    return reply.ok ? '' : reply.error;
  });
  assert.equal(refused, '');
  await driver.switchTo().newWindow('tab');
  await driver.get(url('/c?utm_source=x&q=a%20b+c&promo_a=1&flag&fbclid=1&gclid=2#top'));
  assert.equal(await driver.getCurrentUrl(), url('/c?q=a%20b+c&flag#top'));
  await driver.get(url('/alone?utm_source=x'));
  await driver.switchTo().window(options);
  assert.deepEqual(
    addresses.filter((x) => /^\/(c|alone)/.test(x)),
    ['/c?q=a%20b+c&flag', '/alone?utm_source=x'],
  );
  console.log('ok  addresses are cleaned before the site sees them');
  await eventually('and the cleaning is noted', () =>
    run(async () => (await chrome.storage.local.get('cleaned')).cleaned).then(
      (c) => c.links === 1 && c.trackers === 4 && c.history.length === 1,
    ),
  );

  await driver.switchTo().newWindow('tab');
  await driver.get(url('/b'));
  // More than the limit on plain `http`, so this needs the browser's header.
  for (let i = 1; i <= 8; i++) {
    await driver.findElement(By.id('link')).click();
    await eventually(`click ${i} on the same link arrives`, () => hits.get('/x') === i);
    await eventually('and its page is ready', () =>
      driver.executeScript('return document.readyState === "complete" && location.pathname === "/x"'),
    );
  }
  assert.deepEqual([...new Set(addresses.filter((x) => x.startsWith('/x')))], ['/x?id=1']);
  console.log('ok  a person can open one link again and again');
  await driver.get(url('/restless')).catch(() => undefined);
  await eventually('a page that keeps putting a tracker back is left alone', () =>
    driver.getCurrentUrl().then((u) => u.includes('fbclid=1')),
  );
  const loads = hits.get('/restless');
  assert.ok(loads < 30, `${loads} loads`);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(hits.get('/restless'), loads);
  await driver.switchTo().window(options);
  const again = await run(async (url) => {
    const { looping } = await chrome.storage.session.get('looping');
    await chrome.runtime.sendMessage({ kind: 'api', method: 'cleanAgain', arg: { url } });
    return { looping, rules: (await chrome.declarativeNetRequest.getSessionRules()).length };
  }, url('/'));
  assert.deepEqual(again, { looping: ['127.0.0.1'], rules: 0 });
  await driver.switchTo().newWindow('tab');
  await driver.get(url('/restless-slow'));
  await eventually(
    'also a slow one',
    () => driver.getCurrentUrl().then((u) => u.includes('fbclid=1')),
    15_000,
  );
  console.log('Firefox: all good');
} finally {
  await driver.quit();
  server.closeAllConnections();
  server.close();
  rmSync(xpi, { force: true });
  rmSync(copy, { recursive: true, force: true });
}
