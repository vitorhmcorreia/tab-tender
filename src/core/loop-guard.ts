/**
 * Notices a site that puts a tracker back each time it is removed, which would load forever.
 *
 * Only what the site does by itself counts: a page that opens an address without a click, or
 * a redirect. Whatever a person opens starts the count over, however often they do it. The
 * address doesn't matter, because it can be another one each time.
 */

/** `nobody`: the browser fetches a page ahead of time, in case it is opened. */
export type StartedBy = 'person' | 'page' | 'unknown' | 'nobody';

export interface Start {
  requestHeaders?: readonly { name: string }[];
  /** The page that asked, in Chromium and in Firefox. Missing for a typed address. */
  initiator?: string;
  originUrl?: string;
}

/** Browsers say it in a header, but only to `https` sites and this computer. */
export function startedBy({ requestHeaders = [], initiator, originUrl }: Start): StartedBy {
  const names = new Set(requestHeaders.map((h) => h.name.toLowerCase()));
  // Also without a page that asked, but it says nothing about a person.
  if (names.has('sec-purpose')) return 'nobody';
  if (!(initiator ?? originUrl)) return 'person';
  if (names.has('sec-fetch-user')) return 'person';
  return names.has('sec-fetch-mode') ? 'page' : 'unknown';
}

/** Per site, when it was cleaned. */
type Counts = Map<string, number[]>;

/** What happened in one tab since a person last opened something there, as one request sees it. */
export interface Run {
  last: number;
  /** What the site surely did by itself, since the last start that may have been a click. */
  sure: Counts;
  /** Also what may have been a click. One click can lead through several addresses, so once per request. */
  all: Counts;
  /** The sites this request already added to `all`. */
  counted: Set<string>;
}

const SURE = { times: 3, withinMs: 30_000 };
/** More than anybody is likely to click. */
const ALL = { times: 6, withinMs: 10_000 };

export class LoopGuard {
  readonly #runs = new Map<number, Run>();

  /** A tab asks for a page. Redirects belong to the same request and aren't reported here. */
  opened(tabId: number, by: StartedBy, now: number): Run {
    for (const [id, run] of this.#runs) if (now - run.last > SURE.withinMs) this.#runs.delete(id);
    const before = by === 'person' || by === 'nobody' ? undefined : this.#runs.get(tabId);
    const run: Run = {
      last: now,
      sure: (by === 'page' && before?.sure) || new Map<string, number[]>(),
      all: before?.all ?? new Map<string, number[]>(),
      counted: new Set(),
    };
    if (by !== 'nobody') this.#runs.set(tabId, run);
    return run;
  }
}

/** Counts a cleaned address. True if this is a loop. A redirect is `by` the page. */
export function loops(run: Run, host: string, by: StartedBy, now: number): boolean {
  if (by === 'person' || by === 'nobody') return false;
  const tooMany = (counts: Counts, { times, withinMs }: typeof SURE): boolean => {
    const recent = [...(counts.get(host) ?? []), now].filter((t) => now - t <= withinMs);
    counts.set(host, recent);
    return recent.length >= times;
  };
  const maybe = !run.counted.has(host) && tooMany(run.all, ALL);
  run.counted.add(host);
  const surely = by === 'page' && tooMany(run.sure, SURE);
  if (!maybe && !surely) return false;
  run.all.delete(host);
  run.sure.delete(host);
  return true;
}

/** Whether a looping site covers this address. As in the browser's rules, subdomains too. */
export function covers(site: string, url: string): boolean {
  const host = URL.canParse(url) ? new URL(url).hostname : '';
  return host === site || host.endsWith(`.${site}`);
}
