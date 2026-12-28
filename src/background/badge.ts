import { formatBadge, formatInterval } from '../core/interval.ts';
import { t } from '../shared/i18n.ts';
import { readState } from '../shared/storage.ts';

const RUNNING = '#1F6F4A';
const WAITING = '#9A5B00';
const PAUSED = '#5F6672';

/** Shows each timed tab's interval on the toolbar button. Chromium clears it on navigation. */
export async function paintBadges(only?: number): Promise<void> {
  const { timers, pausedAt } = await readState();
  const byTab = new Map(timers.filter((x) => !x.stopped).map((x) => [x.tabId, x]));
  const tabs = only === undefined ? (await chrome.tabs.query({})).flatMap((x) => x.id ?? []) : [only];
  await Promise.all(
    tabs.map(async (tabId) => {
      const timer = byTab.get(tabId);
      const color = pausedAt !== null ? PAUSED : timer?.hold ? WAITING : RUNNING;
      const title = timer
        ? t(pausedAt !== null ? 'badge_paused' : 'badge_running', formatInterval(timer.intervalSec))
        : t('app_name');
      try {
        await chrome.action.setBadgeText({ tabId, text: timer ? formatBadge(timer.intervalSec) : '' });
        await chrome.action.setTitle({ tabId, title });
        if (timer) {
          await chrome.action.setBadgeBackgroundColor({ tabId, color });
          await chrome.action.setBadgeTextColor({ tabId, color: '#FFFFFF' });
        }
      } catch {
        // The tab closed meanwhile.
      }
    }),
  );
}

/** Confirms an action started from the keyboard or a menu, where no popup is open. */
export async function flash(tabId: number, ok: boolean): Promise<void> {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: ok ? RUNNING : WAITING });
    await chrome.action.setBadgeTextColor({ tabId, color: '#FFFFFF' });
    await chrome.action.setBadgeText({ tabId, text: ok ? '✓' : '!' });
    await new Promise((resolve) => setTimeout(resolve, 1500));
  } catch {
    return;
  }
  await paintBadges(tabId);
}
