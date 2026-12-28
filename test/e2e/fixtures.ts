import { cp, readFile, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test as base, chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { DEFAULT_SETTINGS } from '../../src/core/settings.ts';
import type { Settings, TimerState } from '../../src/core/types.ts';

export interface Site {
  /** `site.url('/a')`. Browsers trust 127.0.0.1 like `https`; `plain.test` is ordinary `http`. */
  url(path: string, host?: string): string;
  /** How often a path was requested. */
  hits(path: string): number;
  /** Everything requested, with parameters. */
  addresses: string[];
}

interface Fixtures {
  /** Runs a copy of the build that already has the optional access to web pages. */
  pageAccess: boolean;
  /** Lets pages make sound. Mute the tab first: the browser still reports it as playing. */
  sound: boolean;
  context: BrowserContext;
  worker: Worker;
  site: Site;
  popup: (tab: Page) => Promise<Page>;
}

/** Puts the tracker back by script, each time with another address. */
const restless = (path: string, afterMs: number): string => `<title>Restless</title><script>
  if (!location.search.includes('fbclid'))
    setTimeout(() => location.replace('${path}?t=' + performance.timeOrigin + '&fbclid=1'), ${afterMs});
</script>`;
/** Makes Chromium fetch another page ahead of time, which looks like a page being opened. */
const PREFETCH =
  '<script type="speculationrules">{"prefetch":[{"urls":["/ahead"],"eagerness":"immediate"}]}</script>';

export const test = base.extend<Fixtures>({
  pageAccess: [false, { option: true }],
  sound: [false, { option: true }],
  context: async ({ pageAccess, sound }, use, info) => {
    let extension = path.resolve('dist/chromium');
    if (pageAccess) {
      const copy = info.outputPath('extension');
      await cp(extension, copy, { recursive: true });
      const file = path.join(copy, 'manifest.json');
      const manifest = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
      manifest['host_permissions'] = manifest['optional_host_permissions'];
      delete manifest['optional_host_permissions'];
      await writeFile(file, JSON.stringify(manifest));
      extension = copy;
    }
    // Extensions need a real profile and the full (new headless) Chromium.
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      ...(sound ? { ignoreDefaultArgs: ['--mute-audio'] } : {}),
      args: [
        '--host-resolver-rules=MAP *.test 127.0.0.1',
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
      ],
    });
    await use(context);
    await context.close();
  },
  worker: async ({ context }, use) => {
    const worker = await background(context);
    await setSettings(worker, () => undefined);
    await use(worker);
  },
  site: async ({}, use) => {
    const hits = new Map<string, number>();
    const addresses: string[] = [];
    const server: Server = createServer((req, res) => {
      const { pathname, search, searchParams } = new URL(req.url!, 'http://x');
      addresses.push(req.url!);
      hits.set(pathname, (hits.get(pathname) ?? 0) + 1);
      const goTo = (location: string) => res.writeHead(302, { location }).end();
      if (pathname === '/to') return goTo(`/a${search}`);
      if (pathname === '/mail') return goTo('/a?id=1&utm_source=mail');
      if (pathname === '/insists' && !searchParams.has('fbclid')) return goTo('/insists?fbclid=again');
      res.setHeader('content-type', 'text/html');
      if (pathname === '/restless') return res.end(restless(pathname, 0));
      if (pathname === '/restless-slow') return res.end(restless(pathname, 2500));
      if (pathname === '/restless-ahead') return res.end(PREFETCH + restless(pathname, 300));
      res.end(`<title>Page ${pathname}</title><form><input id="name"><textarea id="note"></textarea><button>Go</button></form>
        <div id="rich" contenteditable></div><a id="link" href="/x?id=1&utm_source=mail">link</a>
        <a id="mail" href="/mail?utm_source=mail">link through a redirect</a>`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    await use({
      url: (p, host = '127.0.0.1') => `http://${host}:${port}${p}`,
      hits: (p) => hits.get(p) ?? 0,
      addresses,
    });
    server.closeAllConnections();
    server.close();
  },
  popup: async ({ context, worker }, use) => {
    await use(async (tab) => {
      const id = await tabId(worker, tab.url());
      const page = await context.newPage();
      await page.setViewportSize({ width: 392, height: 600 });
      await page.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html?tab=${id}`);
      return page;
    });
  },
});

export { expect } from '@playwright/test';

/** The background, once it has started. Before that it would overwrite a state set from outside. */
export async function background(context: BrowserContext): Promise<Worker> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await worker.evaluate(async () => {
    while (!(await chrome.storage.session.get('startedAt'))['startedAt'])
      await new Promise((r) => setTimeout(r, 20));
  });
  return worker;
}

/** What the browser does when the background has been idle. */
export async function stopBackground(context: BrowserContext, ui: Page): Promise<void> {
  const cdp = await context.newCDPSession(ui);
  await cdp.send('ServiceWorker.enable');
  const stopped = new Promise<void>((resolve) =>
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      if (versions.some((v) => v.runningStatus === 'stopped')) resolve();
    }),
  );
  await cdp.send('ServiceWorker.stopAllWorkers');
  await stopped;
}

export async function open(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

export const tabId = (worker: Worker, url: string): Promise<number> =>
  worker.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)!.id!, url);

export const state = (worker: Worker): Promise<TimerState> =>
  worker.evaluate(async () => {
    const stored = await chrome.storage.local.get<{ state?: TimerState }>('state');
    return stored.state ?? { timers: [], orphans: [], pausedAt: null };
  });

/**
 * Starts from the defaults with some changes. The locked-screen safeguard is off, because
 * the browser under test sees whether the real computer is locked.
 */
export async function setSettings(worker: Worker, change: (s: Settings) => void): Promise<void> {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.guards.locked = false;
  change(settings);
  await worker.evaluate((s) => chrome.storage.local.set({ settings: s }), settings);
}

/** Calls the background the way the popup does. */
export const api = (page: Page, method: string, arg: unknown = {}): Promise<unknown> =>
  page.evaluate(([method, arg]) => chrome.runtime.sendMessage({ kind: 'api', method, arg }), [method, arg]);

/** Pretends the user left every other tab long ago. */
export const forgetLeaving = (worker: Worker): Promise<void> =>
  worker.evaluate(async () => {
    for (;;) {
      const [front] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const { attention } = await chrome.storage.session.get<{ attention?: { tabId: number } }>('attention');
      if (attention?.tabId === front?.id) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const { attention } = await chrome.storage.session.get<{ attention: object }>('attention');
    await chrome.storage.session.set({ attention: { ...attention, left: {} } });
  });

/**
 * Pretends the 30 seconds after leaving a tab have passed, for a refresh already on hold.
 * It wakes the engine with an event and leaves its state and alarm alone, because the
 * engine may be writing both at this moment.
 */
export const graceOver = async (worker: Worker): Promise<void> => {
  await forgetLeaving(worker);
  await worker.evaluate(() => globalThis.dispatchEvent(new Event('online')));
};

/** Pretends the interval has passed, and the moment after leaving a tab too. */
export const makeDue = async (worker: Worker): Promise<void> => {
  await forgetLeaving(worker);
  await worker.evaluate(async () => {
    const { state } = await chrome.storage.local.get<{ state: TimerState }>('state');
    const timers = state.timers.map((t) => ({ ...t, dueAt: Date.now() - 1 }));
    await chrome.storage.local.set({ state: { ...state, timers } });
    await chrome.alarms.create('tick', { when: Date.now() + 50 });
  });
};
