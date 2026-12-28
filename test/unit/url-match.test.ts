import { describe, expect, it } from 'vitest';
import { glob, matchesUrl, pagePattern, parsePattern, sitePattern } from '../../src/core/url-match.ts';

describe('patterns', () => {
  it.each([
    ['example.com', 'https://example.com/', true],
    ['example.com', 'http://www.example.com/a?b#c', true],
    ['*.example.com', 'https://a.b.example.com/', true],
    ['example.com', 'https://notexample.com/', false],
    ['example.com', 'https://example.com.evil.net/', false],
    ['EXAMPLE.com', 'https://example.com/', true],
    ['example.com/docs', 'https://example.com/docs', true],
    ['example.com/docs', 'https://example.com/docs/a/b', true],
    ['example.com/docs', 'https://example.com/docs?x=1', true],
    ['example.com/docs', 'https://example.com/docs#top', true],
    ['example.com/docs', 'https://example.com/docs-old', false],
    ['example.com/docs/', 'https://example.com/docs/a', true],
    ['example.com/docs/', 'https://example.com/docs', true],
    ['example.com/docs/', 'https://example.com/docs-old', false],
    ['example.com/*/', 'https://example.com/a', false],
    ['example.com/café', 'https://example.com/caf%C3%A9', true],
    ['example.com/caf%c3%a9', 'https://example.com/caf%C3%A9/menu', true],
    ['example.com/#/inbox', 'https://example.com/#/inbox/7', true],
    ['example.com/#/inbox', 'https://example.com/#/sent', false],
    ['example.com/*/edit', 'https://example.com/wiki/page/edit', true],
    ['example.com/*/edit', 'https://example.com/edit', false],
    ['example.com/Docs', 'https://example.com/docs', false],
    ['example.com/?tab=1', 'https://example.com/?tab=1', true],
    ['example.com?tab=1', 'https://example.com/?tab=1&x=2', true],
    ['localhost:3000', 'http://localhost:3000/x', true],
    ['localhost:3000', 'http://localhost:4000/x', false],
    ['localhost', 'http://localhost:4000/x', true],
    ['example.com:443', 'https://example.com/', true],
    ['https://example.com', 'http://example.com/', false],
    ['*://example.com/*', 'http://example.com/a', true],
    ['*', 'https://anything.org/x', true],
    ['*', 'chrome://settings', false],
    ['*', 'about:blank', false],
    ['münchen.de', 'https://xn--mnchen-3ya.de/', true],
    ['[::1]:8080', 'http://[::1]:8080/a', true],
    ['file:///home/me', 'file:///home/me/a.html', true],
    ['example.com', 'not a url', false],
  ])('%s on %s is %s', (pattern, url, expected) => expect(matchesUrl(pattern, url)).toBe(expected));

  it.each([
    '',
    '  ',
    'two words',
    'http://',
    '/path',
    'exa*mple.com',
    'user@example.com',
    'a:b:c',
    'example.com:99999999',
  ])('refuses %j', (text) => expect(parsePattern(text)).toBeNull());
});

it('cannot be made slow by a hostile pattern', () => {
  const started = performance.now();
  expect(glob('/' + '*a'.repeat(60) + 'b', '/' + 'a'.repeat(20_000))).toBe(false);
  expect(performance.now() - started).toBeLessThan(500);
});

it('suggests patterns that match the page they came from', () => {
  for (const url of [
    'https://www.example.com/a/b?c=d',
    'https://example.com/',
    'http://localhost:3000/x',
    'https://example.com/a*b',
    'https://example.com/caf%C3%A9/',
    'https://example.com/#/inbox',
    'https://example.com/#top',
    'file:///home/me/a%20b.html',
  ]) {
    expect(matchesUrl(sitePattern(url)!, url), url).toBe(true);
    expect(matchesUrl(pagePattern(url)!, url), url).toBe(true);
  }
  expect(sitePattern('https://www.example.com/a')).toBe('example.com');
  expect(pagePattern('https://example.com/#/inbox')).toBe('example.com/#/inbox');
  expect(sitePattern('chrome://settings')).toBeNull();
});
