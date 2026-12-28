import { describe, expect, it } from 'vitest';
import { formatBadge, formatCountdown, formatInterval, parseInterval } from '../../src/core/interval.ts';

describe('parseInterval', () => {
  it.each([
    ['7', 420],
    ['45s', 45],
    ['5 min', 300],
    ['1h 30m', 5400],
    ['1h30m', 5400],
    ['1.5h', 5400],
    ['1,5h', 5400],
    ['1:30', 5400],
    ['0:01:30', 90],
    ['0.5', 30],
    ['7d', 604800],
  ])('reads %s', (text, seconds) => expect(parseInterval(text)).toEqual({ ok: true, seconds }));

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['soon', 'format'],
    ['5x', 'format'],
    ['5 constructor', 'format'],
    ['-5', 'format'],
    ['1:75', 'format'],
    ['29s', 'short'],
    ['0', 'short'],
    ['8d', 'long'],
  ])('refuses %j as %s', (text, error) => expect(parseInterval(text)).toEqual({ ok: false, error }));

  it('reads back everything it formats', () => {
    for (const s of [30, 45, 60, 90, 3600, 5400, 3661, 86400, 90061, 604800]) {
      expect(parseInterval(formatInterval(s))).toEqual({ ok: true, seconds: s });
    }
  });
});

it('keeps the badge within four characters', () => {
  for (let s = 30; s <= 604800; s += 7) expect(formatBadge(s).length).toBeLessThanOrEqual(4);
  expect([30, 90, 300, 5400, 86400].map(formatBadge)).toEqual(['30s', '90s', '5m', '1.5h', '1d']);
});

it('formats a countdown and never goes negative', () => {
  expect([245_000, 3_600_000, 1, -5000].map(formatCountdown)).toEqual(['4:05', '1:00:00', '0:01', '0:00']);
});
