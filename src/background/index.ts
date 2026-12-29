import { NOTHING_CLEANED } from '../core/cleaned.ts';
import { importSettings, needsPageAccess, normalizeSettings } from '../core/settings.ts';
import type { Settings } from '../core/types.ts';
import { serve, type SettingsPatch, type TypingReport } from '../shared/messages.ts';
import { readSettings, readState, toTabInfo } from '../shared/storage.ts';
import { copyLink, neverRefresh, saveWindow, toggleTimer } from './actions.ts';
import { paintBadges } from './badge.ts';
import { closeWithUndo, listSets, openSet, save, undo } from './bookmarks.ts';
import { PAGE_ACCESS } from '../shared/page-access.ts';
import { noteAttention } from './attention.ts';
import {
  cleanAgain,
  noteCleaned,
  pageAnswered,
  pageAsked,
  pageFailed,
  pageSent,
  type PageRequest,
  syncCleaning,
  syncLooping,
} from './cleaner.ts';
import { ALARM, arm, tick } from './engine.ts';
import { buildMenus, onMenuClick } from './menus.ts';
import { updateCleaned, updateSettings, writeTabFact } from './store.ts';
import {
  forgetTab,
  hasHeld,
  refreshAll,
  refreshNow,
  replaceTab,
  restore,
  restoreTimers,
  setAll,
  setEvenWhenViewing,
  setPaused,
  resumeRule,
  setTimer,
  stopTimers,
  syncAll,
  syncTab,
} from './timers.ts';
import { watchTyping } from './typing.ts';

/*
 * Entry point. The browser starts this script for an event and stops it when idle, so
 * every listener must be registered right here, before anything is awaited.
 */

/** Runs once per browser session, before any event is handled. */
const ready: Promise<void> = (async () => {
  const { startedAt } = await chrome.storage.session.get('startedAt');
  if (startedAt === undefined) {
    await restore();
    await syncLooping().catch((error: unknown) => console.error('[tab-tender]', error));
    // Last: if the browser stops us halfway, the next start does it again.
    await chrome.storage.session.set({ startedAt: Date.now() });
  }
  await arm();
  await noteAttention();
})();

/** Wraps a listener: waits for `ready`, and logs a failure instead of losing it. */
const on =
  <A extends unknown[]>(handler: (...args: A) => Promise<unknown>) =>
  (...args: A): void => {
    ready.then(() => handler(...args)).catch((error: unknown) => console.error('[tab-tender]', error));
  };

chrome.alarms.onAlarm.addListener(on(async (alarm) => (alarm.name === ALARM ? tick() : undefined)));
chrome.runtime.onInstalled.addListener(on(buildMenus));
// A new version can bring a new tracker list.
chrome.runtime.onInstalled.addListener(on(async () => syncCleaning(await readSettings())));
chrome.runtime.onStartup.addListener(on(buildMenus));

// Each of these can end a hold: the user left the tab, came back, or the network returned.
const recheckHeld = on(async () => ((await hasHeld()) ? tick() : undefined));
const attentionMoved = on(async () => {
  await noteAttention();
  if (await hasHeld()) await tick();
});
chrome.tabs.onActivated.addListener(attentionMoved);
chrome.windows.onFocusChanged.addListener(attentionMoved);
chrome.idle.onStateChanged.addListener(recheckHeld);
globalThis.addEventListener('online', recheckHeld);

chrome.tabs.onUpdated.addListener(
  on(async (tabId: number, info: chrome.tabs.OnUpdatedInfo, raw: chrome.tabs.Tab) => {
    if (info.audible !== undefined) await writeTabFact('audible', tabId, Date.now());
    if (info.status === 'loading') await writeTabFact('typing', tabId, null);

    const tab = toTabInfo(raw);
    const relevant =
      info.url !== undefined ||
      info.pinned !== undefined ||
      info.status !== undefined ||
      info.discarded === false;
    if (tab && relevant) {
      await syncTab(tab);
      const [settings, state] = await Promise.all([readSettings(), readState()]);
      const timer = state.timers.find((t) => t.tabId === tabId);
      // After a page load, text already in a field was put there by the page or the browser.
      if (timer && !timer.stopped && settings.guards.typing)
        await watchTyping(tabId, info.status === undefined);
      if (timer?.hold) await tick();
    }
  }),
);
chrome.tabs.onRemoved.addListener(
  on(async (tabId: number, info: chrome.tabs.OnRemovedInfo) => {
    await Promise.all([writeTabFact('audible', tabId, null), writeTabFact('typing', tabId, null)]);
    await forgetTab(tabId, info.isWindowClosing);
  }),
);
chrome.tabs.onReplaced.addListener(on(replaceTab));

chrome.commands.onCommand.addListener(
  on(async (command: string, tab?: chrome.tabs.Tab) => {
    const target = tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!target) return;
    if (command === 'toggle-timer') await toggleTimer(target);
    else if (command === 'save-tabs') await saveWindow(target);
    else if (command === 'copy-link') await copyLink(target, target.url);
  }),
);
chrome.contextMenus.onClicked.addListener(on(onMenuClick));

// Only watching: the cleaning is done by the browser. Works once there is access to pages.
const PAGES: chrome.webRequest.RequestFilter = { urls: PAGE_ACCESS.origins, types: ['main_frame'] };
/** Returns nothing: an answer would be a wish to block the request. */
const asked = (details: PageRequest): undefined => {
  pageAsked(details);
};
const noted =
  (note: (details: PageRequest) => Promise<void> | undefined) =>
  (details: PageRequest): void => {
    const noting = note(details);
    if (noting) on(() => noting)();
  };
// Headers, for the one that says whether a person opened the page. Chromium counts it as extra.
const HEADERS = (__FIREFOX__ ? ['requestHeaders'] : ['requestHeaders', 'extraHeaders']) as 'requestHeaders'[];
chrome.webRequest.onBeforeRequest.addListener(asked, PAGES);
chrome.webRequest.onSendHeaders.addListener(noted(pageSent), PAGES, HEADERS);
chrome.webRequest.onResponseStarted.addListener(noted(pageAnswered), PAGES);
chrome.webRequest.onErrorOccurred.addListener(pageFailed, PAGES);

// Asking for access closes the popup in some browsers, so the answer is noticed here.
chrome.permissions.onAdded.addListener(
  on(async () => {
    if (!(await chrome.permissions.contains(PAGE_ACCESS))) return;
    const { accessFor } = await chrome.storage.session.get('accessFor');
    await chrome.storage.session.remove('accessFor');
    if (accessFor === 'typing') await applySettings((s) => merge(s, { guards: { typing: true } }));
    if (accessFor === 'cleaning') await applySettings((s) => merge(s, { cleaning: { auto: true } }));
  }),
);
// If page access is taken away, no switch may keep claiming that it works.
chrome.permissions.onRemoved.addListener(
  on(async () => {
    if (await chrome.permissions.contains(PAGE_ACCESS)) return;
    await applySettings((s) => merge(s, { guards: { typing: false }, cleaning: { auto: false } }));
  }),
);

chrome.runtime.onMessage.addListener((message: TypingReport, sender) => {
  if (message?.kind !== 'typing' || sender.id !== chrome.runtime.id || sender.tab?.id === undefined) return;
  const tabId = sender.tab.id;
  on(async () => {
    // Frames report separately. One clean frame says nothing about the others, so only
    // the main frame may clear the mark; navigation clears it too.
    if (message.dirty || sender.frameId === 0) await writeTabFact('typing', tabId, message.dirty || null);
    if (!message.dirty) recheckHeld();
  })();
});

async function applySettings(change: (settings: Settings) => Settings): Promise<void> {
  const { before, after } = await updateSettings(change);
  await syncAll(after, before);
  if (String(before.refresh.presetsSec) !== String(after.refresh.presetsSec)) await buildMenus();
  if (JSON.stringify(before.cleaning) !== JSON.stringify(after.cleaning)) await syncCleaning(after);
  // Turning the list off also forgets what was on it.
  if (before.cleaning.history && !after.cleaning.history) await updateCleaned((c) => ({ ...c, history: [] }));
  // However they were turned off, the access they needed is given back.
  if (needsPageAccess(before) && !needsPageAccess(after)) {
    await chrome.permissions.remove(PAGE_ACCESS).catch(() => false);
  }
  if (await hasHeld()) await tick();
}

const merge = (settings: Settings, patch: SettingsPatch): Settings => ({
  version: 1,
  refresh: { ...settings.refresh, ...patch.refresh },
  guards: { ...settings.guards, ...patch.guards },
  rules: patch.rules ?? settings.rules,
  save: { ...settings.save, ...patch.save },
  cleaning: { ...settings.cleaning, ...patch.cleaning },
});

const after =
  <A, R>(handler: (arg: A) => Promise<R>) =>
  (arg: A): Promise<R> =>
    ready.then(() => handler(arg));

serve({
  setTimer: after((a) => setTimer(a.tabId, a.intervalSec)),
  stopTimer: after(async (a) => void (await stopTimers({ tabId: a.tabId }))),
  setEvenWhenViewing: after((a) => setEvenWhenViewing(a.tabId, a.value)),
  resumeRule: after((a) => resumeRule(a.tabId)),
  refreshNow: after((a) => refreshNow(a.tabId)),
  refreshAll: after(refreshAll),
  setAll: after(async (a) => ({ count: await setAll(a.scope, a.intervalSec) })),
  stopAll: after(async (a) => ({ count: await stopTimers({ windowId: a.scope }) })),
  setPaused: after((a) => setPaused(a.paused)),
  neverRefresh: after((a) => neverRefresh(a.pattern)),
  restoreTimers: after((a) => restoreTimers(a.timers)),
  removeRule: after((a) => applySettings((s) => ({ ...s, rules: s.rules.filter((r) => r.id !== a.id) }))),
  patchSettings: after((a) => applySettings((s) => merge(s, a.patch))),
  importSettings: after(async (a) => {
    const imported = importSettings(a.text, await readSettings());
    if (imported) await applySettings(() => imported);
    return { ok: imported !== null };
  }),
  resetSettings: after(() => applySettings(() => normalizeSettings({}))),
  expectAccess: after(async (a) => chrome.storage.session.set({ accessFor: a.purpose })),
  cleanAgain: after((a) => cleanAgain(a.url)),
  noteCleaned: after((a) => noteCleaned(a.links)),
  clearCleaned: after(() => updateCleaned(() => NOTHING_CLEANED)),
  save: after(save),
  listSets: after(listSets),
  openSet: after((a) => openSet(a.id, a)),
  closeTabs: after((a) => closeWithUndo(a.tabIds)),
  undo: after(async () => ({ restored: await undo() })),
});

void ready.then(() => paintBadges());
