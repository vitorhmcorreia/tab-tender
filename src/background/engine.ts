import {
  afterRefresh,
  dropOldOrphans,
  holdReason,
  IDLE_AFTER_SEC,
  isDue,
  nextWake,
  putOnHold,
  VIEWING_GRACE_MS,
} from '../core/schedule.ts';
import type { HoldReason, Settings, TabInfo, Timer } from '../core/types.ts';
import { readSettings, readState, toTabInfo } from '../shared/storage.ts';
import { lastLeftAt, noteAttention, viewedTab } from './attention.ts';
import { paintBadges } from './badge.ts';
import { readTabFact, updateState } from './store.ts';
import { askPage } from './typing.ts';

/**
 * One alarm drives every timer: it is always set for whichever is due next. See
 * ARCHITECTURE.md, "The refresh engine".
 */
export const ALARM = 'tick';

/** Pause between two refreshes, so fifty tabs do not hit the network at once. */
const GAP_MS = 500;
/** Chrome postpones alarms closer than this; a plain timeout covers the gap. */
const ALARM_FLOOR_MS = 30_000;
/** If a timer is still overdue right after a pass, something went wrong. Never spin on it. */
const RETRY_MS = 1000;
const RETRY_AFTER_ERROR_MS = 30_000;
/** The page was loaded some other way since, so refreshing right now would be a waste. */
const STARTS_OVER: readonly HoldReason[] = ['unloaded', 'internal', 'excluded'];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** Call between two refreshes in a row. */
export const gap = (): Promise<void> => sleep(GAP_MS);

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
    let retry = RETRY_AFTER_ERROR_MS;
    try {
      do {
        again = false;
        await pass();
      } while (again);
      retry = RETRY_MS;
    } finally {
      running = null;
      await arm(retry);
    }
  })();
  return running;
}

/** Sets the alarm for the next timer. Call after any change to the timers. */
export async function arm(notBefore = 0): Promise<void> {
  clearTimeout(timeout);
  const at = nextWake(await readState());
  if (at === null) {
    await chrome.alarms.clear(ALARM);
    return;
  }
  const wait = Math.max(at - Date.now(), notBefore);
  if (wait < ALARM_FLOOR_MS) timeout = setTimeout(() => void tick(), wait);
  await chrome.alarms.create(ALARM, { when: Date.now() + Math.max(wait, 1000) });
}

async function pass(): Promise<void> {
  const state = await updateState((s) => dropOldOrphans(s, Date.now()));
  if (state.pausedAt !== null) return;
  const due = state.timers.filter((t) => isDue(t, Date.now())).sort((a, b) => a.dueAt - b.dueAt);
  if (!due.length) return;
  await noteAttention();

  let refreshed = false;
  for (const timer of due) {
    if (refreshed) await gap();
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
  const [viewed, leftAt, idle, lastAudibleAt] = await Promise.all([
    viewedTab(),
    lastLeftAt(tab.id),
    chrome.idle.queryState(IDLE_AFTER_SEC),
    readTabFact('audible', tab.id),
  ]);
  const now = Date.now();
  const viewing = viewed === tab.id;
  let reason = holdReason(
    timer,
    {
      tab,
      online: navigator.onLine,
      locked: idle === 'locked',
      idle: idle !== 'active',
      viewing,
      leftAt,
      lastAudibleAt: typeof lastAudibleAt === 'number' ? lastAudibleAt : null,
      now,
    },
    settings,
  );
  if (!reason) {
    // Most tabs with a timer were watched all along, and would have reported any text. Waiting
    // for an answer could mean never refreshing a tab the browser has put to sleep.
    const answer = await pageReason(tab, settings);
    if (answer !== 'silent') reason = answer;
  }

  if (reason) {
    // Once the user has left the tab, the end of the wait is known.
    const until = reason === 'viewing' && !viewing && leftAt !== null ? leftAt + VIEWING_GRACE_MS : undefined;
    const { hold } = timer;
    const unchanged =
      hold?.reason === reason && hold.recheckAt > now && (until ?? hold.recheckAt) === hold.recheckAt;
    if (!unchanged && (await change(timer, (t) => putOnHold(t, reason, now, until)))) {
      await paintBadges(tab.id);
    }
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

/** What only the page itself knows. Slow, so ask it last. */
async function pageReason(tab: TabInfo, settings: Settings): Promise<HoldReason | 'silent' | null> {
  if (!settings.guards.typing || tab.discarded) return null;
  const page = await askPage(tab.id);
  if (page.typing) return 'typing';
  if (page.video && settings.guards.audio) return 'audio';
  return page.silent ? 'silent' : null;
}

/**
 * Why "Refresh all open tabs now" should leave this tab out, with or without a timer.
 * Whoever presses a button is at the computer and knows which tab they are looking at, so
 * neither counts. Most of these tabs were never watched for typing, so one that doesn't
 * answer (`silent`) may hold text nobody knows about.
 */
export async function reasonToSkip(tab: TabInfo, settings: Settings): Promise<HoldReason | 'silent' | null> {
  const lastAudibleAt = await readTabFact('audible', tab.id);
  const reason = holdReason(
    { origin: 'all', evenWhenViewing: true },
    {
      tab,
      online: navigator.onLine,
      locked: false,
      idle: false,
      viewing: false,
      leftAt: null,
      lastAudibleAt: typeof lastAudibleAt === 'number' ? lastAudibleAt : null,
      now: Date.now(),
    },
    settings,
  );
  return reason ?? (await pageReason(tab, settings));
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
