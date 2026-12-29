import type { HoldReason, Orphan, Rule, Settings, TabInfo, Timer, TimerOrigin, TimerState } from './types.ts';
import { pageKey } from './url-clean.ts';
import { matchesPattern, parsePattern } from './url-match.ts';

/** Sound must have stopped for this long, so a pause in a call is not taken for its end. */
export const AUDIO_QUIET_MS = 2 * 60_000;
/** Leaving a tab for a moment, to copy something, is not the same as being done with it. */
export const VIEWING_GRACE_MS = 30_000;
/** Without keyboard or mouse use for this long, the user counts as away. */
export const IDLE_AFTER_SEC = 10 * 60;
/** How long a timer waits for a tab that doesn't come back. */
export const ORPHAN_LIFE_MS = 7 * 24 * 3600_000;
/** How long after a browser start a restored tab can get its timer back. */
export const RESTORE_WINDOW_MS = 10 * 60_000;
export const EMPTY_STATE: TimerState = { timers: [], orphans: [], pausedAt: null };

/** For reasons the browser announces with an event, this is only a safety net. */
const RECHECK_MS: Record<HoldReason, number> = {
  offline: 30_000,
  typing: 30_000,
  locked: 60_000,
  idle: 60_000,
  audio: 30_000,
  viewing: 5 * 60_000,
  excluded: 10 * 60_000,
  internal: 10 * 60_000,
  unloaded: 10 * 60_000,
};

/** While paused the clock stands still, so what is set meanwhile counts from the pause. */
export const clock = (state: TimerState, now: number): number => state.pausedAt ?? now;

export const isWebPage = (url: string): boolean => /^(https?|file):/i.test(url);

export interface RuleMatch {
  never: Rule | null;
  refresh: Rule | null;
}

/** `never` beats everything; otherwise the first matching refresh rule wins. */
export function matchRules(rules: readonly Rule[], url: string): RuleMatch {
  const result: RuleMatch = { never: null, refresh: null };
  for (const rule of rules) {
    if (!rule.enabled || result[rule.action]) continue;
    const pattern = parsePattern(rule.pattern);
    if (pattern && matchesPattern(pattern, url)) result[rule.action] = rule;
  }
  return result;
}

export type Eligibility = 'ok' | 'pinned' | 'excluded' | 'internal';

/** Can an "all tabs" timer or a rule touch this tab? */
export function eligibility(tab: TabInfo, settings: Settings): Eligibility {
  if (!isWebPage(tab.url)) return 'internal';
  if (matchRules(settings.rules, tab.url).never) return 'excluded';
  if (tab.pinned && settings.refresh.skipPinned) return 'pinned';
  return 'ok';
}

export function newTimer(
  tab: TabInfo,
  origin: TimerOrigin,
  intervalSec: number,
  now: number,
  extra: Partial<Timer> = {},
): Timer {
  return {
    tabId: tab.id,
    url: tab.url,
    origin,
    ruleId: null,
    intervalSec,
    dueAt: now + intervalSec * 1000,
    hold: null,
    evenWhenViewing: false,
    lastRefreshAt: null,
    stopped: false,
    ...extra,
  };
}

/**
 * The one place that decides which timer a tab should have. Called whenever the tab or
 * the settings change; calling it twice changes nothing.
 */
export function resolveTimer(
  tab: TabInfo,
  current: Timer | undefined,
  settings: Settings,
  now: number,
): Timer | undefined {
  const kept = current && { ...current, url: tab.url };
  // Mid-navigation a tab can briefly be about:blank. Don't lose its timer over that.
  if (!isWebPage(tab.url)) return kept && (kept.origin !== 'rule' || kept.stopped) ? kept : undefined;

  const { never, refresh } = matchRules(settings.rules, tab.url);
  if (kept?.stopped) {
    // "Stop" was about that rule. Another rule, or another site, starts afresh.
    return refresh && refresh.id === kept.ruleId ? kept : resolveTimer(tab, undefined, settings, now);
  }
  const skipPinned = tab.pinned && settings.refresh.skipPinned;
  if (kept && kept.origin !== 'rule') {
    return kept.origin === 'all' && skipPinned ? undefined : kept;
  }
  if (never || !refresh || skipPinned) return undefined;
  if (!kept) return newTimer(tab, 'rule', refresh.intervalSec, now, { ruleId: refresh.id });
  if (kept.intervalSec === refresh.intervalSec) return { ...kept, ruleId: refresh.id };
  return {
    ...kept,
    ruleId: refresh.id,
    intervalSec: refresh.intervalSec,
    hold: null,
    dueAt: (kept.lastRefreshAt ?? now) + refresh.intervalSec * 1000,
  };
}

export interface HoldFacts {
  tab: TabInfo;
  online: boolean;
  locked: boolean;
  idle: boolean;
  viewing: boolean;
  /** When the user last left this tab, if that was recent. */
  leftAt: number | null;
  lastAudibleAt: number | null;
  now: number;
}

/** Everything except typing, which needs a question to the page and is asked last. */
export function holdReason(
  timer: Pick<Timer, 'origin' | 'evenWhenViewing'>,
  f: HoldFacts,
  settings: Settings,
): HoldReason | null {
  const { guards } = settings;
  if (!isWebPage(f.tab.url)) return 'internal';
  if (matchRules(settings.rules, f.tab.url).never) return 'excluded';
  if (guards.offline && !f.online && !f.tab.url.startsWith('file:')) return 'offline';
  if (guards.locked && f.locked) return 'locked';
  if (guards.idle && f.idle) return 'idle';
  // An unloaded tab loads fresh when opened. Waking a hundred of them to refresh them
  // would use the very memory the browser just saved. One chosen tab is different.
  if (f.tab.discarded && timer.origin !== 'tab') return 'unloaded';
  if (guards.viewing && !timer.evenWhenViewing) {
    if (f.viewing || (f.leftAt !== null && f.now - f.leftAt < VIEWING_GRACE_MS)) return 'viewing';
  }
  if (guards.audio) {
    const quietFor = f.lastAudibleAt === null ? Infinity : f.now - f.lastAudibleAt;
    if (f.tab.audible || quietFor < AUDIO_QUIET_MS) return 'audio';
  }
  return null;
}

export function putOnHold(
  timer: Timer,
  reason: HoldReason,
  now: number,
  recheckAt = now + RECHECK_MS[reason],
): Timer {
  const since = timer.hold?.reason === reason ? timer.hold.since : now;
  return { ...timer, hold: { reason, since, recheckAt } };
}

/** The next refresh counts from the actual one, so late refreshes never pile up. */
export function afterRefresh(timer: Timer, now: number): Timer {
  return { ...timer, hold: null, lastRefreshAt: now, dueAt: now + timer.intervalSec * 1000 };
}

export function isDue(timer: Timer, now: number): boolean {
  return !timer.stopped && timer.dueAt <= now;
}

/** When the engine must wake up next, or `null` when there is nothing to wait for. */
export function nextWake(state: TimerState): number | null {
  let next = Infinity;
  for (const o of state.orphans) next = Math.min(next, o.since + ORPHAN_LIFE_MS);
  for (const t of state.pausedAt === null ? state.timers : []) {
    if (!t.stopped) next = Math.min(next, Math.max(t.dueAt, t.hold?.recheckAt ?? 0));
  }
  return next === Infinity ? null : next;
}

/** Forgets timers, and with them addresses, whose tab has been gone for too long. */
export function dropOldOrphans(state: TimerState, now: number): TimerState {
  const orphans = state.orphans.filter((o) => now - o.since < ORPHAN_LIFE_MS);
  return orphans.length === state.orphans.length ? state : { ...state, orphans };
}

/** Shifts every timer by the length of the pause, so nothing is suddenly overdue. */
export function resume(state: TimerState, now: number): TimerState {
  if (state.pausedAt === null) return state;
  const paused = now - state.pausedAt;
  return {
    ...state,
    pausedAt: null,
    timers: state.timers.map((t) => ({ ...t, dueAt: t.dueAt + paused })),
  };
}

/**
 * Tab ids change when the browser restarts. Gives each stored timer to the tab that now
 * shows the same page, each tab at most once; the rest wait as orphans, because the
 * browser may still be restoring its tabs.
 */
export function reconcile(state: TimerState, tabs: readonly TabInfo[], now: number): TimerState {
  const free = new Map(tabs.map((t) => [t.id, t]));
  const timers: Timer[] = [];
  let waiting: Orphan[] = [];

  // An extension reload keeps tab ids. Same id and same page: nothing happened to it.
  for (const timer of state.timers) {
    const tab = free.get(timer.tabId);
    if (tab && pageKey(tab.url) === pageKey(timer.url)) {
      free.delete(tab.id);
      timers.push(timer);
    } else {
      waiting.push({ timer, since: now });
    }
  }
  waiting.push(...state.orphans);
  for (const same of [
    (a: string, b: string): boolean => a === b,
    (a: string, b: string): boolean => pageKey(a) === pageKey(b),
  ]) {
    waiting = waiting.filter(({ timer }) => {
      const tab = [...free.values()].find((t) => same(t.url, timer.url));
      if (!tab) return true;
      free.delete(tab.id);
      timers.push(adopt(timer, tab, clock(state, now)));
      return false;
    });
  }
  return { ...state, timers, orphans: waiting };
}

/** Gives a waiting timer to a tab the browser has just restored. */
export function claimOrphan(
  orphans: readonly Orphan[],
  tab: TabInfo,
  now: number,
): { timer: Timer; rest: Orphan[] } | null {
  const i = orphans.findIndex((o) => pageKey(o.timer.url) === pageKey(tab.url));
  if (i === -1) return null;
  return { timer: adopt(orphans[i]!.timer, tab, now), rest: orphans.filter((_, n) => n !== i) };
}

// The page was just loaded by the browser, so it gets a full interval.
const adopt = (timer: Timer, tab: TabInfo, now: number): Timer => ({
  ...timer,
  tabId: tab.id,
  url: tab.url,
  hold: null,
  dueAt: now + timer.intervalSec * 1000,
});
