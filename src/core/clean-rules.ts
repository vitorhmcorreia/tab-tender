import { GLOBAL_PARAMS, SITE_MARKERS, SITE_TRACKERS } from './trackers.ts';
import type { CleanOptions } from './url-clean.ts';
import { parsePattern } from './url-match.ts';

/**
 * The tracker list as rules for the browser's own request engine (`declarativeNetRequest`),
 * which cleans an address before anything is sent.
 *
 * Two things shape these rules. A rule may only match when it changes something, because
 * Firefox stops at the first match. And a regular expression may be only about ten names
 * long in Chromium, so plain names use text filters and only `utm_*` and the like use one.
 */
export interface CleanRule {
  priority: number;
  action:
    | { type: 'allow' }
    | {
        type: 'redirect';
        redirect:
          { regexSubstitution: string } | { transform: { queryTransform: { removeParams: string[] } } };
      };
  condition: {
    urlFilter?: string;
    regexFilter?: string;
    isUrlFilterCaseSensitive: boolean;
  };
  /** Used instead when the browser finds `regexFilter` too long. */
  fallback?: string;
}

const PRIORITY = { global: 1, site: 2, flags: 3, family: 4, leaveAlone: 5 };
const NAMES_PER_REGEX = 6;
const PORT = '(?::[0-9]+)?';

export const escapeRegex = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

/** `keepsFlags`: this browser leaves `?a` alone, where Chromium would rewrite it to `?a=`. */
export function cleanRules(options: CleanOptions, keepsFlags: boolean): CleanRule[] {
  const extra = split(options.extraParams ?? []);
  const global = split(GLOBAL_PARAMS);
  const everywhere = [...new Set([...global.names, ...extra.names])];

  const rules: CleanRule[] = [];
  for (const name of everywhere) {
    for (const before of ['?', '&']) {
      rules.push(remove(PRIORITY.global, everywhere, { urlFilter: `${before}${name}=` }));
    }
  }
  rules.push(...families('https?://[^?#]*', global.families));
  // One rule each, so a long list can't make them all too long.
  for (const family of extra.families) rules.push(...families('https?://[^?#]*', [family]));

  for (const site of SITE_TRACKERS) {
    const origin = `https?://${site.host}${PORT}`;
    const page = origin + (site.path ?? '/[^?#]*');
    const own = split(site.params);
    for (let i = 0; i < own.names.length; i += NAMES_PER_REGEX) {
      const names = own.names.slice(i, i + NAMES_PER_REGEX).map(escapeRegex);
      rules.push(
        remove(PRIORITY.site, [...own.names, ...everywhere], {
          regexFilter: `^${page}\\?(?:[^#]*&)?(?:${names.join('|')})=`,
        }),
      );
    }
    rules.push(...families(page, own.families));
    if (site.lastPart) {
      rules.push(substitute(`^(${origin}(?:/[^/?#]*)*?)/${site.lastPart}[^/?#]*/?([?#].*)?$`, '\\1\\2'));
    }
  }
  if (!keepsFlags) {
    // `?a` and `?a=`, or `&&` and `&=&`, can differ to a site that checks a signature. Then a
    // tracker may stay.
    rules.push(allow(PRIORITY.flags, '^[^?#]*\\?(?:[^#]*&)?[^=&#]*(?:&|#|$)'));
  }
  for (const pattern of options.leaveAlone ?? []) {
    const rule = leaveAlone(pattern);
    if (rule) rules.push(rule);
  }
  return rules;
}

/** Splits a list into plain names, in every spelling worth matching, and `name*` families. */
function split(params: readonly string[]): { names: string[]; families: string[] } {
  const names = new Set<string>();
  const families: string[] = [];
  for (const param of params) {
    const name = param.endsWith('*') ? param.slice(0, -1) : param;
    // Characters with a meaning in a filter, or that an address never holds as they are.
    if (!name || /[*^|]|[^\x21-\x7e]/.test(name) || SITE_MARKERS.has(name.toLowerCase())) continue;
    if (param.endsWith('*')) families.push(name);
    else for (const spelling of [name, name.toLowerCase()]) names.add(spelling);
  }
  return { names: [...names], families };
}

/** Removes whole runs such as `utm_source=…&utm_medium=…`: before other parameters, or at the end. */
function families(page: string, prefixes: readonly string[]): CleanRule[] {
  if (!prefixes.length) return [];
  const tracker = `(?:${prefixes.map(escapeRegex).join('|')})[^&#]*`;
  return [
    substitute(`^(${page})(?:\\?|(\\?[^#]*?)&)(?:${tracker}(?:&|(#.*)?$))+$`, '\\1\\2\\3'),
    substitute(`^(${page}\\?(?:[^#]*?&)??)(?:${tracker}&)+(.*)$`, '\\1\\2'),
  ];
}

/** The expression must match the whole address: Firefox drops the rest, Chromium keeps it. */
const substitute = (regexFilter: string, regexSubstitution: string): CleanRule => ({
  priority: PRIORITY.family,
  action: { type: 'redirect', redirect: { regexSubstitution } },
  condition: { regexFilter, isUrlFilterCaseSensitive: false },
});

const remove = (
  priority: number,
  removeParams: string[],
  filter: { urlFilter: string } | { regexFilter: string },
): CleanRule => ({
  priority,
  action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams } } } },
  condition: { ...filter, isUrlFilterCaseSensitive: true },
});

const allow = (priority: number, regexFilter: string): CleanRule => ({
  priority,
  action: { type: 'allow' },
  condition: { regexFilter, isUrlFilterCaseSensitive: true },
});

/** The same meaning as `matchesPattern`, except that `#…` is ignored: it is never sent. */
function leaveAlone(text: string): CleanRule | null {
  const pattern = parsePattern(text);
  if (!pattern || pattern.scheme === 'file') return null;
  const host = pattern.host === '*' ? '[^/?#]*' : `(?:[^/?#]*\\.)?${escapeRegex(pattern.host)}`;
  const port =
    pattern.port === null
      ? PORT
      : /^(80|443)$/.test(pattern.port)
        ? `(?::${pattern.port})?`
        : `:${pattern.port}`;
  const site = `^${pattern.scheme ?? 'https?'}://${host}${port}/`;
  if (pattern.path === null) return allow(PRIORITY.leaveAlone, site);

  const [path = '', fragment] = pattern.path.replace(/^\//, '').split('#', 2);
  const page = path.replace(/^([^?]*[^*?])\/$/, '$1');
  const end = fragment === undefined && page ? '(?:[/?#&]|$)' : '';
  const rule = allow(PRIORITY.leaveAlone, site + page.split('*').map(escapeRegex).join('.*') + end);
  // Better to leave the whole site alone than to clean a page the user excluded.
  return { ...rule, fallback: site };
}
