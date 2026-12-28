import type { Settings, TabInfo } from './types.ts';
import { cleanUrl, pageKey } from './url-clean.ts';
import { isWebPage } from './schedule.ts';

export type SkipReason = 'pinned' | 'internal' | 'duplicate' | 'unticked';

export interface SaveEntry {
  tabId: number;
  title: string;
  url: string;
  removed: string[];
}

export interface SavePlan {
  entries: SaveEntry[];
  skipped: { tabId: number; reason: SkipReason }[];
}

export interface SaveOptions {
  skipPinned: boolean;
  cleanLinks: boolean;
  unticked?: readonly number[];
  /** URLs already in the folder being saved to. */
  existing?: readonly string[];
}

/** Decides what a save would do. The popup's preview and the save itself both use it. */
export function planSave(
  tabs: readonly TabInfo[],
  options: SaveOptions,
  cleaning: Settings['cleaning'],
): SavePlan {
  const seen = new Set((options.existing ?? []).map((u) => pageKey(u, cleaning)));
  const plan: SavePlan = { entries: [], skipped: [] };
  for (const tab of tabs) {
    const skip = (reason: SkipReason): number => plan.skipped.push({ tabId: tab.id, reason });
    if (!isWebPage(tab.url)) skip('internal');
    else if (tab.pinned && options.skipPinned) skip('pinned');
    else if (options.unticked?.includes(tab.id)) skip('unticked');
    else {
      const key = pageKey(tab.url, cleaning);
      if (seen.has(key)) {
        skip('duplicate');
        continue;
      }
      seen.add(key);
      const { url, removed } = options.cleanLinks
        ? cleanUrl(tab.url, cleaning)
        : { url: tab.url, removed: [] };
      plan.entries.push({ tabId: tab.id, title: tab.title || url, url, removed });
    }
  }
  return plan;
}

/** `2026-12-28 14:30`: sorts by date in any bookmark manager and in any language. */
export function folderName(date: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ` +
    `${p(date.getHours())}:${p(date.getMinutes())}`
  );
}
