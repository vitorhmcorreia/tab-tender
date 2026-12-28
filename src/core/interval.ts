/**
 * Chrome never fires an alarm less than 30 s ahead for an installed extension,
 * so a shorter interval could not be kept reliably.
 */
export const MIN_INTERVAL_SEC = 30;
export const MAX_INTERVAL_SEC = 7 * 24 * 3600;

const UNIT_SEC: Record<string, number> = {
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1,
  m: 60,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
  h: 3600,
  hr: 3600,
  hrs: 3600,
  hour: 3600,
  hours: 3600,
  d: 86400,
  day: 86400,
  days: 86400,
};

export type IntervalResult =
  { ok: true; seconds: number } | { ok: false; error: 'empty' | 'format' | 'short' | 'long' };

/** Accepts `7` (minutes), `45s`, `1h 30m`, `1.5h`, `1:30` (h:mm) and `0:01:30` (h:mm:ss). */
export function parseInterval(input: string): IntervalResult {
  const text = input.trim().toLowerCase().replace(',', '.');
  if (!text) return { ok: false, error: 'empty' };

  let seconds: number;
  const clock = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(text);
  if (clock) {
    seconds = Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0);
  } else if (/^\d+(\.\d+)?$/.test(text)) {
    seconds = Number(text) * 60;
  } else {
    if (!/^(\d+(\.\d+)?\s*[a-z]+\s*)+$/.test(text)) return { ok: false, error: 'format' };
    seconds = 0;
    for (const [, amount, unit] of text.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/g)) {
      const factor = Object.hasOwn(UNIT_SEC, unit!) ? UNIT_SEC[unit!]! : undefined;
      if (factor === undefined) return { ok: false, error: 'format' };
      seconds += Number(amount) * factor;
    }
  }

  seconds = Math.round(seconds);
  if (seconds < MIN_INTERVAL_SEC) return { ok: false, error: 'short' };
  if (seconds > MAX_INTERVAL_SEC) return { ok: false, error: 'long' };
  return { ok: true, seconds };
}

/** `90` → `1m 30s`, `3600` → `1h`. Parseable by {@link parseInterval}. */
export function formatInterval(totalSec: number): string {
  const parts: string[] = [];
  let rest = Math.round(totalSec);
  for (const [unit, size] of [
    ['d', 86400],
    ['h', 3600],
    ['m', 60],
    ['s', 1],
  ] as const) {
    const n = Math.floor(rest / size);
    if (n > 0) parts.push(`${n}${unit}`);
    rest -= n * size;
  }
  return parts.join(' ') || '0s';
}

/** At most four characters, for the toolbar badge: `5m`, `90s`, `2h`, `1.5h`. */
export function formatBadge(totalSec: number): string {
  if (totalSec < 60 || (totalSec < 600 && totalSec % 60 !== 0)) return `${totalSec}s`;
  if (totalSec < 3600) return `${Math.round(totalSec / 60)}m`;
  if (totalSec < 86400) return `${trim(totalSec / 3600)}h`;
  return `${trim(totalSec / 86400)}d`;
}

const trim = (n: number): string => (n >= 10 ? String(Math.round(n)) : String(Number(n.toFixed(1))));

/** `4:05`, `1:00:00`. Never negative. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
