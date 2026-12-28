import { expect, it } from 'vitest';
import { LoopGuard, loopingSite, loops, startedBy, type StartedBy } from '../../src/core/loop-guard.ts';

const header = (name: string, value: string) => ({ name, value });
const PAGE = [header('Sec-Fetch-Mode', 'navigate')];

it('tells who opened a page', () => {
  const initiator = 'https://a.com';
  expect(startedBy({ requestHeaders: PAGE })).toBe('person');
  expect(startedBy({ initiator, requestHeaders: [...PAGE, header('Sec-Fetch-User', '?1')] })).toBe('person');
  expect(startedBy({ initiator, requestHeaders: PAGE })).toBe('page');
  expect(startedBy({ originUrl: 'https://a.com/x', requestHeaders: PAGE })).toBe('page');
  expect(startedBy({ initiator, requestHeaders: [header('Accept', '*/*')] })).toBe('unknown');
  expect(startedBy({ initiator })).toBe('unknown');
});

/** Opens and cleans one page each `everyMs`, and says at which one the guard steps in. */
function stopsAt(
  by: StartedBy[],
  everyMs: number,
  host: (i: number) => string = () => 'a.com',
): number | null {
  const guard = new LoopGuard();
  for (const [i, who] of by.entries()) {
    const run = guard.opened(1, who, i * everyMs);
    if (who !== 'person' && loops(run, host(i), i * everyMs)) return i + 1;
  }
  return null;
}
const times = (n: number, by: StartedBy): StartedBy[] => Array<StartedBy>(n).fill(by);

it('stops at the third time, also for slow pages', () => {
  expect(stopsAt(times(9, 'page'), 10)).toBe(3);
  expect(stopsAt(times(9, 'page'), 8000)).toBe(3);
  expect(stopsAt(times(9, 'page'), 20_000)).toBeNull();
});

it('stops two sites that send the tab back and forth', () => {
  expect(stopsAt(times(9, 'page'), 100, (i) => (i % 2 ? 'a.com' : 'b.com'))).toBe(5);
});

it('starts over when a person opens something', () => {
  expect(stopsAt(['page', 'page', 'person', 'page', 'page', 'person', 'page'], 10)).toBeNull();
});

it('waits for more than anybody clicks where the browser does not say', () => {
  expect(stopsAt(times(20, 'unknown'), 100)).toBe(6);
  expect(stopsAt(times(20, 'unknown'), 2500)).toBeNull();
});

it('counts redirects within one request, and each tab for itself', () => {
  const guard = new LoopGuard();
  const run = guard.opened(1, 'person', 0);
  expect([1, 2, 3].map((t) => loops(run, 'a.com', t))).toEqual([false, false, true]);
  expect([2, 3, 4, 5].map((tab) => loops(guard.opened(tab, 'page', 5), 'a.com', 5))).not.toContain(true);
});

it('finds the site an address belongs to', () => {
  expect(loopingSite(['b.com', 'a.com'], 'https://www.a.com/x')).toBe('a.com');
  expect(loopingSite(['a.com'], 'https://nota.com/')).toBeUndefined();
  expect(loopingSite(['a.com'], '')).toBeUndefined();
});
