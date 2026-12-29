import { formatCountdown, formatInterval, parseInterval } from '../core/interval.ts';
import { eligibility, isWebPage, matchRules } from '../core/schedule.ts';
import type { Timer } from '../core/types.ts';
import { pagePattern, sitePattern } from '../core/url-match.ts';
import { plural, t, type MessageKey } from '../shared/i18n.ts';
import type { Scope } from '../shared/messages.ts';
import { readState } from '../shared/storage.ts';
import { checkbox, favicon, h, iconButton, segmented, toast } from '../ui/dom.ts';
import { requestPageAccess } from '../shared/page-access.ts';
import type { View } from './popup.ts';

type Target = 'tab' | 'window' | 'all';
const ui = { target: 'tab' as Target, custom: '', error: '', confirming: false, refreshing: false };

const running = (view: View): Timer[] => view.state.timers.filter((x) => !x.stopped);
const scopeOf = (view: View): Scope => (ui.target === 'all' ? null : view.windowId);

export function refreshPanel(view: View): (HTMLElement | null)[] {
  return [
    view.state.pausedAt !== null
      ? h(
          'div',
          { class: 'banner' },
          t('paused_banner'),
          h(
            'button',
            {
              type: 'button',
              class: 'link',
              id: 'resume',
              onclick: () => void view.ask('setPaused', { paused: false }),
            },
            t('resume'),
          ),
        )
      : null,
    currentTab(view),
    everyPage(view),
    controls(view),
    list(view),
  ];
}

function currentTab(view: View): HTMLElement | null {
  const tab = view.current;
  if (!tab) return null;
  const timer = running(view).find((x) => x.tabId === tab.id);
  const { never } = matchRules(view.settings.rules, tab.url);
  const paused = view.state.pausedAt !== null;
  const off = view.state.timers.find((x) => x.stopped && x.tabId === tab.id);
  const halted = off && view.settings.rules.find((r) => r.id === off.ruleId);

  const page = h(
    'div',
    { class: 'page' },
    favicon(tab.url, tab.favIconUrl),
    h('span', { class: 'clip', title: tab.title }, tab.title || tab.url),
  );
  if (never) {
    return h(
      'section',
      { class: 'now' },
      page,
      h('p', { class: 'status muted' }, t('state_never', never.pattern)),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'button',
            id: 'allow',
            onclick: () => void view.ask('removeRule', { id: never.id }),
          },
          t('allow_again'),
        ),
      ),
    );
  }
  if (!timer) {
    return h(
      'section',
      { class: 'now' },
      page,
      halted
        ? h('p', { class: 'status muted' }, t('state_stopped', halted.pattern))
        : h('p', { class: 'status muted' }, t(isWebPage(tab.url) ? 'state_off' : 'state_internal')),
      halted
        ? h(
            'div',
            { class: 'actions' },
            h(
              'button',
              {
                type: 'button',
                class: 'button',
                id: 'start-again',
                onclick: () => void view.ask('resumeRule', { tabId: tab.id }),
              },
              t('start_again'),
            ),
          )
        : null,
    );
  }
  const rule = timer.origin === 'rule' ? view.settings.rules.find((r) => r.id === timer.ruleId) : undefined;
  const every = formatInterval(timer.intervalSec);
  const status = paused
    ? t('state_paused', every)
    : timer.hold
      ? t(`hold_${timer.hold.reason}`)
      : rule
        ? t('state_running_rule', every, rule.pattern)
        : t('state_running', every);
  return h(
    'section',
    { class: `now ${paused ? 'paused' : timer.hold ? 'waiting' : ''}` },
    page,
    h(
      'div',
      { class: 'clock' },
      h(
        'div',
        {},
        h('div', { class: 'countdown', 'data-clock': tab.id, role: 'timer' }),
        h('p', { class: 'status muted' }, status),
      ),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'button',
            id: 'now',
            onclick: () => void view.ask('refreshNow', { tabId: tab.id }),
          },
          t('refresh_now'),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'button',
            id: 'stop',
            onclick: () => void view.ask('stopTimer', { tabId: tab.id }),
          },
          t('stop'),
        ),
      ),
    ),
    view.settings.guards.viewing
      ? checkbox(
          'even-viewing',
          t('even_viewing'),
          timer.evenWhenViewing,
          (value) => void view.ask('setEvenWhenViewing', { tabId: tab.id, value }),
        )
      : null,
    protect(view),
    h('div', { class: 'track' }, h('i', { 'data-track': tab.id })),
  );
}

/** Offers the safeguard for unsent text once, where it matters: on a tab with a timer. */
function protect(view: View): HTMLElement | null {
  if (view.settings.guards.typing || localStorage.getItem('protect') === 'no') return null;
  const accept = async (): Promise<void> => {
    // Must be the first thing after the click, or the browser refuses to ask. The question
    // can close this popup; the background then switches the safeguard on.
    if (!(await requestPageAccess('typing'))) return;
    if (await view.ask('patchSettings', { patch: { guards: { typing: true } } })) toast(t('protect_on'));
  };
  const button = (id: string, label: string, onclick: () => void): HTMLElement =>
    h('button', { type: 'button', class: 'link', id, onclick }, label);
  return h(
    'p',
    { class: 'protect muted' },
    t('protect_ask'),
    ' ',
    button('protect-yes', t('protect_yes'), () => void accept()),
    ' ',
    button('protect-no', t('protect_no'), () => {
      localStorage.setItem('protect', 'no');
      view.redraw();
    }),
  );
}

/** One refresh of everything that is open. It sets no timer. */
function everyPage(view: View): HTMLElement | null {
  if (!view.tabs.some((x) => isWebPage(x.url))) return null;
  // The safeguard can be switched on after the first click.
  if (view.settings.guards.typing) ui.confirming = false;
  const refreshAll = async (): Promise<void> => {
    // Without the safeguard nobody knows whether a tab holds unsent text, and there is no undo.
    if (!view.settings.guards.typing && !ui.confirming) {
      ui.confirming = true;
      view.redraw();
      document.getElementById('refresh-all')?.focus();
      return;
    }
    ui.confirming = false;
    ui.refreshing = true;
    const before = document.getElementById('toast-action');
    view.redraw();
    const done = await view.ask('refreshAll', {});
    ui.refreshing = false;
    view.redraw();
    // This can take a while. Don't take away the Undo of something done in the meantime.
    const undo = document.getElementById('toast-action');
    if (!done || (undo && undo !== before)) return;
    const skipped = [
      done.busy ? t('n_busy', done.busy) : '',
      done.unloaded ? t('n_unloaded', done.unloaded) : '',
      done.excluded ? t('n_excluded', done.excluded) : '',
      done.offline ? t('n_offline', done.offline) : '',
      done.silent ? t('n_silent', done.silent) : '',
    ].filter(Boolean);
    toast(
      plural('toast_refreshed', done.refreshed) +
        (skipped.length ? ` ${t('toast_skipped', skipped.join(', '))}` : ''),
    );
  };
  return h(
    'button',
    {
      type: 'button',
      class: 'button wide',
      id: 'refresh-all',
      disabled: ui.refreshing,
      onclick: () => void refreshAll(),
    },
    t(ui.refreshing ? 'refresh_all_busy' : ui.confirming ? 'refresh_all_confirm' : 'refresh_all_now'),
  );
}

function controls(view: View): HTMLElement {
  const tab = view.current;
  const blocked =
    ui.target === 'tab' && (!tab || !isWebPage(tab.url) || !!matchRules(view.settings.rules, tab.url).never);
  const mine = running(view).find((x) => x.tabId === tab?.id);

  const start = async (intervalSec: number): Promise<void> => {
    ui.custom = '';
    ui.error = '';
    if (ui.target === 'tab') {
      if (tab) await view.ask('setTimer', { tabId: tab.id, intervalSec });
      return;
    }
    const done = await view.ask('setAll', { scope: scopeOf(view), intervalSec });
    if (done)
      toast(done.count ? plural('toast_started', done.count, formatInterval(intervalSec)) : t('toast_none'));
  };
  const submit = (e: Event): void => {
    e.preventDefault();
    const parsed = parseInterval(ui.custom);
    if (parsed.ok) void start(parsed.seconds);
    else {
      ui.error = t(`err_${parsed.error}`);
      view.redraw();
    }
  };

  return h(
    'section',
    { class: 'stack' },
    segmented<Target>(
      'target',
      t('apply_to'),
      [
        ['tab', t('scope_tab')],
        ['window', t('scope_window')],
        ['all', t('scope_all')],
      ],
      ui.target,
      (target) => {
        ui.target = target;
        view.redraw();
      },
    ),
    h(
      'div',
      { class: 'chips', role: 'group', 'aria-label': t('every') },
      view.settings.refresh.presetsSec.map((sec) =>
        h(
          'button',
          {
            type: 'button',
            class: 'chip',
            id: `every-${sec}`,
            disabled: blocked,
            'aria-pressed': String(ui.target === 'tab' && mine?.intervalSec === sec),
            onclick: () => void start(sec),
          },
          formatInterval(sec),
        ),
      ),
    ),
    h(
      'form',
      { class: 'custom', onsubmit: submit },
      h('input', {
        type: 'text',
        id: 'custom',
        value: ui.custom,
        disabled: blocked,
        placeholder: t('custom_placeholder'),
        'aria-label': t('custom_label'),
        'aria-invalid': ui.error ? 'true' : undefined,
        'aria-describedby': ui.error ? 'custom-error' : undefined,
        autocomplete: 'off',
        oninput: (e: Event) => {
          ui.custom = (e.target as HTMLInputElement).value;
        },
      }),
      h('button', { class: 'button', disabled: blocked }, t('set')),
    ),
    ui.error ? h('p', { class: 'error', id: 'custom-error', role: 'alert' }, ui.error) : null,
    ui.target === 'tab' ? neverLinks(view) : bulk(view),
  );
}

function neverLinks(view: View): HTMLElement | null {
  const tab = view.current;
  if (!tab || !isWebPage(tab.url) || matchRules(view.settings.rules, tab.url).never) return null;
  const site = sitePattern(tab.url);
  const page = pagePattern(tab.url);
  const { rules } = view.settings;
  const { timers } = view.state;
  const revert = async (lost: Timer[]): Promise<void> => {
    await view.ask('patchSettings', { patch: { rules } });
    await view.ask('restoreTimers', { timers: lost });
  };
  const add = async (pattern: string): Promise<void> => {
    if (!(await view.ask('neverRefresh', { pattern }))) return;
    const left = new Set((await readState()).timers.map((x) => x.tabId));
    const lost = timers.filter((x) => !left.has(x.tabId));
    toast(t('toast_never', pattern), { label: t('undo'), run: () => void revert(lost) });
  };
  const choice = (id: string, pattern: string, label: string): HTMLElement =>
    h(
      'button',
      {
        type: 'button',
        class: 'button small clip',
        id,
        title: pattern,
        onclick: () => void add(pattern),
      },
      label,
    );
  return h(
    'p',
    { class: 'never muted' },
    t('never_label'),
    site ? choice('never-site', site, site) : null,
    page && page !== site ? choice('never-page', page, t('never_page')) : null,
  );
}

function bulk(view: View): HTMLElement {
  const scope = scopeOf(view);
  const tabs = view.tabs.filter((x) => scope === null || x.windowId === scope);
  const by = Map.groupBy(tabs, (x) => eligibility(x, view.settings));
  const n = (key: 'ok' | 'pinned' | 'excluded' | 'internal'): number => by.get(key)?.length ?? 0;
  const skipped = [
    n('pinned') ? t('n_pinned', n('pinned')) : '',
    n('excluded') ? t('n_excluded', n('excluded')) : '',
    n('internal') ? plural('n_internal', n('internal')) : '',
  ].filter(Boolean);
  const ids = new Set(tabs.map((x) => x.id));
  const active = running(view).filter((x) => scope === null || ids.has(x.tabId)).length;
  return h(
    'div',
    { class: 'stack' },
    h(
      'p',
      { class: 'muted' },
      plural('will_apply', n('ok')),
      skipped.length ? `; ${t('skips', skipped.join(', '))}` : '',
    ),
    h(
      'div',
      { class: 'section-head' },
      checkbox(
        'skip-pinned',
        t('skip_pinned'),
        view.settings.refresh.skipPinned,
        (skipPinned) => void view.ask('patchSettings', { patch: { refresh: { skipPinned } } }),
      ),
      active
        ? h(
            'button',
            {
              type: 'button',
              class: 'link',
              id: 'stop-all',
              onclick: () =>
                void view.ask('stopAll', { scope }).then((r) => r && toast(plural('toast_stopped', r.count))),
            },
            t('stop_all'),
          )
        : null,
    ),
  );
}

function list(view: View): HTMLElement {
  const byId = new Map(view.everyTab.map((x) => [x.id, x]));
  const others = running(view)
    .filter((x) => x.tabId !== view.current?.id && byId.has(x.tabId))
    .sort((a, b) => a.dueAt - b.dueAt);
  if (!others.length && running(view).length) return h('section', { hidden: true });
  return h(
    'section',
    {},
    h('div', { class: 'section-head' }, h('h2', {}, t('running'))),
    others.length
      ? h(
          'ul',
          { class: 'rows' },
          others.map((timer) => {
            const tab = byId.get(timer.tabId)!;
            const name = tab.title || tab.url;
            return h(
              'li',
              {},
              favicon(tab.url, tab.favIconUrl),
              h(
                'div',
                { class: 'grow' },
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'title clip',
                    id: `go-${tab.id}`,
                    title: t('go_to', name),
                    onclick: () => goTo(tab.id, tab.windowId),
                  },
                  name,
                ),
                timer.hold
                  ? h('small', { class: 'waiting clip' }, t(`hold_${timer.hold.reason}` as MessageKey))
                  : null,
              ),
              h('time', { 'data-clock': tab.id }),
              iconButton(
                `stop-${tab.id}`,
                'close',
                t('stop_named', name),
                () => void view.ask('stopTimer', { tabId: tab.id }),
              ),
            );
          }),
        )
      : h('p', { class: 'empty' }, t('running_none')),
  );
}

function goTo(tabId: number, windowId: number): void {
  void chrome.tabs.update(tabId, { active: true });
  void chrome.windows.update(windowId, { focused: true });
  window.close();
}

/** Once a second: only the numbers change, so the panel is not rebuilt. */
export function updateClocks(view: View): void {
  const now = view.state.pausedAt ?? Date.now();
  const timers = new Map(view.state.timers.map((x) => [x.tabId, x]));
  for (const el of document.querySelectorAll<HTMLElement>('[data-clock]')) {
    const timer = timers.get(Number(el.dataset['clock']));
    if (timer) el.textContent = timer.dueAt <= now ? t('due') : formatCountdown(timer.dueAt - now);
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-track]')) {
    const timer = timers.get(Number(el.dataset['track']));
    const left = timer ? (timer.dueAt - now) / (timer.intervalSec * 1000) : 0;
    el.style.transform = `scaleX(${timer?.hold ? 1 : Math.min(1, Math.max(0, left))})`;
  }
}
