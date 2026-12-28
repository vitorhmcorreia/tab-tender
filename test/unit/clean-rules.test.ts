import { describe, expect, it } from 'vitest';
import { cleanRules, type CleanRule } from '../../src/core/clean-rules.ts';
import { cleanUrl, type CleanOptions } from '../../src/core/url-clean.ts';

/**
 * A small copy of the browser's engine: the matching rule with the highest priority acts,
 * and the address it gives is looked at again. The browser tests check the real one.
 */
function browse(url: string, options: CleanOptions = {}, keepsFlags = true): string {
  const rules = cleanRules(options, keepsFlags).sort((a, b) => b.priority - a.priority);
  for (let hops = 0; hops < 15; hops++) {
    const rule = rules.find((r) => matches(r, url));
    if (!rule || rule.action.type === 'allow') return url;
    const next = apply(rule, url);
    if (next === url) throw new Error(`A rule matched without changing anything: ${JSON.stringify(rule)}`);
    url = next;
  }
  throw new Error('Too many redirects');
}
const regex = ({ condition: c }: CleanRule): RegExp =>
  new RegExp(c.regexFilter!, c.isUrlFilterCaseSensitive ? '' : 'i');
const matches = (r: CleanRule, url: string): boolean =>
  r.condition.urlFilter === undefined ? regex(r).test(url) : url.includes(r.condition.urlFilter);
function apply(rule: CleanRule, url: string): string {
  if (rule.action.type === 'allow') return url;
  const { redirect } = rule.action;
  if ('regexSubstitution' in redirect) {
    const match = regex(rule).exec(url)!;
    if (match[0] !== url)
      throw new Error(`Matches only a part, which Firefox and Chromium treat differently`);
    return redirect.regexSubstitution.replace(/\\(\d)/g, (_, n) => match[Number(n)] ?? '');
  }
  const names = new Set(redirect.transform.queryTransform.removeParams);
  const [, path, query, hash] = /^([^?#]*)\??([^#]*)(.*)$/.exec(url)!;
  const kept = query!.split('&').filter((p) => !names.has(p.split('=')[0]!));
  return path! + (kept.length ? `?${kept.join('&')}` : '') + hash!;
}

describe('the browser rules give the same address as cleanUrl', () => {
  it.each([
    'https://e.com/a?utm_source=x&utm_medium=y',
    'https://e.com/a?utm_source=x&id=5&utm_medium=y&fbclid=abc&p=2&hsa_acc=1#top',
    'https://e.com/a?id=5&utm_source=x&utm_medium=y#top',
    'https://e.com/?UTM_Source=x&b=1',
    'https://e.com/?hsCtaTracking=1&b=1',
    'https://www.youtube.com/watch?v=abc&si=xyz&t=42&feature=share',
    'https://youtu.be/abc?si=xyz',
    'https://www.amazon.co.uk/Thing/dp/B01/ref=sr_1_1?crid=1&th=1&tag=x&linkCode=ll1&pd_rd_w=2&pf_rd_p=3',
    'https://www.amazon.com/dp/B01/ref=sr_1_1/',
    'https://www.amazon.com/dp/B01/ref=sr_1_1#reviews',
    'https://www.google.com/search?q=cats&ved=1&ei=2&uact=5&oq=cat&sclient=x&utm_source=1&gs_lp=3',
    'https://www.bing.com/search?q=cats&FORM=QBLH&form=x&cvid=2',
    'https://x.com/a/status/1?s=20&t=abc',
    'https://x.com/search?q=a&t=abc',
    'https://www.linkedin.com/jobs/view/1?trackingId=a&refId=b&trk=c&x=1',
    // Not trackers, or not on this site.
    'https://e.com/?q=a%20b+c&empty=&flag&x=%C3%A9',
    'https://e.com/a?',
    'https://e.com/search?q=c%23+utm_source',
    'https://e.com/?q=a?utm_source=x',
    'https://e.com/#/route?utm_source=x&b=1',
    'https://e.com/?my_utm_source=x&xfbclid=1&si=1&ref=2',
    'https://e.com/?url=https%3A%2F%2Fo.com%3Futm_source%3Dx',
    'https://notyoutube.com/?si=1',
    'https://youtube.com.evil.net/?si=1',
    'https://eu-west-1.console.aws.amazon.com/ec2/home?region=eu-west-1&tag=env&ref=x',
    'https://docs.google.com/search/a?source=1',
  ])('%s', (url) => expect(browse(url)).toBe(cleanUrl(url).url));

  it('with the user lists', () => {
    const o = { extraParams: ['ref', 'promo_*', 'Mixed'], leaveAlone: ['shop.com', 'e.com/keep'] };
    for (const url of [
      'https://a.com/?ref=1&promo_a=2&id=3&promo_b=4&Mixed=1',
      'https://www.shop.com/?utm_source=1&ref=2',
      'https://e.com/keep/x?fbclid=1',
      'https://e.com/keeper?fbclid=1',
    ])
      expect(browse(url, o)).toBe(cleanUrl(url, o).url);
  });
});

it('leaves alone what a site adds to its own address, or it would redirect forever', () => {
  for (const url of [
    'https://www.facebook.com/page?_rdr=1',
    'https://www.bing.com/search?q=a&toWww=1&redig=2',
    'https://news.yahoo.com/a?guccounter=1',
  ])
    expect(browse(url)).toBe(url);
});

it('keeps a tracker when Chromium would have to rewrite a parameter without a value', () => {
  expect(browse('https://e.com/a?wsdl&fbclid=1', {}, false)).toBe('https://e.com/a?wsdl&fbclid=1');
  expect(browse('https://e.com/a?wsdl&fbclid=1', {}, true)).toBe('https://e.com/a?wsdl');
  expect(browse('https://e.com/a?a=1&&b=2&fbclid=1', {}, false)).toBe('https://e.com/a?a=1&&b=2&fbclid=1');
  // Families are cut out of the text, so nothing is rewritten.
  expect(browse('https://e.com/a?wsdl&utm_source=1', {}, false)).toBe('https://e.com/a?wsdl');
});

it.each([
  ['shop.com', 'https://a.shop.com:8443/x?', true],
  ['shop.com', 'https://notshop.com/?', false],
  ['*', 'http://any.org/?', true],
  ['https://shop.com', 'http://shop.com/?', false],
  ['shop.com:443', 'https://shop.com/?', true],
  ['localhost:3000', 'http://localhost:3000/?', true],
  ['localhost:3000', 'http://localhost:4000/?', false],
  ['shop.com/docs/', 'https://shop.com/docs?', true],
  ['shop.com/docs', 'https://shop.com/docs-old?', false],
  ['shop.com/*/edit', 'https://shop.com/a/b/edit?', true],
  ['shop.com/#/app', 'https://shop.com/?', true],
])('leaves %s alone at %s: %s', (pattern, url, alone) => {
  const dirty = `${url}fbclid=1`;
  expect(browse(dirty, { leaveAlone: [pattern] }) === dirty).toBe(alone);
});

it('has no rule the browser would refuse, whatever the user typed', () => {
  const rules = cleanRules({ extraParams: ['a|b', 'é', '^x', 'a*b', 'ok', '(*'] }, false);
  for (const r of rules) {
    if (r.condition.urlFilter) expect(r.condition.urlFilter).toMatch(/^[?&][\x21-\x7e]+=$/);
    else expect(() => regex(r)).not.toThrow();
  }
});
