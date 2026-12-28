import type { Settings, TabInfo, TimerState } from '../core/types.ts';
import { plural, t } from '../shared/i18n.ts';
import { call, type Api } from '../shared/messages.ts';
import {
  queryAllTabs,
  readLastInterval,
  readLooping,
  readSettings,
  readState,
  readUndo,
  toTabInfo,
} from '../shared/storage.ts';
import { h, iconButton, localizePage, render, toast } from '../ui/dom.ts';
import { refreshPanel, updateClocks } from './refresh.ts';
import { forgetSets, savePanel } from './save.ts';
import { tidyPanel } from './tidy.ts';
import { findDuplicates } from '../core/duplicates.ts';

export interface View {
  settings: Settings;
  state: TimerState;
  /** Tabs in ordinary windows. */
  tabs: TabInfo[];
  /** Also those in app and pop-up windows, where a rule can have started a timer. */
  everyTab: TabInfo[];
  current: TabInfo | null;
  windowId: number;
  lastInterval: number | null;
  /** Sites the loop guard leaves alone. */
  looping: string[];
  redraw(): void;
  /** Runs a request, reports failure, and returns `null` if it failed. */
  ask<K extends keyof Api>(method: K, arg: Parameters<Api[K]>[0]): Promise<ReturnType<Api[K]> | null>;
  /** Shows what was done, with an Undo button. */
  offerUndo(text: string): void;
}

const PANELS = { refresh: refreshPanel, save: savePanel, tidy: tidyPanel };
type PanelName = keyof typeof PANELS;
const NAMES = Object.keys(PANELS) as PanelName[];
const OFFER_UNDO_FOR_MS = 60_000;

const stored = localStorage.getItem('panel') as PanelName | null;
let panel: PanelName = stored && NAMES.includes(stored) ? stored : 'refresh';
let view: View;

async function load(): Promise<void> {
  // `?tab=` lets the tests and the screenshot script open the popup as an ordinary page.
  const forced = Number(new URLSearchParams(location.search).get('tab')) || null;
  const [settings, state, all, normal, active, lastInterval, looping] = await Promise.all([
    readSettings(),
    readState(),
    queryAllTabs(),
    chrome.windows.getAll({ windowTypes: ['normal'] }),
    forced
      ? chrome.tabs.get(forced).catch(() => undefined)
      : chrome.tabs.query({ active: true, currentWindow: true }).then(([x]) => x),
    readLastInterval(),
    readLooping(),
  ]);
  const current = active ? toTabInfo(active) : null;
  const everyTab = all.filter((x) => !x.url.startsWith(`${location.origin}/popup.html`));
  const ordinary = new Set(normal.map((w) => w.id));
  view = {
    settings,
    state,
    tabs: everyTab.filter((x) => ordinary.has(x.windowId)),
    everyTab,
    current,
    windowId: current?.windowId ?? chrome.windows.WINDOW_ID_CURRENT,
    lastInterval,
    looping,
    redraw: draw,
    ask,
    offerUndo,
  };
}

async function ask<K extends keyof Api>(
  method: K,
  arg: Parameters<Api[K]>[0],
): Promise<ReturnType<Api[K]> | null> {
  try {
    const value = await call(method, arg);
    await load();
    draw();
    // Requests without an answer still count as done.
    return value ?? (true as unknown as ReturnType<Api[K]>);
  } catch (error) {
    toast(t('toast_failed', error instanceof Error ? error.message : String(error)));
    return null;
  }
}

function offerUndo(text: string, ms?: number): void {
  toast(
    text,
    {
      label: t('undo'),
      run: () =>
        void ask('undo', {}).then((done) => {
          forgetSets();
          draw();
          if (done) toast(t('toast_undone'));
        }),
    },
    ms,
  );
}

function draw(): void {
  const paused = view.state.pausedAt !== null;
  render(
    document.getElementById('tools')!,
    iconButton(
      'pause',
      paused ? 'play' : 'pause',
      t(paused ? 'resume_all' : 'pause_all'),
      () => void ask('setPaused', { paused: !paused }),
    ),
    iconButton(
      'settings',
      'gear',
      t('settings'),
      () => void chrome.runtime.openOptionsPage().then(() => window.close()),
    ),
  );

  const timed = new Set(view.state.timers.filter((x) => !x.stopped).map((x) => x.tabId));
  const counts: Record<PanelName, number> = {
    refresh: timed.size,
    save: 0,
    tidy: findDuplicates(view.tabs, view.settings.cleaning, timed).reduce((n, g) => n + g.close.length, 0),
  };
  render(
    document.getElementById('tabs')!,
    NAMES.map((name) =>
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          id: `tab-${name}`,
          'aria-selected': String(name === panel),
          'aria-controls': 'panel',
          tabindex: name === panel ? 0 : -1,
          onclick: () => show(name),
          onkeydown: (e: KeyboardEvent) => {
            const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
            if (!step) return;
            show(NAMES[(NAMES.indexOf(name) + step + NAMES.length) % NAMES.length]!);
            document.getElementById(`tab-${panel}`)?.focus();
          },
        },
        t(`tab_${name}`),
        counts[name] ? h('span', { class: 'count' }, counts[name]) : null,
      ),
    ),
  );
  const root = document.getElementById('panel')!;
  root.setAttribute('aria-labelledby', `tab-${panel}`);
  render(root, PANELS[panel](view));
  updateClocks(view);
  drawn = fingerprint();
}

function show(name: PanelName): void {
  panel = name;
  localStorage.setItem('panel', name);
  draw();
  document.getElementById('panel')!.scrollTop = 0;
}

let pending: ReturnType<typeof setTimeout> | undefined;
let pressed = false;
let drawn = '';

/** What the popup shows, as text. Tabs report many changes that make no visible difference. */
const fingerprint = (): string =>
  JSON.stringify([
    view.settings,
    view.state,
    view.current,
    view.looping,
    view.everyTab.map((x) => ({ ...x, lastAccessed: 0 })),
  ]);

/**
 * Tabs and timers change while the popup is open; several events make one redraw. Never
 * between pressing and releasing the mouse: that would replace the button under the
 * pointer, and the click would be lost.
 */
function refreshSoon(): void {
  clearTimeout(pending);
  pending = setTimeout(() => {
    if (pressed) refreshSoon();
    else {
      void load().then(() => {
        if (fingerprint() === drawn) return;
        if (pressed) refreshSoon();
        else draw();
      });
    }
  }, 80);
}
addEventListener('pointerdown', () => (pressed = true), true);
for (const end of ['pointerup', 'pointercancel', 'blur']) {
  // The click event follows the release, so wait for it to be delivered.
  addEventListener(end, () => setTimeout(() => (pressed = false)), true);
}

localizePage('app_name');
start(async () => {
  await load();
  draw();
  chrome.storage.onChanged.addListener(refreshSoon);
  for (const event of [
    chrome.tabs.onCreated,
    chrome.tabs.onRemoved,
    chrome.tabs.onUpdated,
    chrome.tabs.onActivated,
  ]) {
    (event as chrome.events.Event<() => void>).addListener(refreshSoon);
  }
  setInterval(() => updateClocks(view), 1000);

  const undo = await readUndo();
  const age = undo ? Date.now() - undo.at : Infinity;
  if (undo && age < OFFER_UNDO_FOR_MS) {
    offerUndo(undoText(undo.kind, undo.count), OFFER_UNDO_FOR_MS - age);
  }
});

function undoText(kind: 'save' | 'close', count: number): string {
  return kind === 'close' ? plural('toast_closed', count) : plural('toast_saved_short', count);
}

function start(work: () => Promise<void>): void {
  work().catch((error: unknown) => {
    console.error('[tab-tender]', error);
    toast(t('toast_failed', String(error)));
  });
}
