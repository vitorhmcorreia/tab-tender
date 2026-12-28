import { readTabFact } from './store.ts';

export const PAGE_ACCESS: chrome.permissions.Permissions = { origins: ['http://*/*', 'https://*/*'] };
const PROBE_TIMEOUT_MS = 1500;

export const hasPageAccess = (): Promise<boolean> => chrome.permissions.contains(PAGE_ACCESS);

/** Starts watching a tab for typing. Safe to call repeatedly. */
export async function watchTyping(tabId: number, scanExisting: boolean): Promise<void> {
  if (!(await hasPageAccess())) return;
  const target = { tabId, allFrames: true };
  try {
    await chrome.scripting.executeScript({ target, files: ['typing-guard.js'] });
    if (scanExisting) {
      await chrome.scripting.executeScript({ target, func: () => globalThis.__tabTender?.scan() });
    }
  } catch {
    // Browser pages, stores and error pages refuse scripts. There is nothing to lose there.
  }
}

/** Does any frame of this tab hold text that a reload would lose? */
export async function hasUnsavedText(tabId: number): Promise<boolean> {
  if (!(await hasPageAccess())) return false;
  const probe = chrome.scripting
    .executeScript({
      target: { tabId, allFrames: true },
      func: () => globalThis.__tabTender?.dirty() ?? false,
    })
    .then((frames) => frames.some((f) => f.result === true))
    .catch(() => false);
  // A tab the browser has frozen never answers; fall back to what it last reported.
  const timeout = new Promise<null>((resolve) => setTimeout(resolve, PROBE_TIMEOUT_MS, null));
  return (await Promise.race([probe, timeout])) ?? (await readTabFact('typing', tabId)) === true;
}
