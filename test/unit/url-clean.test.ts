import { describe, expect, it } from 'vitest';
import { SITE_TRACKERS } from '../../src/core/trackers.ts';
import { cleanUrl, pageKey } from '../../src/core/url-clean.ts';

const clean = (url: string): string => cleanUrl(url).url;

describe('cleanUrl removes trackers', () => {
  it.each([
    ['https://e.com/a?utm_source=x&utm_medium=y', 'https://e.com/a'],
    ['https://e.com/a?id=5&fbclid=abc&p=2#top', 'https://e.com/a?id=5&p=2#top'],
    ['https://e.com/?UTM_Source=x', 'https://e.com/'],
    ['https://e.com/a?utm%5Fsource=x&b=1', 'https://e.com/a?b=1'],
    ['https://e.com/a#utm_source=x&utm_medium=y', 'https://e.com/a'],
    ['https://www.youtube.com/watch?v=abc&si=xyz&t=42', 'https://www.youtube.com/watch?v=abc&t=42'],
    ['https://youtu.be/abc?si=xyz', 'https://youtu.be/abc'],
    [
      'https://www.amazon.co.uk/Thing/dp/B01/ref=sr_1_1?crid=1&th=1&tag=x',
      'https://www.amazon.co.uk/Thing/dp/B01?th=1',
    ],
    ['https://www.google.com/search?q=cats&ved=1&ei=2', 'https://www.google.com/search?q=cats'],
    ['https://x.com/a/status/1?s=20&t=abc', 'https://x.com/a/status/1'],
  ])('%s', (dirty, expected) => expect(clean(dirty)).toBe(expected));

  it('says what it removed', () => {
    expect(cleanUrl('https://e.com/?utm_source=a&x=1&gclid=b').removed).toEqual(['utm_source', 'gclid']);
  });
});

describe('cleanUrl leaves everything else byte for byte', () => {
  it.each([
    'https://e.com/?q=a%20b+c&empty=&flag&x=%C3%A9',
    'https://e.com/a?',
    'https://e.com/a?b=1#',
    'https://e.com/search?q=c%23+utm_source',
    'https://e.com/#/route?utm_source=x',
    'https://e.com/#section-2',
    'https://e.com/#:~:text=utm_source',
    'https://e.com/?url=https%3A%2F%2Fo.com%3Futm_source%3Dx',
    'https://e.com/?q=%E0%A4%A',
    'https://notyoutube.com/?si=1',
    'https://youtube.com.evil.net/?si=1',
    'https://docs.google.com/document?source=1',
    'https://www.youtube.com/results?search_query=x',
    'chrome://settings/?utm_source=x',
    'file:///a?utm_source=x',
    'not a url?utm_source=x',
  ])('%s', (url) => expect(cleanUrl(url)).toEqual({ url, removed: [] }));

  it('keeps the encoding of parameters next to a removed one', () => {
    expect(clean('https://e.com/?q=a%20b&utm_source=x&sig=A%2Bb%3D')).toBe(
      'https://e.com/?q=a%20b&sig=A%2Bb%3D',
    );
  });
});

it('is stable: cleaning twice changes nothing more', () => {
  const once = clean('https://www.amazon.com/dp/B0/ref=a?ref=b&utm_x=1&k=v#utm_source=1');
  expect(clean(once)).toBe(once);
});

it('honours the user lists', () => {
  const o = { extraParams: ['ref', 'promo_*', '*'], leaveAlone: ['shop.com'] };
  expect(cleanUrl('https://e.com/?ref=1&promo_a=2&id=3', o).url).toBe('https://e.com/?id=3');
  expect(cleanUrl('https://shop.com/?utm_source=1', o).removed).toEqual([]);
});

it('treats the same page as equal and different pages as different', () => {
  expect(pageKey('https://E.com/a?utm_source=x')).toBe(pageKey('https://e.com/a'));
  expect(pageKey('https://e.com/a#')).toBe(pageKey('https://e.com/a'));
  expect(pageKey('https://e.com/a?')).toBe(pageKey('https://e.com/a'));
  expect(pageKey('https://e.com/A')).not.toBe(pageKey('https://e.com/a'));
  expect(pageKey('https://e.com/#/inbox')).not.toBe(pageKey('https://e.com/#/sent'));
});

it.each([
  'https://eu-west-1.console.aws.amazon.com/ec2/home?region=eu-west-1&tag=env&ref=x',
  'https://developers.facebook.com/docs?ref=main',
  'https://developer.ebay.com/x?campid=1',
])('leaves the consoles and developer sites of shops alone: %s', (url) => {
  expect(cleanUrl(url).url).toBe(url);
});

it('removes newsletter, cross-domain and embed trackers', () => {
  const url = 'https://a.com/?id=1&ck_subscriber_id=9&_ga_AB12=2.1&ref_src=twsrc%5Etfw';
  expect(cleanUrl(url).url).toBe('https://a.com/?id=1');
});

describe('the addresses shown in the settings are the ones the site rules apply to', () => {
  it('every site rule shows one', () => {
    expect(SITE_TRACKERS.filter((s) => !s.shown.length)).toEqual([]);
  });

  it.each(SITE_TRACKERS.filter((s) => s.lastPart))('$shown: the last part of the path', (s) => {
    const page = `https://${s.shown[0]!.replace('.*', '.com')}/a`;
    expect(cleanUrl(`${page}/${s.lastPart}x`)).toEqual({ url: page, removed: [`${s.lastPart}x`] });
  });

  it.each(SITE_TRACKERS.flatMap((s) => s.shown.map((shown) => [shown, s] as const)))('%s', (shown, s) => {
    const page = `https://${shown.replace('.*', '.com').replaceAll('*', '1')}`;
    for (const param of s.params) {
      const name = param.replace('*', 'x');
      expect(cleanUrl(`${page}?${name}=1`).removed).toEqual([name]);
    }
  });
});
