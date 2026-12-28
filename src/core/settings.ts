import { MAX_INTERVAL_SEC, MIN_INTERVAL_SEC } from './interval.ts';
import type { Rule, Settings } from './types.ts';
import { parsePattern } from './url-match.ts';

export const MAX_PRESETS = 6;
export const MAX_RULES = 200;

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  refresh: { presetsSec: [300, 600, 900, 1800], skipPinned: true, bypassCache: false },
  // `typing` needs access to web pages, so it starts off until the user grants it.
  // `idle` would stop a dashboard on the wall, so it is a choice.
  guards: { typing: false, audio: true, viewing: true, locked: true, idle: false, offline: true },
  rules: [],
  save: { parentFolderId: null, skipPinned: true, cleanLinks: true, closeAfter: false },
  // `auto` needs access to web pages, and `history` writes down addresses.
  cleaning: { auto: false, history: false, extraParams: [], leaveAlone: [] },
};

type Loose = Record<string, unknown>;
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const interval = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= MIN_INTERVAL_SEC && v <= MAX_INTERVAL_SEC
    ? Math.round(v)
    : null;

/**
 * Turns anything (stored data, an older version, an imported file) into valid settings.
 * Every read goes through here, so the rest of the code never meets a missing field.
 */
export function normalizeSettings(input: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  const src = obj(input);
  const refresh = obj(src['refresh']);
  const guards = obj(src['guards']);
  const save = obj(src['save']);
  const cleaning = obj(src['cleaning']);

  const presets = [
    ...new Set(
      list(refresh['presetsSec'])
        .map(interval)
        .filter((n) => n !== null),
    ),
  ]
    .sort((a, b) => a - b)
    .slice(0, MAX_PRESETS);
  const parent = save['parentFolderId'];

  return {
    version: 1,
    refresh: {
      presetsSec: presets.length ? presets : [...d.refresh.presetsSec],
      skipPinned: bool(refresh['skipPinned'], d.refresh.skipPinned),
      bypassCache: bool(refresh['bypassCache'], d.refresh.bypassCache),
    },
    guards: {
      typing: bool(guards['typing'], d.guards.typing),
      audio: bool(guards['audio'], d.guards.audio),
      viewing: bool(guards['viewing'], d.guards.viewing),
      locked: bool(guards['locked'], d.guards.locked),
      idle: bool(guards['idle'], d.guards.idle),
      offline: bool(guards['offline'], d.guards.offline),
    },
    rules: normalizeRules(src['rules']),
    save: {
      parentFolderId: typeof parent === 'string' && parent ? parent : null,
      skipPinned: bool(save['skipPinned'], d.save.skipPinned),
      cleanLinks: bool(save['cleanLinks'], d.save.cleanLinks),
      closeAfter: bool(save['closeAfter'], d.save.closeAfter),
    },
    cleaning: {
      auto: bool(cleaning['auto'], d.cleaning.auto),
      history: bool(cleaning['history'], d.cleaning.history),
      extraParams: strings(cleaning['extraParams']).filter((p) => !/[\s&=#?]/.test(p) && p !== '*'),
      leaveAlone: strings(cleaning['leaveAlone']).filter((p) => parsePattern(p) !== null),
    },
  };
}

function normalizeRules(input: unknown): Rule[] {
  const rules: Rule[] = [];
  const ids = new Set<string>();
  for (const item of list(input).slice(0, MAX_RULES)) {
    const r = obj(item);
    const pattern = typeof r['pattern'] === 'string' ? r['pattern'].trim() : '';
    if (parsePattern(pattern) === null) continue;
    const action = r['action'] === 'never' ? 'never' : 'refresh';
    const intervalSec = interval(r['intervalSec']);
    if (action === 'refresh' && intervalSec === null) continue;
    let id = typeof r['id'] === 'string' && r['id'] ? r['id'] : crypto.randomUUID();
    if (ids.has(id)) id = crypto.randomUUID();
    ids.add(id);
    rules.push({
      id,
      pattern,
      action,
      intervalSec: intervalSec ?? DEFAULT_SETTINGS.refresh.presetsSec[0]!,
      enabled: bool(r['enabled'], true),
    });
  }
  return rules;
}

function strings(input: unknown): string[] {
  const out = new Set<string>();
  for (const v of list(input)) if (typeof v === 'string' && v.trim()) out.add(v.trim());
  return [...out].slice(0, 500);
}

/** Whether anything that is switched on needs access to web pages. */
export const needsPageAccess = (s: Settings): boolean => s.guards.typing || s.cleaning.auto;

const EXPORT_KIND = 'tab-tender-settings';

export function exportSettings(settings: Settings): string {
  // A bookmark folder id means nothing in another browser profile.
  const portable = { ...settings, save: { ...settings.save, parentFolderId: null } };
  return JSON.stringify({ kind: EXPORT_KIND, settings: portable }, null, 2);
}

/** Returns `null` when the text is not one of our export files. */
export function importSettings(text: string, current: Settings): Settings | null {
  try {
    const data = obj(JSON.parse(text));
    if (data['kind'] !== EXPORT_KIND) return null;
    const next = normalizeSettings(data['settings']);
    next.save.parentFolderId = current.save.parentFolderId;
    // Page access is granted per browser, so it cannot be switched on by a file.
    next.guards.typing = next.guards.typing && current.guards.typing;
    next.cleaning.auto = next.cleaning.auto && current.cleaning.auto;
    return next;
  } catch {
    return null;
  }
}
