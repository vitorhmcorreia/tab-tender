import type { Cleaned } from '../core/cleaned.ts';
import type { Settings, TimerState } from '../core/types.ts';
import { normalizeSettings } from '../core/settings.ts';
import { readCleaned, readSettings, readState } from '../shared/storage.ts';

/**
 * All writes go through here, one at a time. Events arrive while earlier handlers are
 * still waiting on the browser, and an unguarded read-change-write would lose updates.
 *
 * Nothing is cached: the browser may stop this script at any moment, so storage is the
 * only truth.
 */
let queue: Promise<unknown> = Promise.resolve();

function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

/** `change` returns the new state, or the same object to write nothing. */
export function updateState(change: (state: TimerState) => TimerState): Promise<TimerState> {
  return exclusive(async () => {
    const before = await readState();
    const after = change(before);
    if (after !== before) await chrome.storage.local.set({ state: after });
    return after;
  });
}

export function updateSettings(
  change: (settings: Settings) => Settings,
): Promise<{ before: Settings; after: Settings }> {
  return exclusive(async () => {
    const before = await readSettings();
    const after = normalizeSettings(change(before));
    await chrome.storage.local.set({ settings: after });
    return { before, after };
  });
}

export function updateCleaned(change: (cleaned: Cleaned) => Cleaned): Promise<void> {
  return exclusive(async () => {
    const before = await readCleaned();
    const after = change(before);
    if (after !== before) await chrome.storage.local.set({ cleaned: after });
  });
}

/** The same guarantee for one value that lives until the browser closes. */
export function updateSession<T extends object>(
  key: string,
  change: (old: T | undefined) => T,
): Promise<void> {
  return exclusive(async () => {
    const before = (await chrome.storage.session.get(key))[key] as T | undefined;
    const after = change(before);
    if (after !== before) await chrome.storage.session.set({ [key]: after });
  });
}

type SessionMap = Record<string, number | boolean>;

/** Small per-tab facts that should not outlive the browser session. */
export async function readTabFact(
  name: 'audible' | 'typing',
  tabId: number,
): Promise<number | boolean | null> {
  const stored = (await chrome.storage.session.get(name))[name] as SessionMap | undefined;
  return stored?.[tabId] ?? null;
}

export function writeTabFact(
  name: 'audible' | 'typing',
  tabId: number,
  value: number | boolean | null,
): Promise<void> {
  return exclusive(async () => {
    const stored = ((await chrome.storage.session.get(name))[name] ?? {}) as SessionMap;
    if ((stored[tabId] ?? null) === value) return;
    const others = Object.fromEntries(Object.entries(stored).filter(([id]) => id !== String(tabId)));
    await chrome.storage.session.set({ [name]: value === null ? others : { ...others, [tabId]: value } });
  });
}
