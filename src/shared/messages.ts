import type { CleanedLink } from '../core/cleaned.ts';
import type { Settings, Timer } from '../core/types.ts';

/** `null` means every window. */
export type Scope = number | null;

export type AccessFor = 'typing' | 'cleaning';

export interface SaveRequest {
  scope: Scope;
  name: string;
  unticked: number[];
}

export interface SaveResult {
  saved: number;
  closed: number;
  /** Tabs that should have closed but are playing, hold unsent text or didn't answer. */
  kept: number;
  /** Tabs left out because the folder already has them. */
  present: number;
  folder: string;
}

/** How many tabs were refreshed, and how many were left out for which reason. */
export interface RefreshAllResult {
  refreshed: number;
  /** Playing, or with unsent text. */
  busy: number;
  unloaded: number;
  excluded: number;
  offline: number;
  /** Didn't answer when asked for unsent text. */
  silent: number;
}

export interface SavedSet {
  id: string;
  title: string;
  count: number;
  dateAdded: number;
}

export type SettingsPatch = {
  [K in keyof Omit<Settings, 'version'>]?: Settings[K] extends unknown[] ? Settings[K] : Partial<Settings[K]>;
};

/** Every request a page can make of the background. */
export interface Api {
  setTimer(arg: { tabId: number; intervalSec: number }): void;
  stopTimer(arg: { tabId: number }): void;
  setEvenWhenViewing(arg: { tabId: number; value: boolean }): void;
  resumeRule(arg: { tabId: number }): void;
  refreshNow(arg: { tabId: number }): void;
  /** Every open page once, with or without a timer. */
  refreshAll(arg: Record<string, never>): RefreshAllResult;
  setAll(arg: { scope: Scope; intervalSec: number }): { count: number };
  stopAll(arg: { scope: Scope }): { count: number };
  setPaused(arg: { paused: boolean }): void;
  neverRefresh(arg: { pattern: string }): void;
  removeRule(arg: { id: string }): void;
  /** Puts back timers that a rule ended, exactly as they were. */
  restoreTimers(arg: { timers: Timer[] }): void;
  patchSettings(arg: { patch: SettingsPatch }): void;
  importSettings(arg: { text: string }): { ok: boolean };
  resetSettings(arg: Record<string, never>): void;
  /** What the access that is about to be asked for will be used for. */
  expectAccess(arg: { purpose: AccessFor | null }): void;
  /** Cleans a site again that the loop guard left alone. */
  cleanAgain(arg: { url: string }): void;
  noteCleaned(arg: { links: CleanedLink[] }): void;
  clearCleaned(arg: Record<string, never>): void;
  save(arg: SaveRequest): SaveResult;
  listSets(arg: Record<string, never>): { folder: string | null; sets: SavedSet[] };
  openSet(arg: { id: string; newWindow: boolean; windowId: number }): { opened: number; failed: number };
  closeTabs(arg: { tabIds: number[] }): { closed: number; kept: number };
  undo(arg: Record<string, never>): { restored: number };
}

export type ApiHandlers = {
  [K in keyof Api]: (arg: Parameters<Api[K]>[0]) => Promise<ReturnType<Api[K]>>;
};

export interface Request {
  kind: 'api';
  method: keyof Api;
  arg: unknown;
}

export interface TypingReport {
  kind: 'typing';
  dirty: boolean;
}

type Reply = { ok: true; value: unknown } | { ok: false; error: string };

export async function call<K extends keyof Api>(
  method: K,
  arg: Parameters<Api[K]>[0],
): Promise<ReturnType<Api[K]>> {
  const request: Request = { kind: 'api', method, arg };
  const reply = await chrome.runtime.sendMessage<Request, Reply | undefined>(request);
  if (!reply) throw new Error('No reply from the background');
  if (!reply.ok) throw new Error(reply.error);
  return reply.value as ReturnType<Api[K]>;
}

/** Answers page requests; anything from a web page or another extension is ignored. */
export function serve(handlers: ApiHandlers): void {
  chrome.runtime.onMessage.addListener((message: Request, sender, respond) => {
    if (message?.kind !== 'api' || sender.id !== chrome.runtime.id) return;
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
    if (!Object.hasOwn(handlers, message.method)) return;
    const handler = handlers[message.method] as (arg: unknown) => Promise<unknown>;
    handler(message.arg).then(
      (value) => respond({ ok: true, value } satisfies Reply),
      (error: unknown) => {
        console.error(`[tab-tender] ${message.method}`, error);
        respond({ ok: false, error: error instanceof Error ? error.message : String(error) } satisfies Reply);
      },
    );
    return true;
  });
}
