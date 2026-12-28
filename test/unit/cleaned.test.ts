import { describe, expect, it } from 'vitest';
import { addCleaned, cleanedBetween, MAX_HISTORY, NOTHING_CLEANED } from '../../src/core/cleaned.ts';
import { findLinks } from '../../src/core/links.ts';
import {
  DEFAULT_SETTINGS,
  importSettings,
  exportSettings,
  normalizeSettings,
} from '../../src/core/settings.ts';

const link = (removed: string[]) => ({ at: 1, from: 'https://e.com/?a', to: 'https://e.com/', removed });

describe('totals and history', () => {
  it('counts, and keeps links only when asked', () => {
    const counted = addCleaned(NOTHING_CLEANED, [link(['a', 'b']), link([])], false);
    expect(counted).toEqual({ links: 1, trackers: 2, history: [] });
    expect(addCleaned(counted, [link(['c'])], true)).toMatchObject({ links: 2, trackers: 3, history: [{}] });
  });
  it('writes nothing when nothing was removed', () => {
    expect(addCleaned(NOTHING_CLEANED, [link([])], true)).toBe(NOTHING_CLEANED);
  });
  it('has the newest first and a limit', () => {
    const many = Array.from({ length: MAX_HISTORY + 5 }, (_, i) => link([String(i)]));
    const { history } = addCleaned(NOTHING_CLEANED, many, true);
    expect(history).toHaveLength(MAX_HISTORY);
    expect(history[0]!.removed).toEqual([String(MAX_HISTORY + 4)]);
  });
});

it.each([
  ['https://e.com/?utm_source=1&x=1&fbclid=2', 'https://e.com/?x=1&fbclid=2', ['utm_source']],
  ['https://e.com/?utm_source=1&x=1', 'https://e.com/?x=1', ['utm_source']],
  ['https://e.com/?utm_source=1&x=1', 'https://e.com/login', null],
  ['https://e.com/', 'https://e.com/?utm_source=1', null],
  ['http://e.com/?utm_source=1', 'https://e.com/', ['utm_source']],
])('tells our own cleaning from a redirect to elsewhere: %s to %s', (from, to, removed) =>
  expect(cleanedBetween(from, to, {})).toEqual(removed),
);

it.each([
  ['https://e.com/a?x=1', ['https://e.com/a?x=1']],
  ['see (https://e.com/a), or https://e.com/b.', ['https://e.com/a', 'https://e.com/b']],
  ['https://en.wikipedia.org/wiki/A_(b)', ['https://en.wikipedia.org/wiki/A_(b)']],
  ['example.com/a?b=1\nlocal file.txt\n\nwww.e.com', ['https://example.com/a?b=1', 'https://www.e.com']],
  ['[title](https://e.com/a)', ['https://e.com/a']],
  ['[https://e.com/a](https://e.com/b?c=1)', ['https://e.com/a', 'https://e.com/b?c=1']],
  ['https://a.com/x,https://b.com/y', ['https://a.com/x', 'https://b.com/y']],
  ['https://a.com/?next=https://b.com/y', ['https://a.com/?next=https://b.com/y']],
  ['notes.txt\n3.14\n3.14/2\nexample.com', []],
  ['just words', []],
  ['https://', []],
])('finds the links in %j', (text, links) => expect(findLinks(text)).toEqual(links));

it('cleaning while browsing is off at first, survives, and can’t be switched on by a file', () => {
  expect(normalizeSettings({}).cleaning).toMatchObject({ auto: false, history: false });
  const on = normalizeSettings({ cleaning: { auto: true, history: true } });
  expect(on.cleaning).toMatchObject({ auto: true, history: true });
  expect(importSettings(exportSettings(on), DEFAULT_SETTINGS)!.cleaning.auto).toBe(false);
  expect(importSettings(exportSettings(on), on)!.cleaning.auto).toBe(true);
});
