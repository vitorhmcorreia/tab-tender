/**
 * Notices a site that puts a tracker back each time it is removed, which would load forever.
 *
 * Only what the site does by itself counts: a page that opens an address without a click, or
 * a redirect. Whatever a person opens starts the count over, however often they do it. The
 * address doesn't matter, because it can be another one each time.
 */

export type StartedBy = 'person' | 'page' | 'unknown';

export interface Start {
  requestHeaders?: readonly { name: string }[];
  /** The page that asked, in Chromium and in Firefox. Missing when the browser itself did. */
  initiator?: string;
  originUrl?: string;
}

/** Browsers say it in a header, but only to `https` sites and this computer. */
export function startedBy({ requestHeaders = [], initiator, originUrl }: Start): StartedBy {
  if (!(initiator ?? originUrl)) return 'person';
  const names = new Set(requestHeaders.map((h) => h.name.toLowerCase()));
  if (names.has('sec-fetch-user')) return 'person';
  return names.has('sec-fetch-mode') ? 'page' : 'unknown';
}

/** What happened in one tab since a person last opened something there. */
export interface Run {
  /** Something in it may have been a person's click after all. */
  unsure: boolean;
  last: number;
  /** Per site, when it was cleaned. */
  cleaned: Map<string, number[]>;
}

const SURE = { times: 3, withinMs: 30_000 };
/** More than anybody clicks. */
const UNSURE = { times: 6, withinMs: 10_000 };

export class LoopGuard {
  readonly #runs = new Map<number, Run>();

  /** A tab asks for a page. Redirects belong to the same request and aren't reported here. */
  opened(tabId: number, by: StartedBy, now: number): Run {
    for (const [id, run] of this.#runs) if (now - run.last > SURE.withinMs) this.#runs.delete(id);
    const before = by === 'person' ? undefined : this.#runs.get(tabId);
    const run = before ?? { unsure: false, last: now, cleaned: new Map<string, number[]>() };
    run.last = now;
    if (by === 'unknown') run.unsure = true;
    this.#runs.set(tabId, run);
    return run;
  }
}

/** Counts an address the site asked for by itself. True if this is a loop. */
export function loops(run: Run, host: string, now: number): boolean {
  const { times, withinMs } = run.unsure ? UNSURE : SURE;
  const cleaned = [...(run.cleaned.get(host) ?? []), now].filter((t) => now - t <= SURE.withinMs);
  run.cleaned.set(host, cleaned);
  if (cleaned.filter((t) => now - t <= withinMs).length < times) return false;
  run.cleaned.delete(host);
  return true;
}

/** The entry of the list of looping sites that covers this address. As in the browser's rules, subdomains too. */
export function loopingSite(sites: readonly string[], url: string): string | undefined {
  const host = URL.canParse(url) ? new URL(url).hostname : '';
  return sites.find((site) => host === site || host.endsWith(`.${site}`));
}
