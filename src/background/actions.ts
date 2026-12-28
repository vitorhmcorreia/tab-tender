import { formatLinks } from '../core/links.ts';
import { sitePattern } from '../core/url-match.ts';
import { readLastInterval, readSettings, readState } from '../shared/storage.ts';
import { flash } from './badge.ts';
import { save } from './bookmarks.ts';
import { cleanAndNote } from './cleaner.ts';
import { copyText } from './clipboard.ts';
import { updateSettings } from './store.ts';
import { setTimer, stopTimers, syncAll } from './timers.ts';

/** Actions started from a keyboard shortcut or a menu. The badge is their only feedback. */
async function withFeedback(tabId: number | undefined, work: () => Promise<boolean>): Promise<void> {
  let ok = false;
  try {
    ok = await work();
  } catch (error) {
    console.warn('[tab-tender]', error);
  }
  if (tabId !== undefined) await flash(tabId, ok);
}

export const startTimer = (tab: chrome.tabs.Tab, intervalSec: number): Promise<void> =>
  withFeedback(tab.id, async () => {
    await setTimer(tab.id!, intervalSec);
    return true;
  });

export const stopTimer = (tab: chrome.tabs.Tab): Promise<void> =>
  withFeedback(tab.id, async () => (await stopTimers({ tabId: tab.id! })) > 0);

export async function toggleTimer(tab: chrome.tabs.Tab): Promise<void> {
  const { timers } = await readState();
  if (timers.some((t) => t.tabId === tab.id && !t.stopped)) return stopTimer(tab);
  const settings = await readSettings();
  return startTimer(tab, (await readLastInterval()) ?? settings.refresh.presetsSec[0]!);
}

export const saveWindow = (tab: chrome.tabs.Tab): Promise<void> =>
  withFeedback(tab.id, async () => {
    const { saved, present } = await save({ scope: tab.windowId, name: '', unticked: [] });
    return saved + present > 0;
  });

export const copyLink = (tab: chrome.tabs.Tab, url: string | undefined): Promise<void> =>
  withFeedback(tab.id, async () => {
    if (!url) return false;
    await copyText(formatLinks([{ title: '', url: await cleanAndNote(url) }], 'text'));
    return true;
  });

/** Opens a link next to its page, without the trackers. */
export async function openLink(tab: chrome.tabs.Tab, url: string | undefined): Promise<void> {
  if (!url) return;
  await chrome.tabs.create({
    url: await cleanAndNote(url),
    index: tab.index + 1,
    windowId: tab.windowId,
    openerTabId: tab.id,
  });
}

export async function neverRefresh(pattern: string): Promise<void> {
  const { before, after } = await updateSettings((s) => {
    const existing = s.rules.find((r) => r.action === 'never' && r.pattern === pattern);
    if (existing) {
      return { ...s, rules: s.rules.map((r) => (r === existing ? { ...r, enabled: true } : r)) };
    }
    const rule = {
      id: crypto.randomUUID(),
      pattern,
      action: 'never' as const,
      intervalSec: 300,
      enabled: true,
    };
    return { ...s, rules: [rule, ...s.rules] };
  });
  await syncAll(after, before);
}

export const neverRefreshSite = (tab: chrome.tabs.Tab): Promise<void> =>
  withFeedback(tab.id, async () => {
    const pattern = sitePattern(tab.url ?? '');
    if (!pattern) return false;
    await neverRefresh(pattern);
    return true;
  });
