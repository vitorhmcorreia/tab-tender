import { describe, expect, it } from 'vitest';
import {
  afterRefresh,
  AUDIO_QUIET_MS,
  claimOrphan,
  eligibility,
  EMPTY_STATE,
  holdReason,
  isDue,
  newTimer,
  nextWake,
  putOnHold,
  reconcile,
  resolveTimer,
  resume,
  type HoldFacts,
} from '../../src/core/schedule.ts';
import { DEFAULT_SETTINGS, normalizeSettings } from '../../src/core/settings.ts';
import type { Rule, Settings, TabInfo, TimerState } from '../../src/core/types.ts';

const NOW = 1_000_000_000;
const tab = (over: Partial<TabInfo> = {}): TabInfo => ({
  id: 1,
  windowId: 1,
  index: 0,
  url: 'https://a.com/',
  title: 'A',
  pinned: false,
  active: false,
  audible: false,
  discarded: false,
  lastAccessed: 0,
  ...over,
});
const rule = (pattern: string, action: Rule['action'], intervalSec = 60): Rule => ({
  id: `${action}:${pattern}`,
  pattern,
  action,
  intervalSec,
  enabled: true,
});
const withRules = (...rules: Rule[]): Settings => ({ ...DEFAULT_SETTINGS, rules });
const state = (over: Partial<TimerState>): TimerState => ({ ...EMPTY_STATE, ...over });

describe('which timer a tab gets', () => {
  it('starts one from the first matching rule', () => {
    const t = resolveTimer(
      tab(),
      undefined,
      withRules(rule('b.com', 'refresh'), rule('a.com', 'refresh', 90), rule('*', 'refresh')),
      NOW,
    );
    expect(t).toMatchObject({ origin: 'rule', intervalSec: 90, dueAt: NOW + 90_000 });
  });

  it('lets "never" win, wherever it is in the list', () => {
    const s = withRules(rule('a.com', 'refresh'), rule('a.com', 'never'));
    expect(resolveTimer(tab(), undefined, s, NOW)).toBeUndefined();
  });

  it('skips pinned tabs for rules and "all tabs", but not for a timer set on that tab', () => {
    const pinned = tab({ pinned: true });
    expect(resolveTimer(pinned, undefined, withRules(rule('*', 'refresh')), NOW)).toBeUndefined();
    expect(resolveTimer(pinned, newTimer(pinned, 'all', 60, NOW), DEFAULT_SETTINGS, NOW)).toBeUndefined();
    expect(resolveTimer(pinned, newTimer(pinned, 'tab', 60, NOW), DEFAULT_SETTINGS, NOW)).toBeDefined();
  });

  it('drops a rule timer when the tab leaves the site, and keeps a manual one', () => {
    const s = withRules(rule('a.com', 'refresh'));
    const away = tab({ url: 'https://b.com/' });
    expect(resolveTimer(away, resolveTimer(tab(), undefined, s, NOW), s, NOW)).toBeUndefined();
    expect(resolveTimer(away, newTimer(tab(), 'tab', 60, NOW), s, NOW)).toMatchObject({
      url: 'https://b.com/',
    });
  });

  it('does not restart the clock when nothing relevant changed', () => {
    const s = withRules(rule('a.com', 'refresh'));
    const first = resolveTimer(tab(), undefined, s, NOW);
    expect(resolveTimer(tab(), first, s, NOW + 30_000)).toEqual(first);
  });

  it('remembers that the user stopped a rule on this tab', () => {
    const s = withRules(rule('a.com', 'refresh'));
    const stopped = { ...resolveTimer(tab(), undefined, s, NOW)!, stopped: true };
    expect(resolveTimer(tab(), stopped, s, NOW)?.stopped).toBe(true);
    expect(isDue(stopped, NOW + 1e9)).toBe(false);
  });

  it('explains why "all tabs" leaves a tab out', () => {
    const s = withRules(rule('b.com', 'never'));
    expect(eligibility(tab(), s)).toBe('ok');
    expect(eligibility(tab({ pinned: true }), s)).toBe('pinned');
    expect(eligibility(tab({ url: 'https://b.com/' }), s)).toBe('excluded');
    expect(eligibility(tab({ url: 'chrome://newtab/' }), s)).toBe('internal');
  });
});

describe('holding a refresh back', () => {
  const facts = (over: Partial<HoldFacts> = {}): HoldFacts => ({
    tab: tab(),
    online: true,
    locked: false,
    windowFocused: true,
    lastAudibleAt: null,
    now: NOW,
    ...over,
  });
  const why = (
    over: Partial<HoldFacts>,
    origin: 'tab' | 'all' = 'tab',
    s = DEFAULT_SETTINGS,
  ): string | null => holdReason(newTimer(tab(), origin, 60, NOW), facts(over), s);

  it('lets an ordinary background tab through', () => expect(why({})).toBeNull());
  it.each([
    ['offline', { online: false }],
    ['locked', { locked: true }],
    ['viewing', { tab: tab({ active: true }) }],
    ['audio', { tab: tab({ audible: true }) }],
    ['audio', { lastAudibleAt: NOW - AUDIO_QUIET_MS + 1 }],
    ['internal', { tab: tab({ url: 'about:blank' }) }],
  ] as const)('%s', (reason, over) => expect(why(over)).toBe(reason));

  it('refreshes the front tab of a window that is not in use', () => {
    expect(why({ tab: tab({ active: true }), windowFocused: false })).toBeNull();
  });
  it('refreshes again once the sound has been off for a while', () => {
    expect(why({ lastAudibleAt: NOW - AUDIO_QUIET_MS })).toBeNull();
  });
  it('does not wake unloaded tabs in bulk, but does for a tab the user picked', () => {
    expect(why({ tab: tab({ discarded: true }) }, 'all')).toBe('unloaded');
    expect(why({ tab: tab({ discarded: true }) }, 'tab')).toBeNull();
  });
  it('never refreshes an excluded page, even with a manual timer', () => {
    expect(why({}, 'tab', withRules(rule('a.com', 'never')))).toBe('excluded');
  });
  it('obeys the switches', () => {
    const off = normalizeSettings({
      guards: { viewing: false, audio: false, locked: false, offline: false },
    });
    expect(
      why({ tab: tab({ active: true, audible: true }), online: false, locked: true }, 'tab', off),
    ).toBeNull();
  });
  it('respects "also refresh while I\'m viewing it"', () => {
    const t = newTimer(tab(), 'tab', 60, NOW, { evenWhenViewing: true });
    expect(holdReason(t, facts({ tab: tab({ active: true }) }), DEFAULT_SETTINGS)).toBeNull();
  });
  it('keeps the start of a hold while the reason stays the same', () => {
    const first = putOnHold(newTimer(tab(), 'tab', 60, NOW), 'viewing', NOW);
    expect(putOnHold(first, 'viewing', NOW + 5000).hold?.since).toBe(NOW);
    expect(putOnHold(first, 'audio', NOW + 5000).hold?.since).toBe(NOW + 5000);
  });
});

describe('timekeeping', () => {
  it('wakes for the earliest timer, ignoring stopped ones', () => {
    const a = newTimer(tab(), 'tab', 300, NOW);
    const b = newTimer(tab({ id: 2 }), 'tab', 60, NOW);
    expect(nextWake(state({ timers: [a, b] }))).toBe(b.dueAt);
    expect(nextWake(state({ timers: [a, { ...b, stopped: true }] }))).toBe(a.dueAt);
    expect(nextWake(state({ timers: [a], pausedAt: NOW }))).toBeNull();
    expect(nextWake(EMPTY_STATE)).toBeNull();
  });

  it('counts from the refresh that happened, so a late one does not cause two', () => {
    const late = NOW + 500_000;
    expect(afterRefresh(newTimer(tab(), 'tab', 60, NOW), late).dueAt).toBe(late + 60_000);
  });

  it('continues where it was after a pause', () => {
    const s = resume(
      state({ timers: [newTimer(tab(), 'tab', 60, NOW)], pausedAt: NOW + 20_000 }),
      NOW + 500_000,
    );
    expect(s.pausedAt).toBeNull();
    expect(s.timers[0]!.dueAt).toBe(NOW + 500_000 + 40_000);
  });
});

describe('after a browser restart', () => {
  const later = NOW + 50_000;

  it('finds the tab by address when its id changed', () => {
    const s = reconcile(state({ timers: [newTimer(tab(), 'tab', 60, NOW)] }), [tab({ id: 77 })], later);
    expect(s.timers).toMatchObject([{ tabId: 77, dueAt: later + 60_000 }]);
    expect(s.orphans).toEqual([]);
  });

  it('is not fooled by an old id that now belongs to another page', () => {
    const tabs = [tab({ id: 1, url: 'https://other.com/' }), tab({ id: 9 })];
    expect(reconcile(state({ timers: [newTimer(tab(), 'tab', 60, NOW)] }), tabs, later).timers).toMatchObject(
      [{ tabId: 9 }],
    );
  });

  it('gives two timers on the same page to two tabs, never both to one', () => {
    const timers = [newTimer(tab({ id: 1 }), 'tab', 60, NOW), newTimer(tab({ id: 2 }), 'tab', 90, NOW)];
    const s = reconcile(state({ timers }), [tab({ id: 5 }), tab({ id: 6 })], later);
    expect(new Set(s.timers.map((t) => t.tabId))).toEqual(new Set([5, 6]));
    expect(reconcile(state({ timers }), [tab({ id: 5 })], later)).toMatchObject({
      timers: [{ tabId: 5 }],
      orphans: [{}],
    });
  });

  it('leaves timers alone when only the extension restarted', () => {
    const t = newTimer(tab(), 'tab', 60, NOW);
    expect(reconcile(state({ timers: [t] }), [tab()], later).timers).toEqual([t]);
  });

  it('waits for tabs the browser restores late, without forgetting how long', () => {
    const s = reconcile(state({ timers: [newTimer(tab(), 'tab', 60, NOW)] }), [], later);
    expect(s).toMatchObject({ timers: [], orphans: [{ since: later }] });
    expect(reconcile(s, [], later + 99).orphans[0]!.since).toBe(later);
    const claim = claimOrphan(s.orphans, tab({ id: 8 }), later + 5);
    expect(claim).toMatchObject({ timer: { tabId: 8 }, rest: [] });
    expect(claimOrphan(s.orphans, tab({ url: 'https://b.com/' }), later)).toBeNull();
  });
});
