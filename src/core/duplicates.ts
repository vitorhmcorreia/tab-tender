import { isWebPage } from './schedule.ts';
import type { Settings, TabInfo } from './types.ts';
import { pageKey } from './url-clean.ts';

export interface DuplicateGroup {
  keep: TabInfo;
  close: TabInfo[];
}

/**
 * Groups tabs showing the same page. Pinned, playing and visible tabs are never offered
 * for closing, even when that leaves more than one copy open. Neither is a copy with a
 * timer, unless the one that stays has a timer too.
 */
export function findDuplicates(
  tabs: readonly TabInfo[],
  cleaning: Settings['cleaning'],
  timed: ReadonlySet<number> = new Set(),
): DuplicateGroup[] {
  const pages = tabs.filter((t) => isWebPage(t.url));
  const result: DuplicateGroup[] = [];
  for (const group of Map.groupBy(pages, (t) => pageKey(t.url, cleaning)).values()) {
    const score = (t: TabInfo): number => inUse(t) * 2 + Number(timed.has(t.id));
    const [keep, ...others] = group.toSorted(
      (a, b) => score(b) - score(a) || b.lastAccessed - a.lastAccessed,
    );
    const close = others.filter((t) => !inUse(t) && (!timed.has(t.id) || timed.has(keep!.id)));
    if (close.length) result.push({ keep: keep!, close });
  }
  return result;
}

const inUse = (t: TabInfo): number => (t.active ? 4 : 0) + (t.pinned ? 2 : 0) + (t.audible ? 1 : 0);
