import { GLOBAL_PARAMS, SITE_TRACKERS } from './trackers.ts';
import { matchesUrl } from './url-match.ts';

export interface CleanOptions {
  extraParams?: readonly string[];
  leaveAlone?: readonly string[];
}

export interface CleanResult {
  url: string;
  /** Names of what was removed, in the order they appeared. */
  removed: string[];
}

/** Turns `['utm_*', 'fbclid']` into a fast, case-insensitive test. */
export function paramMatcher(names: readonly string[]): (name: string) => boolean {
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const raw of names) {
    const name = raw.trim().toLowerCase();
    if (name.endsWith('*')) {
      // A bare `*` would strip everything, which is never what a tracker list means.
      if (name.length > 1) prefixes.push(name.slice(0, -1));
    } else if (name) {
      exact.add(name);
    }
  }
  return (name) => {
    const n = name.toLowerCase();
    return exact.has(n) || prefixes.some((p) => n.startsWith(p));
  };
}

const isGlobal = paramMatcher(GLOBAL_PARAMS);
const siteRules = SITE_TRACKERS.map((s) => ({
  host: new RegExp(`^${s.host}$`),
  path: s.path === undefined ? null : new RegExp(`^${s.path}$`),
  lastPart: s.lastPart === undefined ? null : new RegExp(`/${s.lastPart}[^/]*/?$`),
  test: paramMatcher(s.params),
}));

/**
 * Removes known tracking parameters and leaves every other byte as it was.
 *
 * It edits the string instead of going through `URLSearchParams`, which would re-encode
 * the parameters it keeps (`%20` → `+`, `?a` → `?a=`) and can break signed links.
 */
export function cleanUrl(url: string, options: CleanOptions = {}): CleanResult {
  const unchanged: CleanResult = { url, removed: [] };
  if (!/^https?:/i.test(url)) return unchanged;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return unchanged;
  }
  if (options.leaveAlone?.some((p) => matchesUrl(p, url))) return unchanged;

  const isExtra = paramMatcher(options.extraParams ?? []);
  const sites = siteRules.filter(
    (s) => s.host.test(parsed.hostname) && (!s.path || s.path.test(parsed.pathname)),
  );
  const isTracker = (name: string): boolean =>
    isGlobal(name) || isExtra(name) || sites.some((s) => s.test(name));

  const removed: string[] = [];
  const hashAt = url.indexOf('#');
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  let hash = hashAt === -1 ? '' : url.slice(hashAt);
  const queryAt = beforeHash.indexOf('?');
  let base = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  let query = queryAt === -1 ? '' : beforeHash.slice(queryAt);

  for (const s of sites) {
    const suffix = s.lastPart?.exec(base);
    if (suffix) {
      removed.push(decode(suffix[0].replaceAll('/', '')));
      base = base.slice(0, suffix.index);
    }
  }
  if (query.length > 1) {
    const kept = strip(query.slice(1), isTracker, removed);
    query = kept ? `?${kept}` : '';
  }
  // Some senders put trackers after `#`. Only touch it when the whole fragment is
  // parameters, so anchors and single-page-app routes are never affected.
  if (/^#[\w.$-]+=[^&/]*(&[\w.$-]+=[^&/]*)*$/.test(hash)) {
    const kept = strip(hash.slice(1), isGlobal, removed);
    hash = kept ? `#${kept}` : '';
  }
  return removed.length ? { url: base + query + hash, removed } : unchanged;
}

function strip(params: string, isTracker: (n: string) => boolean, removed: string[]): string {
  return params
    .split('&')
    .filter((part) => {
      const eq = part.indexOf('=');
      const name = decode(eq === -1 ? part : part.slice(0, eq));
      if (!name || !isTracker(name)) return true;
      removed.push(name);
      return false;
    })
    .join('&');
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text.replaceAll('+', ' '));
  } catch {
    return text;
  }
}

/** Two tabs with the same key show the same page. */
export function pageKey(url: string, options: CleanOptions = {}): string {
  const cleaned = cleanUrl(url, options).url;
  try {
    const u = new URL(cleaned);
    // A lone `#` or `?` changes the text of a link but not the page.
    if (!u.hash) u.hash = '';
    if (!u.search) u.search = '';
    return u.href;
  } catch {
    return cleaned;
  }
}
