import { addCleaned, cleanedBetween, type CleanedLink } from '../core/cleaned.ts';
import { cleanRules, type CleanRule } from '../core/clean-rules.ts';
import {
  covers,
  LoopGuard,
  loops,
  type Run,
  type Start,
  startedBy,
  type StartedBy,
} from '../core/loop-guard.ts';
import type { Settings } from '../core/types.ts';
import { cleanUrl } from '../core/url-clean.ts';
import { readLooping, readSettings } from '../shared/storage.ts';
import { updateCleaned, updateSession } from './store.ts';

/*
 * Cleaning addresses while browsing. The browser does it by itself, from rules that stay
 * installed between sessions; this file installs them and notes what they did.
 */

const dnr = chrome.declarativeNetRequest;
let syncing: Promise<unknown> = Promise.resolve();

/** Makes the installed rules match the settings. */
export function syncCleaning(settings: Settings): Promise<void> {
  const run = syncing.then(() => install(settings));
  syncing = run.catch(() => undefined);
  return run;
}

async function install({ cleaning }: Settings): Promise<void> {
  const old = (await dnr.getDynamicRules()).map((r) => r.id);
  const wanted = cleaning.auto ? cleanRules(cleaning, __FIREFOX__) : [];
  if (!old.length && !wanted.length) return;
  const usable = (await Promise.all(wanted.map(supported))).filter((r) => r !== null);
  await dnr.updateDynamicRules({
    removeRuleIds: old,
    addRules: usable.map(({ priority, action, condition }, i) => ({
      id: i + 1,
      priority,
      action,
      condition: { ...condition, ...PAGES },
    })) as chrome.declarativeNetRequest.Rule[],
  });
}

/**
 * Only pages being opened, and never a form sent with POST: a redirect could lose its
 * contents. A search form (GET) is an ordinary address, and is cleaned like one.
 */
const PAGES = { resourceTypes: ['main_frame'], requestMethods: ['get'] };

/** One rule the browser refuses would make it refuse them all. */
async function supported(rule: CleanRule): Promise<CleanRule | null> {
  const regex = rule.condition.regexFilter;
  if (regex === undefined) return rule;
  const { isSupported } = await dnr.isRegexSupported({
    regex,
    isCaseSensitive: rule.condition.isUrlFilterCaseSensitive,
    requireCapturing: rule.action.type === 'redirect' && 'regexSubstitution' in rule.action.redirect,
  });
  if (isSupported) return rule;
  if (rule.fallback === undefined) {
    console.warn('[tab-tender] The browser refused a cleaning rule', regex);
    return null;
  }
  return supported({
    priority: rule.priority,
    action: rule.action,
    condition: { ...rule.condition, regexFilter: rule.fallback },
  });
}

export async function noteCleaned(links: readonly CleanedLink[]): Promise<void> {
  const { cleaning } = await readSettings();
  await updateCleaned((cleaned) => addCleaned(cleaned, links, cleaning.history));
}

/** Cleans a link for the user and notes it. */
export async function cleanAndNote(url: string): Promise<string> {
  const { cleaning } = await readSettings();
  const { url: to, removed } = cleanUrl(url, cleaning);
  await noteCleaned([{ at: Date.now(), from: url, to, removed }]);
  return to;
}

export interface PageRequest extends Start {
  requestId: string;
  tabId: number;
  url: string;
}

interface Asked {
  /** The address before any rule, until it is sent. */
  from: string | null;
  /** Known once something was sent. After that, only the site's redirects can follow. */
  run: Run | null;
}

/*
 * Kept in memory on purpose: both matter for seconds, while requests keep this script
 * running. If it stops anyway, a count is one short.
 */
const asked = new Map<string, Asked>();
const guard = new LoopGuard();

/**
 * The first address of a request, before any rule. Several rules can act one after the
 * other, and Chromium reports only the first of those redirects, so they aren't followed.
 */
export function pageAsked({ requestId, url }: PageRequest): void {
  const request = asked.get(requestId);
  if (request) request.from ??= url;
  else asked.set(requestId, { from: url, run: null });
}

export function pageFailed({ requestId }: PageRequest): void {
  asked.delete(requestId);
}

/** The address that was really sent. The difference is our cleaning. */
export function pageSent(details: PageRequest): Promise<void> | undefined {
  const request = asked.get(details.requestId);
  if (!request) return;
  const { from } = request;
  // The site can answer with a redirect, and then the next address is asked for.
  request.from = null;
  let by: StartedBy = 'page';
  if (!request.run) {
    by = startedBy(details);
    request.run = guard.opened(details.tabId, by, Date.now());
  }
  if (from === null || from === details.url) return;
  return noteBrowsing(from, details.url, request.run, by);
}

/** The page arrives, perhaps from the cache without having been sent for. */
export function pageAnswered(details: PageRequest): Promise<void> | undefined {
  const noting = pageSent(details);
  asked.delete(details.requestId);
  return noting;
}

async function noteBrowsing(from: string, to: string, run: Run, by: StartedBy): Promise<void> {
  const { cleaning } = await readSettings();
  if (!cleaning.auto) return;
  const removed = cleanedBetween(from, to, cleaning);
  if (!removed) return;
  const site = new URL(to).hostname;
  if (loops(run, site, by, Date.now())) await setLooping((sites) => [...new Set([...sites, site])]);
  await noteCleaned([{ at: Date.now(), from, to, removed }]);
}

/** The popup's way back, for a site that was left alone without need. */
export const cleanAgain = (url: string): Promise<void> =>
  setLooping((sites) => sites.filter((site) => !covers(site, url)));

/** Leaves these sites alone until the browser closes. */
async function setLooping(change: (sites: string[]) => string[]): Promise<void> {
  await updateSession<string[]>('looping', (sites = []) => change(sites));
  return syncLooping();
}

/** Makes the browser's rule match the list. An update clears the list, but not the rule. */
export function syncLooping(): Promise<void> {
  const run = syncing.then(async () => {
    const [sites, old] = await Promise.all([readLooping(), dnr.getSessionRules()]);
    await dnr.updateSessionRules({
      removeRuleIds: old.map((r) => r.id),
      addRules: sites.length
        ? [
            {
              id: 1,
              priority: 100,
              action: { type: 'allow' },
              condition: { requestDomains: sites, resourceTypes: ['main_frame'] },
            },
          ]
        : [],
    });
  });
  syncing = run.catch(() => undefined);
  return run;
}
