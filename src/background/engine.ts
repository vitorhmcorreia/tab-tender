import { afterRefresh, holdReason, isDue, nextWake, putOnHold } from '../core/schedule.ts';
import type { HoldReason, Timer } from '../core/types.ts';
import { readSettings, readState, toTabInfo } from '../shared/storage.ts';
import { paintBadges } from './badge.ts';
import { readTabFact, updateState } from './store.ts';
import { hasUnsavedText } from './typing.ts';

/**
 * One alarm drives every timer: it is always set for whichever is due next. See
 * ARCHITECTURE.md, "The refresh engine".
 */
export const ALARM = 'tick';

/** Pause between two refreshes, so fifty tabs do not hit the network at once. */
const GAP_MS = 500;
/** Chrome postpones alarms closer than this; a plain timeout covers the gap. */
const ALARM_FLOOR_MS = 30_000;
/** The page was loaded some other way since, so refreshing right now would be a waste. */
const STARTS_OVER: readonly HoldReason[] = ['unloaded', 'internal', 'excluded'];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let running: Promise<void> | null = null;
let again = false;
let timeout: ReturnType<typeof setTimeout> | undefined;

/** Refreshes whatever is due. Calls that arrive while it runs cause one more pass. */
export function tick(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await pass();
      } while (again);
    } finally {
      running = null;
      await arm();
    }
  })();
  return running;
}

/** Sets the alarm for the next timer. Call after any change to the timers. */
export async function arm(): Promise<void> {
  clearTimeout(timeout);
  const at = nextWake(await readState());
  if (at === null) {
    await chrome.alarms.clear(ALARM);
    return;
  }
  const wait = at - Date.now();
  if (wait < ALARM_FLOOR_MS) timeout = setTimeout(() => void tick(), Math.max(0, wait));
  await chrome.alarms.create(ALARM, { when: Math.max(at, Date.now() + 1000) });
}

async function pass(): Promise<void> {
  const state = await readState();
  if (state.pausedAt !== null) return;
  const due = state.timers.filter((t) => isDue(t, Date.now())).sort((a, b) => a.dueAt - b.dueAt);
  if (!due.length) return;

  let refreshed = false;
  for (const timer of due) {
    if (refreshed) await sleep(GAP_MS);
    refreshed = await handle(timer);
  }
}

/** Returns whether the tab was refreshed. */
async function handle(timer: Timer): Promise<boolean> {
  const settings = await readSettings();
  const tab = toTabInfo(await chrome.tabs.get(timer.tabId).catch(() => ({}) as chrome.tabs.Tab));
  if (!tab) {
    await change(timer, () => null);
    return false;
  }
  const [window, popups, idle, lastAudibleAt] = await Promise.all([
    chrome.windows.get(tab.windowId).catch(() => null),
    // Our own popup can take the focus from the window. The user has not left the tab.
    chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.POPUP] }).catch(() => []),
    chrome.idle.queryState(60),
    readTabFact('audible', tab.id),
  ]);
  const now = Date.now();
  let reason = holdReason(
    timer,
    {
      tab,
      online: navigator.onLine,
      locked: idle === 'locked',
      windowFocused: (window?.focused ?? false) || popups.some((p) => p.windowId === tab.windowId),
      lastAudibleAt: typeof lastAudibleAt === 'number' ? lastAudibleAt : null,
      now,
    },
    settings,
  );
  if (!reason && settings.guards.typing && (await hasUnsavedText(tab.id))) reason = 'typing';

  if (reason) {
    const unchanged = timer.hold?.reason === reason && timer.hold.recheckAt > now;
    if (!unchanged && (await change(timer, (t) => putOnHold(t, reason, now)))) await paintBadges(tab.id);
    return false;
  }
  if (timer.hold && STARTS_OVER.includes(timer.hold.reason)) {
    await change(timer, (t) => ({ ...t, hold: null, dueAt: now + t.intervalSec * 1000 }));
    return false;
  }
  // Record first: if the browser stops us in between, one refresh is late, not doubled.
  if (!(await change(timer, (t) => afterRefresh(t, now)))) return false;
  await chrome.tabs.reload(tab.id, { bypassCache: settings.refresh.bypassCache }).catch(() => undefined);
  return true;
}

/** Applies a change unless the user touched this timer in the meantime. */
async function change(seen: Timer, next: (timer: Timer) => Timer | null): Promise<boolean> {
  let applied = false;
  await updateState((state) => {
    const i = state.pausedAt === null ? state.timers.findIndex((t) => t.tabId === seen.tabId) : -1;
    const current = state.timers[i];
    if (!current || current.stopped || current.dueAt !== seen.dueAt) return state;
    applied = true;
    const updated = next(current);
    return { ...state, timers: state.timers.toSpliced(i, 1, ...(updated ? [updated] : [])) };
  });
  return applied;
}
