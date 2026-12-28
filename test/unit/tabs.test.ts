import { describe, expect, it } from 'vitest';
import { findDuplicates } from '../../src/core/duplicates.ts';
import { formatLinks } from '../../src/core/links.ts';
import { folderName, planSave } from '../../src/core/save-plan.ts';
import {
  DEFAULT_SETTINGS,
  exportSettings,
  importSettings,
  normalizeSettings,
} from '../../src/core/settings.ts';
import type { TabInfo } from '../../src/core/types.ts';

const { cleaning } = DEFAULT_SETTINGS;
let nextId = 1;
const tab = (url: string, over: Partial<TabInfo> = {}): TabInfo => ({
  id: nextId++,
  windowId: 1,
  index: 0,
  url,
  title: url,
  pinned: false,
  active: false,
  audible: false,
  discarded: false,
  lastAccessed: 0,
  ...over,
});

describe('planSave', () => {
  const options = { skipPinned: true, cleanLinks: true };

  it('cleans, skips and explains', () => {
    const tabs = [
      tab('https://a.com/?utm_source=x'),
      tab('https://a.com/'),
      tab('https://b.com/', { pinned: true }),
      tab('chrome://newtab/'),
      tab('https://c.com/'),
      tab('https://d.com/?gclid=1'),
    ];
    const plan = planSave(
      tabs,
      { ...options, unticked: [tabs[4]!.id], existing: ['https://d.com/'] },
      cleaning,
    );
    expect(plan.entries.map((e) => e.url)).toEqual(['https://a.com/']);
    expect(plan.skipped.map((s) => s.reason)).toEqual([
      'duplicate',
      'pinned',
      'internal',
      'unticked',
      'duplicate',
    ]);
  });

  it('keeps the original address when cleaning is off', () => {
    const plan = planSave([tab('https://a.com/?utm_source=x')], { ...options, cleanLinks: false }, cleaning);
    expect(plan.entries[0]!.url).toBe('https://a.com/?utm_source=x');
  });

  it('does not let an unticked tab hide its twin', () => {
    const [a, b] = [tab('https://a.com/'), tab('https://a.com/')];
    expect(planSave([a, b], { ...options, unticked: [a.id] }, cleaning).entries).toMatchObject([
      { tabId: b.id },
    ]);
  });
});

it('names folders so they sort by date', () => {
  expect(folderName(new Date(2026, 0, 5, 9, 7))).toBe('2026-01-05 09:07');
});

describe('findDuplicates', () => {
  it('keeps the tab in use and closes only idle copies', () => {
    const old = tab('https://a.com/', { lastAccessed: 9 });
    const active = tab('https://a.com/?fbclid=1', { active: true });
    const pinned = tab('https://a.com/', { pinned: true });
    const [group] = findDuplicates([old, active, pinned, tab('https://b.com/')], cleaning);
    expect(group!.keep.id).toBe(active.id);
    expect(group!.close.map((t) => t.id)).toEqual([old.id]);
  });
  it('keeps the most recently used when all are equal', () => {
    const [a, b] = [tab('https://a.com/', { lastAccessed: 1 }), tab('https://a.com/', { lastAccessed: 2 })];
    expect(findDuplicates([a, b], cleaning)[0]!.keep.id).toBe(b.id);
  });
  it('says nothing when every copy is protected', () => {
    expect(
      findDuplicates(
        [tab('https://a.com/', { pinned: true }), tab('https://a.com/', { active: true })],
        cleaning,
      ),
    ).toEqual([]);
  });
  it('does not close the copy that has a timer', () => {
    const [idle, timed] = [tab('https://a.com/', { lastAccessed: 9 }), tab('https://a.com/')];
    const active = tab('https://a.com/', { active: true });
    const ids = (tabs: TabInfo[], ...t: TabInfo[]): number[] =>
      findDuplicates(tabs, cleaning, new Set(t.map((x) => x.id))).flatMap((g) => g.close.map((x) => x.id));
    expect(ids([idle, timed], timed)).toEqual([idle.id]);
    expect(ids([active, idle, timed], timed)).toEqual([idle.id]);
    expect(ids([active, idle, timed], timed, active)).toEqual([timed.id, idle.id]);
  });
  it('ignores empty tabs', () => {
    expect(findDuplicates([tab('chrome://newtab/'), tab('chrome://newtab/')], cleaning)).toEqual([]);
  });
});

it('writes Markdown that survives awkward titles and addresses', () => {
  expect(formatLinks([{ title: 'a [b]\n*c*', url: 'https://e.com/x_(y)' }], 'markdown')).toBe(
    '[a \\[b\\] \\*c\\*](https://e.com/x_%28y%29)',
  );
  expect(
    formatLinks(
      [
        { title: 'A', url: 'u' },
        { title: '', url: 'v' },
      ],
      'markdown',
    ),
  ).toBe('- [A](u)\n- [v](v)');
  expect(
    formatLinks(
      [
        { title: 'A', url: 'u' },
        { title: 'B', url: 'v' },
      ],
      'text',
    ),
  ).toBe('u\nv');
});

describe('settings', () => {
  it.each([undefined, null, 5, 'x', [], {}, { refresh: 'no', rules: {}, guards: [] }])(
    'turns %j into the defaults',
    (input) => expect(normalizeSettings(input)).toEqual(DEFAULT_SETTINGS),
  );
  it('drops what is not valid and keeps the rest', () => {
    const s = normalizeSettings({
      refresh: { presetsSec: [600, 5, 'x', 60, 600, Infinity] },
      rules: [
        { pattern: 'a.com', action: 'refresh', intervalSec: 60 },
        { pattern: 'b.com', action: 'refresh', intervalSec: 1 },
        { pattern: 'c.com', action: 'never' },
        { pattern: 'not valid', action: 'never' },
        null,
      ],
      cleaning: { extraParams: ['ref', '*', 'a=b', 7, ' ref '], leaveAlone: ['ok.com', 'not ok'] },
    });
    expect(s.refresh.presetsSec).toEqual([60, 600]);
    expect(s.rules.map((r) => r.pattern)).toEqual(['a.com', 'c.com']);
    expect(s.cleaning).toMatchObject({ extraParams: ['ref'], leaveAlone: ['ok.com'] });
  });
  it('is stable', () => {
    const once = normalizeSettings({ rules: [{ pattern: 'a.com', action: 'never' }] });
    expect(normalizeSettings(once)).toEqual(once);
  });
  it('exports and imports, leaving out what belongs to one browser', () => {
    const mine = normalizeSettings({
      guards: { typing: true, audio: false },
      save: { parentFolderId: '42' },
      rules: [{ id: 'r', pattern: 'a.com', action: 'never' }],
    });
    const text = exportSettings(mine);
    expect(text).not.toContain('42');
    const there = importSettings(text, normalizeSettings({ save: { parentFolderId: '7' } }))!;
    expect(there.rules).toEqual(mine.rules);
    expect(there.guards).toMatchObject({ audio: false, typing: false });
    expect(there.save.parentFolderId).toBe('7');
  });
  it.each(['', '{}', '[]', '{"kind":"other"}', 'null'])('refuses %j', (text) =>
    expect(importSettings(text, DEFAULT_SETTINGS)).toBeNull(),
  );
});
