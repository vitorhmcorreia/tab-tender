/**
 * Which tab is the user looking at, and which were they looking at a moment ago?
 */
import { updateSession } from './store.ts';

/** The front tab of the focused window, or `null` when the browser isn't in use. */
export async function viewedTab(): Promise<number | null> {
  const [window, popups] = await Promise.all([
    chrome.windows.getLastFocused().catch(() => null),
    // Our own popup can take the focus from the window. The user has not left the tab.
    chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.POPUP] }).catch(() => []),
  ]);
  if (window?.id === undefined || !(window.focused || popups.length > 0)) return null;
  const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
  return tab?.id ?? null;
}

interface Attention {
  tabId: number | null;
  left: Record<string, number>;
}

const FORGET_AFTER_MS = 10 * 60_000;

/** Called when the active tab or the focus changes: notes when each tab was left. */
export async function noteAttention(): Promise<void> {
  const tabId = await viewedTab();
  await updateSession<Attention>('attention', (old = { tabId: null, left: {} }) => {
    if (old.tabId === tabId) return old;
    const now = Date.now();
    const left = Object.fromEntries(Object.entries(old.left).filter(([, at]) => now - at < FORGET_AFTER_MS));
    if (old.tabId !== null) left[old.tabId] = now;
    return { tabId, left };
  });
}

export async function lastLeftAt(tabId: number): Promise<number | null> {
  const { attention } = await chrome.storage.session.get<{ attention?: Attention }>('attention');
  return attention?.left[tabId] ?? null;
}
