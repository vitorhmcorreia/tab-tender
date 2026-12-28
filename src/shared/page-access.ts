import { type AccessFor, call } from './messages.ts';

/** The optional permission, for the safeguard for unsent text and for cleaning while browsing. */
export const PAGE_ACCESS = { origins: ['http://*/*', 'https://*/*'] };

/**
 * Asks the user for access. Must be the first thing after the click, or the browser
 * refuses to ask. The question can close the popup, so the background is told what the
 * access is for and switches that on by itself.
 */
export function requestPageAccess(purpose: AccessFor): Promise<boolean> {
  const expect = (what: AccessFor | null): Promise<void> =>
    call('expectAccess', { purpose: what }).catch(() => undefined);
  void expect(purpose);
  // Still here, so the page sees to the rest. A later permission must not be taken for this one.
  return chrome.permissions.request(PAGE_ACCESS).finally(() => void expect(null));
}
