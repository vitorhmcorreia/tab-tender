import {
  afterRefresh,
  claimOrphan,
  clock,
  dropOldOrphans,
  eligibility,
  isWebPage,
  matchRules,
  newTimer,
  reconcile,
  resolveTimer,
  RESTORE_WINDOW_MS,
  resume,
} from '../core/schedule.ts';
import type { Rule, Settings, TabInfo, Timer } from '../core/types.ts';
import type { RefreshAllResult, Scope } from '../shared/messages.ts';
import { queryAllTabs, queryTabs, readSettings, readState, toTabInfo } from '../shared/storage.ts';
import { paintBadges } from './badge.ts';
import { arm, gap, reasonToSkip, tick } from './engine.ts';
import { updateState } from './store.ts';
import { watchTyping } from './typing.ts';

/** What the user can do to timers, and how timers follow their tabs. */

async function getTab(tabId: number): Promise<TabInfo> {
  const tab = toTabInfo(await chrome.tabs.get(tabId));
  if (!tab) throw new Error('That tab is gone');
  return tab;
}

async function changed(tabId?: number): Promise<void> {
  await arm();
  await paintBadges(tabId);
  void guardTyping(tabId);
}

/** Every tab with a timer must be watched, however it got the timer. */
async function guardTyping(only?: number): Promise<void> {
  const [settings, { timers }, tabs] = await Promise.all([readSettings(), readState(), queryAllTabs()]);
  if (!settings.guards.typing) return;
  const awake = new Set(tabs.filter((t) => !t.discarded).map((t) => t.id));
  for (const timer of timers) {
    if (timer.stopped || !awake.has(timer.tabId) || (only ?? timer.tabId) !== timer.tabId) continue;
    void watchTyping(timer.tabId, true);
  }
}

export async function setTimer(tabId: number, intervalSec: number): Promise<void> {
  const [tab, settings] = await Promise.all([getTab(tabId), readSettings()]);
  if (!isWebPage(tab.url)) throw new Error('This page cannot be refreshed on a timer');
  if (matchRules(settings.rules, tab.url).never) throw new Error('This page is set to never refresh');
  await updateState((s) => {
    const old = s.timers.find((t) => t.tabId === tabId);
    const timer = newTimer(tab, 'tab', intervalSec, clock(s, Date.now()), {
      evenWhenViewing: old?.evenWhenViewing ?? false,
      lastRefreshAt: old?.lastRefreshAt ?? null,
    });
    return { ...s, timers: [...s.timers.filter((t) => t !== old), timer] };
  });
  await chrome.storage.local.set({ lastIntervalSec: intervalSec });
  await changed(tabId);
}

/** Stopping a rule's timer must be remembered, or the rule would start it right again. */
const stopped = (timer: Timer, rule: Rule | null): Timer[] =>
  rule ? [{ ...timer, origin: 'rule', ruleId: rule.id, stopped: true, hold: null }] : [];

export async function stopTimers(scope: { tabId: number } | { windowId: Scope }): Promise<number> {
  const settings = await readSettings();
  // "All windows" includes app and pop-up windows: a rule can start timers there too.
  const windowId = 'windowId' in scope ? scope.windowId : null;
  const inWindow = windowId === null ? null : new Set((await queryTabs({ windowId })).map((t) => t.id));
  let count = 0;
  await updateState((s) => ({
    ...s,
    timers: s.timers.flatMap((timer) => {
      const hit = 'tabId' in scope ? timer.tabId === scope.tabId : (inWindow?.has(timer.tabId) ?? true);
      if (!hit || timer.stopped) return [timer];
      count++;
      return stopped(timer, matchRules(settings.rules, timer.url).refresh);
    }),
  }));
  await changed('tabId' in scope ? scope.tabId : undefined);
  return count;
}

export async function setAll(scope: Scope, intervalSec: number): Promise<number> {
  const settings = await readSettings();
  const tabs = (await queryTabs(scope === null ? {} : { windowId: scope })).filter(
    (t) => eligibility(t, settings) === 'ok',
  );
  const now = Date.now();
  await updateState((s) => {
    const old = new Map(s.timers.map((t) => [t.tabId, t]));
    for (const tab of tabs) {
      const evenWhenViewing = old.get(tab.id)?.evenWhenViewing ?? false;
      old.set(tab.id, newTimer(tab, 'all', intervalSec, clock(s, now), { evenWhenViewing }));
    }
    return { ...s, timers: [...old.values()] };
  });
  await chrome.storage.local.set({ lastIntervalSec: intervalSec });
  await changed();
  return tabs.length;
}

export async function setEvenWhenViewing(tabId: number, value: boolean): Promise<void> {
  await updateState((s) => ({
    ...s,
    timers: s.timers.map((t) => (t.tabId === tabId ? { ...t, evenWhenViewing: value } : t)),
  }));
  await tick();
}

export async function refreshNow(tabId: number): Promise<void> {
  const { refresh } = await readSettings();
  await updateState((s) => ({
    ...s,
    timers: s.timers.map((t) => (t.tabId === tabId ? afterRefresh(t, clock(s, Date.now())) : t)),
  }));
  await chrome.tabs.reload(tabId, { bypassCache: refresh.bypassCache });
  await changed(tabId);
}

let refreshingAll: Promise<RefreshAllResult> | null = null;

/** Refreshes every open page once, with or without a timer. A second press joins the first. */
export function refreshAll(): Promise<RefreshAllResult> {
  refreshingAll ??= refreshEach().finally(() => (refreshingAll = null));
  return refreshingAll;
}

async function refreshEach(): Promise<RefreshAllResult> {
  const result: RefreshAllResult = { refreshed: 0, busy: 0, unloaded: 0, excluded: 0, offline: 0, silent: 0 };
  const startedAt = Date.now();
  let wait = false;
  for (const { id } of await queryTabs({})) {
    if (wait) await gap();
    wait = false;
    // With many tabs this takes a while, so look at each one only when its turn comes.
    const tab = await getTab(id).catch(() => null);
    if (!tab || !isWebPage(tab.url)) continue;
    // Its own timer can come first, also while the page is being asked.
    const alreadyDone = async (): Promise<boolean> =>
      (await readState()).timers.some((t) => t.tabId === id && (t.lastRefreshAt ?? 0) >= startedAt);
    if (await alreadyDone()) {
      result.refreshed++;
      continue;
    }
    const reason = await reasonToSkip(tab, await readSettings());
    if (reason) {
      const known = reason in result ? (reason as Exclude<keyof RefreshAllResult, 'refreshed'>) : 'busy';
      result[known]++;
      continue;
    }
    if (await alreadyDone()) {
      result.refreshed++;
      continue;
    }
    try {
      await refreshNow(id);
      result.refreshed++;
      wait = true;
    } catch {
      // Closed just now.
    }
  }
  return result;
}

export async function setPaused(paused: boolean): Promise<void> {
  await updateState((s) => {
    if (paused) return s.pausedAt === null ? { ...s, pausedAt: Date.now() } : s;
    return resume(s, Date.now());
  });
  await changed();
}

/** Undoes the loss of timers. A timer the user has set since then is left alone. */
export async function restoreTimers(lost: readonly Timer[]): Promise<void> {
  const [settings, open] = await Promise.all([readSettings(), queryAllTabs()]);
  const tabs = new Map(open.map((t) => [t.id, t]));
  await updateState((s) => {
    const now = new Map(s.timers.map((t) => [t.tabId, t]));
    for (const timer of lost) {
      const tab = tabs.get(timer.tabId);
      if (!tab || (now.get(tab.id)?.origin ?? 'rule') !== 'rule') continue;
      const back = resolveTimer(tab, timer, settings, clock(s, Date.now()));
      if (back) now.set(tab.id, back);
    }
    return { ...s, timers: [...now.values()] };
  });
  await changed();
}

/** Takes back a "Stop" on a tab that a rule covers. */
export async function resumeRule(tabId: number): Promise<void> {
  await updateState((s) => ({ ...s, timers: s.timers.filter((t) => t.tabId !== tabId || !t.stopped) }));
  await syncTab(await getTab(tabId));
  await changed(tabId);
}

/** Brings one tab's timer in line with its current address, pin state and the rules. */
export async function syncTab(tab: TabInfo): Promise<void> {
  const [settings, { startedAt }] = await Promise.all([
    readSettings(),
    chrome.storage.session.get<{ startedAt?: number }>('startedAt'),
  ]);
  const now = Date.now();
  const restoring = startedAt !== undefined && now - startedAt < RESTORE_WINDOW_MS;
  let touched = false;
  const state = await updateState((s) => {
    const current = s.timers.find((t) => t.tabId === tab.id);
    if (!current && restoring) {
      const claim = claimOrphan(s.orphans, tab, clock(s, now));
      if (claim) {
        touched = true;
        const timer = resolveTimer(tab, claim.timer, settings, clock(s, now));
        return { ...s, timers: [...s.timers, ...(timer ? [timer] : [])], orphans: claim.rest };
      }
    }
    const next = resolveTimer(tab, current, settings, clock(s, now));
    if (same(current, next)) return s;
    touched = true;
    return { ...s, timers: [...s.timers.filter((t) => t !== current), ...(next ? [next] : [])] };
  });
  if (touched) await arm();
  if (touched || state.timers.some((t) => t.tabId === tab.id)) await paintBadges(tab.id);
}

/** Applies the rules to every open tab, after a start or a settings change. */
export async function syncAll(settings: Settings, before?: Settings): Promise<void> {
  const tabs = await queryAllTabs();
  const now = Date.now();
  await updateState((s) => {
    const old = new Map(s.timers.map((t) => [t.tabId, t]));
    const timers = tabs.flatMap((tab) => {
      const current = old.get(tab.id);
      // "Never refresh this site" also ends the timers already running there.
      const newlyExcluded =
        before && matchRules(settings.rules, tab.url).never && !matchRules(before.rules, tab.url).never;
      return resolveTimer(tab, newlyExcluded ? undefined : current, settings, clock(s, now)) ?? [];
    });
    return { ...s, timers };
  });
  await changed();
}

export async function forgetTab(tabId: number, windowClosing: boolean): Promise<void> {
  const now = Date.now();
  let orphaned = false;
  await updateState((s) => {
    const timer = s.timers.find((t) => t.tabId === tabId);
    if (!timer) return s;
    orphaned = windowClosing && !timer.stopped;
    return {
      ...s,
      timers: s.timers.filter((t) => t !== timer),
      orphans: orphaned ? [...s.orphans, { timer, since: now }] : s.orphans,
    };
  });
  await arm();
  if (!orphaned) return;
  // A closing window may mean the browser is quitting, and then the timer must survive.
  // If other windows are still here in a moment, it was only a window.
  await new Promise((resolve) => setTimeout(resolve, 5000));
  if ((await chrome.windows.getAll()).length) {
    await updateState((s) => ({ ...s, orphans: s.orphans.filter((o) => o.since !== now) }));
  }
}

/** Chromium may give a tab a new id when it unloads or preloads it. */
export async function replaceTab(addedId: number, removedId: number): Promise<void> {
  await updateState((s) =>
    s.timers.some((t) => t.tabId === removedId)
      ? {
          ...s,
          timers: s.timers
            .filter((t) => t.tabId !== addedId)
            .map((t) => (t.tabId === removedId ? { ...t, tabId: addedId } : t)),
        }
      : s,
  );
  await changed(addedId);
}

/** First run after the browser starts or the extension is updated. */
export async function restore(): Promise<void> {
  const now = Date.now();
  const tabs = await queryAllTabs();
  await updateState((s) => reconcile(dropOldOrphans(s, now), tabs, now));
  await syncAll(await readSettings());
}

export const hasHeld = async (): Promise<boolean> => (await readState()).timers.some((t) => t.hold);

function same(a: Timer | undefined, b: Timer | undefined): boolean {
  return a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b));
}
