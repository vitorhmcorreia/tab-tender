import { addCleaned, cleanedBetween, type CleanedLink } from '../core/cleaned.ts';
import { cleanRules, type CleanRule } from '../core/clean-rules.ts';
import type { Settings } from '../core/types.ts';
import { cleanUrl } from '../core/url-clean.ts';
import { readSettings } from '../shared/storage.ts';
import { updateCleaned } from './store.ts';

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

const AGAIN_MS = 10_000;
const TOO_OFTEN = 3;

export interface PageRequest {
  requestId: string;
  tabId: number;
  url: string;
}

/*
 * Kept in memory on purpose: both matter for seconds, while requests keep this script
 * running. If it stops anyway, a count is one short.
 */
const asked = new Map<string, string>();
const recent = new Map<string, number[]>();

/**
 * The first address of a request, before any rule. Several rules can act one after the
 * other, and Chromium reports only the first of those redirects, so they aren't followed.
 */
export function pageAsked({ requestId, url }: PageRequest): void {
  if (!asked.has(requestId)) asked.set(requestId, url);
}

export function pageFailed({ requestId }: PageRequest): void {
  asked.delete(requestId);
}

/** The address that was really sent, or found in the cache. The difference is our cleaning. */
export function pageSent({ requestId, tabId, url: to }: PageRequest): Promise<void> | undefined {
  const from = asked.get(requestId);
  // The site can answer with a redirect, and then the next address is asked for.
  asked.delete(requestId);
  return from === undefined || from === to ? undefined : noteBrowsing(tabId, from, to);
}

async function noteBrowsing(tabId: number, from: string, to: string): Promise<void> {
  const { cleaning } = await readSettings();
  if (!cleaning.auto) return;
  const removed = cleanedBetween(from, to, cleaning);
  if (!removed) return;
  await stopLoop(tabId, to);
  await noteCleaned([{ at: Date.now(), from, to, removed }]);
}

/**
 * A site that puts a parameter back each time it is removed would load forever. After the
 * third time in ten seconds it is left alone until the browser closes.
 */
async function stopLoop(tabId: number, to: string): Promise<void> {
  const now = Date.now();
  for (const [key, times] of recent) if (now - times.at(-1)! > AGAIN_MS) recent.delete(key);
  const key = `${tabId} ${to}`;
  const times = [...(recent.get(key) ?? []), now].filter((t) => now - t <= AGAIN_MS);
  recent.set(key, times);
  if (times.length !== TOO_OFTEN) return;
  const rules = await dnr.getSessionRules();
  await dnr.updateSessionRules({
    addRules: [
      {
        id: Math.max(0, ...rules.map((r) => r.id)) + 1,
        priority: 100,
        action: { type: 'allow' },
        condition: { requestDomains: [new URL(to).hostname], resourceTypes: ['main_frame'] },
      },
    ],
  });
}
