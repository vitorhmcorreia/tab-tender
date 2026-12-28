/** Shared data shapes. Nothing in `core/` may touch a browser API. */

export type RuleAction = 'refresh' | 'never';

export interface Rule {
  id: string;
  pattern: string;
  action: RuleAction;
  /** Ignored when `action` is `never`. */
  intervalSec: number;
  enabled: boolean;
}

export interface Settings {
  version: 1;
  refresh: {
    /** Preset intervals offered in the popup and the context menu, in seconds. */
    presetsSec: number[];
    /** Applies to "all tabs" timers and rules, never to a timer set on one tab. */
    skipPinned: boolean;
    bypassCache: boolean;
  };
  guards: {
    typing: boolean;
    audio: boolean;
    viewing: boolean;
    locked: boolean;
    /** Nobody has used the keyboard or mouse for a while. */
    idle: boolean;
    offline: boolean;
  };
  rules: Rule[];
  save: {
    /** Bookmark folder that receives saved sets. `null` until first use. */
    parentFolderId: string | null;
    skipPinned: boolean;
    cleanLinks: boolean;
    closeAfter: boolean;
  };
  cleaning: {
    /** Clean addresses while browsing. Needs access to web pages. */
    auto: boolean;
    /** Keep a list of the links that were cleaned. */
    history: boolean;
    /** Extra parameters to strip everywhere; a trailing `*` matches a prefix. */
    extraParams: string[];
    /** URL patterns whose links are never cleaned. */
    leaveAlone: string[];
  };
}

/** Where a timer came from. Decides which exclusions apply to it. */
export type TimerOrigin = 'tab' | 'all' | 'rule';

export type HoldReason =
  'offline' | 'locked' | 'idle' | 'excluded' | 'internal' | 'unloaded' | 'viewing' | 'audio' | 'typing';

export interface Hold {
  reason: HoldReason;
  since: number;
  /** When to look again if no browser event tells us sooner. */
  recheckAt: number;
}

export interface Timer {
  tabId: number;
  url: string;
  origin: TimerOrigin;
  ruleId: string | null;
  intervalSec: number;
  dueAt: number;
  hold: Hold | null;
  /** Lets one tab opt out of the "I'm looking at it" safeguard. */
  evenWhenViewing: boolean;
  lastRefreshAt: number | null;
  /** A rule matches this tab but the user stopped it here. Lives as long as the tab. */
  stopped: boolean;
}

/** A timer whose tab is gone, kept for a while in case the browser restores the tab. */
export interface Orphan {
  timer: Timer;
  since: number;
}

export interface TimerState {
  timers: Timer[];
  orphans: Orphan[];
  pausedAt: number | null;
}

/** The subset of `chrome.tabs.Tab` the core needs. */
export interface TabInfo {
  id: number;
  windowId: number;
  index: number;
  url: string;
  title: string;
  pinned: boolean;
  active: boolean;
  audible: boolean;
  discarded: boolean;
  lastAccessed: number;
  favIconUrl?: string;
}
