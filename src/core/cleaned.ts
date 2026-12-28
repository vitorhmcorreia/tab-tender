import { cleanUrl, type CleanOptions } from './url-clean.ts';

/** What the user can look back at: totals, and the links themselves if they asked for that. */
export interface Cleaned {
  links: number;
  trackers: number;
  /** Newest first. Empty unless `cleaning.history` is on. */
  history: CleanedLink[];
}

export interface CleanedLink {
  at: number;
  from: string;
  to: string;
  removed: string[];
}

export const NOTHING_CLEANED: Cleaned = { links: 0, trackers: 0, history: [] };
export const MAX_HISTORY = 100;

export function addCleaned(cleaned: Cleaned, links: readonly CleanedLink[], keepLinks: boolean): Cleaned {
  const changed = links.filter((l) => l.removed.length);
  if (!changed.length) return cleaned;
  return {
    links: cleaned.links + changed.length,
    trackers: cleaned.trackers + changed.reduce((n, l) => n + l.removed.length, 0),
    history: keepLinks
      ? [...changed.toReversed(), ...cleaned.history].slice(0, MAX_HISTORY)
      : cleaned.history,
  };
}

/**
 * What was removed, if `to` is `from` after our own cleaning and not some other page. The
 * browser may have changed `http` to `https` at the same time.
 */
export function cleanedBetween(from: string, to: string, options: CleanOptions): string[] | null {
  const before = cleanUrl(from, options);
  const after = cleanUrl(to, options);
  const secure = (url: string): string => url.replace(/^http:/, 'https:');
  if (secure(before.url) !== secure(after.url)) return null;
  const left = [...after.removed];
  const removed = before.removed.filter((name) => {
    const at = left.indexOf(name);
    if (at !== -1) left.splice(at, 1);
    return at === -1;
  });
  return removed.length ? removed : null;
}
