import { isWebPage } from './schedule.ts';
import type { Settings, TabInfo } from './types.ts';
import { pageKey } from './url-clean.ts';

export interface DuplicateGroup {
  keep: TabInfo;
  close: TabInfo[];
}

/**
 * Groups tabs showing the same page. Pinned, playing and visible tabs are never offered
 * for closing, even when that leaves more than one copy open.
 */
export function findDuplicates(tabs: readonly TabInfo[], cleaning: Settings['cleaning']): DuplicateGroup[] {
  const groups = new Map<string, TabInfo[]>();
  for (const tab of tabs) {
    if (!isWebPage(tab.url)) continue;
    const key = pageKey(tab.url, cleaning);
    const group = groups.get(key);
    if (group) group.push(tab);
    else groups.set(key, [tab]);
  }
  const result: DuplicateGroup[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [keep, ...others] = group.toSorted((a, b) => rank(b) - rank(a) || b.lastAccessed - a.lastAccessed);
    const close = others.filter((t) => rank(t) === 0);
    if (close.length) result.push({ keep: keep!, close });
  }
  return result;
}

const rank = (t: TabInfo): number => (t.active ? 4 : 0) + (t.pinned ? 2 : 0) + (t.audible ? 1 : 0);
