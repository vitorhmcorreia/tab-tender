/**
 * URL patterns a person can type without learning a syntax.
 *
 *   example.com            the site and its subdomains, any page
 *   example.com/docs       that page and everything below it
 *   example.com/*\/edit     `*` stands for anything
 *   localhost:3000         a specific port
 *   https://example.com    only that scheme
 *   *                      every web page
 */

export interface UrlPattern {
  scheme: string | null;
  host: string;
  port: string | null;
  path: string | null;
}

export function parsePattern(input: string): UrlPattern | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  const m = /^(?:(https?|file|\*):\/\/)?([^/?#]*)([/?#].*)?$/i.exec(text);
  if (!m) return null;
  const scheme = m[1] && m[1] !== '*' ? m[1].toLowerCase() : null;
  const path = m[3] && m[3] !== '/' && m[3] !== '/*' ? m[3] : null;

  if (scheme === 'file') return m[2] ? null : { scheme, host: '', port: null, path };

  const authority = /^(\[[0-9a-f:]+\]|[^:[\]@]+)(?::(\d{1,5}|\*))?$/i.exec(m[2] ?? '');
  if (!authority) return null;
  let host = authority[1]!.toLowerCase();
  const port = authority[2] && authority[2] !== '*' ? authority[2] : null;
  if (host.startsWith('*.')) host = host.slice(2);
  if (host !== '*' && !host.startsWith('[')) {
    if (host.includes('*')) return null;
    // Same normalisation the browser applies, so `münchen.de` matches its punycode form.
    try {
      host = new URL(`http://${host}`).hostname;
    } catch {
      return null;
    }
  }
  return { scheme, host, port, path };
}

export function matchesPattern(pattern: UrlPattern, url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const scheme = u.protocol.slice(0, -1);
  if (pattern.scheme ? pattern.scheme !== scheme : scheme !== 'http' && scheme !== 'https') {
    return false;
  }
  if (scheme !== 'file') {
    if (pattern.host !== '*' && u.hostname !== pattern.host) {
      if (!u.hostname.endsWith(`.${pattern.host}`)) return false;
    }
    const port = u.port || (scheme === 'https' ? '443' : '80');
    if (pattern.port && pattern.port !== port) return false;
  }
  if (pattern.path === null) return true;

  const target = u.pathname + u.search + u.hash;
  const path = pattern.path.startsWith('/') ? pattern.path : `/${pattern.path}`;
  // `/docs` covers `/docs`, `/docs/a` and `/docs?x`, but not `/docs-old`.
  if (glob(path, target)) return true;
  if (path.endsWith('/')) return glob(`${path}*`, target);
  return ['/*', '?*', '#*', '&*'].some((tail) => glob(path + tail, target));
}

export function matchesUrl(pattern: string, url: string): boolean {
  const parsed = parsePattern(pattern);
  return parsed !== null && matchesPattern(parsed, url);
}

/** Linear-time wildcard match, so a pattern full of `*` cannot hang the browser. */
export function glob(pattern: string, text: string): boolean {
  let p = 0;
  let t = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (pattern[p] === '*') {
      star = p++;
      mark = t;
    } else if (p < pattern.length && pattern[p] === text[t]) {
      p++;
      t++;
    } else if (star !== -1) {
      p = star + 1;
      t = ++mark;
    } else {
      return false;
    }
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}

/** Pattern covering a page's whole site, as offered by "Never refresh this site". */
export function sitePattern(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol === 'file:') return `file://${u.pathname}`;
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.host.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Pattern covering one page and what sits below it. */
export function pagePattern(url: string): string | null {
  const site = sitePattern(url);
  if (site === null || site.startsWith('file:')) return site;
  const u = new URL(url);
  const path = u.pathname === '/' && !u.search ? '' : u.pathname + u.search;
  // A literal `*` in the address stays: as a wildcard it still matches itself.
  return site + path;
}
