import { type Cleaned, NOTHING_CLEANED } from '../core/cleaned.ts';
import { EMPTY_STATE } from '../core/schedule.ts';
import { normalizeSettings } from '../core/settings.ts';
import type { Settings, TabInfo, Timer, TimerState } from '../core/types.ts';

/** Typed access to storage. Any page may read; only the background writes. */

export interface ClosedTab {
  windowId: number;
  index: number;
  url: string;
  pinned: boolean;
  timer: Timer | null;
}

export interface UndoRecord {
  kind: 'save' | 'close';
  at: number;
  count: number;
  folderId: string | null;
  bookmarkIds: string[];
  closed: ClosedTab[];
}

export async function readSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get('settings');
  return normalizeSettings(settings);
}

export async function readState(): Promise<TimerState> {
  const { state } = await chrome.storage.local.get('state');
  return state ? { ...EMPTY_STATE, ...(state as TimerState) } : EMPTY_STATE;
}

export async function readCleaned(): Promise<Cleaned> {
  const { cleaned } = await chrome.storage.local.get('cleaned');
  return { ...NOTHING_CLEANED, ...(cleaned as Cleaned | undefined) };
}

/** Sites that put a tracker back each time, left alone until the browser closes. */
export async function readLooping(): Promise<string[]> {
  const { looping } = await chrome.storage.session.get('looping');
  return (looping as string[] | undefined) ?? [];
}

export async function readUndo(): Promise<UndoRecord | null> {
  const { undo } = await chrome.storage.session.get('undo');
  return (undo as UndoRecord | undefined) ?? null;
}

export async function readLastInterval(): Promise<number | null> {
  const { lastIntervalSec } = await chrome.storage.local.get('lastIntervalSec');
  return typeof lastIntervalSec === 'number' ? lastIntervalSec : null;
}

export function toTabInfo(tab: chrome.tabs.Tab): TabInfo | null {
  if (tab.id === undefined || tab.id === chrome.tabs.TAB_ID_NONE) return null;
  return {
    id: tab.id,
    windowId: tab.windowId,
    index: tab.index,
    // While a page is loading for the first time only `pendingUrl` is set (Chromium).
    url: tab.url || tab.pendingUrl || '',
    title: tab.title ?? '',
    pinned: tab.pinned,
    active: tab.active,
    audible: tab.audible ?? false,
    discarded: tab.discarded ?? false,
    lastAccessed: tab.lastAccessed ?? 0,
    ...(tab.favIconUrl ? { favIconUrl: tab.favIconUrl } : {}),
  };
}

/** Every tab, including those in app and pop-up windows. */
export async function queryAllTabs(): Promise<TabInfo[]> {
  return (await chrome.tabs.query({})).map(toTabInfo).filter((t) => t !== null);
}

/** Tabs in ordinary browser windows. */
export async function queryTabs(query: chrome.tabs.QueryInfo): Promise<TabInfo[]> {
  const tabs = await chrome.tabs.query({ windowType: 'normal', ...query });
  return tabs.map(toTabInfo).filter((t) => t !== null);
}
