import type { TabInfo, Timer } from '../core/types.ts';
import { clock } from '../core/schedule.ts';
import { isFirefox } from '../shared/i18n.ts';
import { readState, type ClosedTab } from '../shared/storage.ts';
import { queryTabs } from '../shared/storage.ts';
import { updateState } from './store.ts';

/** Closes tabs and returns what is needed to bring them back. */
export async function closeTabs(tabs: readonly TabInfo[]): Promise<ClosedTab[]> {
  if (!tabs.length) return [];
  const { timers } = await readState();
  const closing = new Set(tabs.map((t) => t.id));

  // Closing a window's last tab closes the window. Leave an empty tab behind instead.
  const open = await queryTabs({});
  for (const windowId of new Set(tabs.map((t) => t.windowId))) {
    if (open.every((t) => t.windowId !== windowId || closing.has(t.id))) {
      await chrome.tabs.create({ windowId });
    }
  }
  const closed: ClosedTab[] = [];
  for (const tab of tabs) {
    try {
      await chrome.tabs.remove(tab.id);
      closed.push({
        windowId: tab.windowId,
        index: tab.index,
        url: tab.url,
        pinned: tab.pinned,
        timer: timers.find((t) => t.tabId === tab.id) ?? null,
      });
    } catch {
      // Already gone.
    }
  }
  return closed;
}

export async function reopenTabs(closed: readonly ClosedTab[]): Promise<number> {
  const windows = new Set((await chrome.windows.getAll()).map((w) => w.id));
  const revived: Timer[] = [];
  let restored = 0;
  let loading: number[] = [];
  for (const tab of [...closed].sort((a, b) => a.windowId - b.windowId || a.index - b.index)) {
    const created = await chrome.tabs
      .create({
        url: tab.url,
        pinned: tab.pinned,
        active: false,
        ...(windows.has(tab.windowId) ? { windowId: tab.windowId, index: tab.index } : {}),
      })
      .catch(() => null);
    if (!created) continue;
    restored++;
    if (created.id !== undefined) loading.push(created.id);
    if (loading.length === BATCH) {
      await loaded(loading);
      loading = [];
    }
    if (tab.timer && created.id !== undefined) {
      revived.push({ ...tab.timer, tabId: created.id, hold: null });
    }
  }
  if (revived.length) {
    const ids = new Set(revived.map((t) => t.tabId));
    await updateState((s) => ({
      ...s,
      timers: [
        ...s.timers.filter((t) => !ids.has(t.tabId)),
        ...revived.map((t) => ({ ...t, dueAt: clock(s, Date.now()) + t.intervalSec * 1000 })),
      ],
    }));
  }
  return restored;
}

const BATCH = 5;
const BATCH_TIMEOUT_MS = 4000;

/**
 * Opens many pages without freezing the browser. Firefox can create tabs that load when
 * first viewed. Chromium cannot, so there they load a few at a time.
 */
export async function openTabs(
  pages: readonly { url: string; title: string }[],
  target: { newWindow: boolean; windowId: number },
): Promise<{ opened: number; failed: number }> {
  let { windowId } = target;
  let rest = [...pages];
  let opened = 0;
  if (target.newWindow && rest.length) {
    const first = rest.shift()!;
    const window = await chrome.windows.create({ url: first.url, focused: true });
    if (window?.id === undefined) throw new Error('The browser did not open a window');
    windowId = window.id;
    opened++;
  }
  while (rest.length) {
    const batch = rest.slice(0, isFirefox ? 50 : BATCH);
    rest = rest.slice(batch.length);
    const results = await Promise.allSettled(
      batch.map(({ url, title }) =>
        chrome.tabs.create({
          windowId,
          url,
          active: false,
          ...(isFirefox && /^https?:/.test(url) ? { discarded: true, title } : {}),
        }),
      ),
    );
    const ids = results.flatMap((r) =>
      r.status === 'fulfilled' && r.value.id !== undefined ? [r.value.id] : [],
    );
    opened += ids.length;
    if (rest.length && !isFirefox) await loaded(ids);
  }
  return { opened, failed: pages.length - opened };
}

async function loaded(ids: readonly number[]): Promise<void> {
  const deadline = Date.now() + BATCH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const tabs = await Promise.all(ids.map((id) => chrome.tabs.get(id).catch(() => null)));
    if (tabs.every((t) => t?.status !== 'loading')) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}
