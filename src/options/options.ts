import { type Cleaned, NOTHING_CLEANED } from '../core/cleaned.ts';
import { formatInterval, parseInterval } from '../core/interval.ts';
import { exportSettings, MAX_PRESETS } from '../core/settings.ts';
import { GLOBAL_PARAMS, SITE_MARKERS, SITE_TRACKERS } from '../core/trackers.ts';
import type { Rule, RuleAction, Settings, TabInfo } from '../core/types.ts';
import { cleanUrl } from '../core/url-clean.ts';
import { matchesPattern, parsePattern } from '../core/url-match.ts';
import { isFirefox, plural, t, type MessageKey } from '../shared/i18n.ts';
import { call, type SettingsPatch } from '../shared/messages.ts';
import { requestPageAccess } from '../shared/page-access.ts';
import { queryTabs, readCleaned, readSettings } from '../shared/storage.ts';
import { checkbox, h, iconButton, localizePage, render, toast } from '../ui/dom.ts';

let settings: Settings;
let tabs: TabInfo[] = [];
let folders: { id: string; label: string }[] = [];
let shortcuts: chrome.commands.Command[] = [];
let cleaned: Cleaned = NOTHING_CLEANED;
const draft = { pattern: '', action: 'refresh' as RuleAction, interval: '5m', error: '' };
let tried = '';
let builtInOpen = false;

const section = (id: string): HTMLElement => document.getElementById(id)!;
const inputValue = (e: Event): string => (e.target as HTMLInputElement).value;

async function patch(change: SettingsPatch, deleted?: { text: string; undo: () => void }): Promise<void> {
  try {
    await call('patchSettings', { patch: change });
    if (deleted) toast(deleted.text, { label: t('undo'), run: deleted.undo });
    else toast(t('opt_saved'), undefined, 1500);
  } catch (error) {
    toast(t('toast_failed', String(error)));
  }
  await load();
}

async function load(): Promise<void> {
  [settings, tabs, folders, shortcuts, cleaned] = await Promise.all([
    readSettings(),
    queryTabs({}),
    readFolders(),
    chrome.commands.getAll(),
    readCleaned(),
  ]);
  draw();
}

async function readFolders(): Promise<{ id: string; label: string }[]> {
  const out: { id: string; label: string }[] = [];
  const walk = (nodes: chrome.bookmarks.BookmarkTreeNode[], depth: number): void => {
    for (const node of nodes) {
      if (node.url || (node as { type?: string }).type === 'separator') continue; // `type`: Firefox only
      // The root has no name and cannot hold anything itself.
      if (node.parentId !== undefined && node.title)
        out.push({ id: node.id, label: '\u2003'.repeat(depth) + node.title });
      walk(node.children ?? [], node.parentId === undefined ? 0 : depth + 1);
    }
  };
  walk(await chrome.bookmarks.getTree(), 0);
  return out;
}

function draw(): void {
  render(section('refreshing'), refreshing());
  render(section('rules'), rules());
  render(section('saving'), saving());
  render(section('cleaning'), cleaning());
  render(section('cleaned'), cleanedLinks());
  render(section('shortcuts'), keys());
  render(section('backup'), backup());
  render(
    section('about'),
    t('about', chrome.runtime.getManifest().version),
    ' ',
    h('a', { href: chrome.runtime.getManifest().homepage_url }, t('source_code')),
  );
}

function refreshing(): HTMLElement[] {
  const { refresh, guards } = settings;
  const guard = (name: keyof Settings['guards']): HTMLElement => {
    const help = chrome.i18n.getMessage(`guard_${name}_help`);
    const set = async (value: boolean): Promise<void> => {
      // Must be the first thing after the click, or the browser refuses to ask.
      if (name === 'typing' && value && !(await requestPageAccess('typing'))) {
        toast(t('guard_denied'));
        draw();
        return;
      }
      await patch({ guards: { [name]: value } });
    };
    return checkbox(
      `guard-${name}`,
      t(`guard_${name}`),
      guards[name],
      (value) => void set(value),
      help || undefined,
    );
  };
  return [
    h('h2', {}, t('opt_refresh')),
    h(
      'div',
      { class: 'field' },
      h('label', { for: 'presets' }, t('opt_presets')),
      h('input', {
        type: 'text',
        id: 'presets',
        value: refresh.presetsSec.map(formatInterval).join(', '),
        'aria-describedby': 'presets-help',
        onchange: (e: Event) => {
          const parts = inputValue(e)
            .split(',')
            .filter((x) => x.trim());
          const parsed = parts.map(parseInterval);
          const good = parsed.flatMap((x) => (x.ok ? [x.seconds] : []));
          const bad = parts.filter((_, i) => !parsed[i]!.ok);
          if (good.length) void patch({ refresh: { presetsSec: good.slice(0, MAX_PRESETS) } });
          else draw();
          if (bad.length || !good.length) toast(t('ignored_lines', bad.join(', ') || '–'));
        },
      }),
      h('small', { id: 'presets-help' }, t('opt_presets_help')),
    ),
    checkbox(
      'skip-pinned',
      t('skip_pinned'),
      refresh.skipPinned,
      (skipPinned) => void patch({ refresh: { skipPinned } }),
      t('opt_skip_pinned_help'),
    ),
    checkbox(
      'bypass',
      t('opt_bypass'),
      refresh.bypassCache,
      (bypassCache) => void patch({ refresh: { bypassCache } }),
      t('opt_bypass_help'),
    ),
    h(
      'div',
      { class: 'group', role: 'group', 'aria-labelledby': 'guards-title' },
      h('div', {}, h('h3', { id: 'guards-title' }, t('opt_guards')), h('small', {}, t('opt_guards_help'))),
      guard('viewing'),
      guard('typing'),
      guard('audio'),
      // Firefox can't tell that the screen is locked, only that nobody is there.
      ...(isFirefox ? [] : [guard('locked')]),
      guard('idle'),
      guard('offline'),
    ),
  ];
}

function rules(): HTMLElement[] {
  const save = (list: Rule[]): void => void patch({ rules: list });
  const change = (i: number, next: Partial<Rule>): void =>
    save(settings.rules.map((r, n) => (n === i ? { ...r, ...next } : r)));
  const move = (from: number, to: number): void => {
    const list = [...settings.rules];
    list.splice(to, 0, ...list.splice(from, 1));
    save(list);
  };
  const actionSelect = (id: string, value: RuleAction, onchange: (value: RuleAction) => void): HTMLElement =>
    h(
      'select',
      {
        id,
        'aria-label': t('rule_action'),
        onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value as RuleAction),
      },
      (['refresh', 'never'] as const).map((x) =>
        h('option', { value: x, selected: x === value }, t(`rule_${x}`)),
      ),
    );
  const matching = (text: string): string => {
    const pattern = parsePattern(text);
    return pattern ? plural('rule_matches', tabs.filter((x) => matchesPattern(pattern, x.url)).length) : '';
  };
  const intervalInput = (id: string, value: string, handlers: Record<string, unknown>): HTMLElement =>
    h('input', {
      type: 'text',
      id,
      value,
      'aria-label': t('rule_interval'),
      autocomplete: 'off',
      ...handlers,
    });

  const add = (e: Event): void => {
    e.preventDefault();
    const interval = parseInterval(draft.interval);
    draft.error = !parsePattern(draft.pattern)
      ? t('rule_bad')
      : draft.action === 'refresh' && !interval.ok
        ? t(`err_${interval.error}`)
        : '';
    if (draft.error) {
      draw();
      return;
    }
    const rule: Rule = {
      id: crypto.randomUUID(),
      pattern: draft.pattern.trim(),
      action: draft.action,
      intervalSec: interval.ok ? interval.seconds : 300,
      enabled: true,
    };
    draft.pattern = '';
    save([...settings.rules, rule]);
  };

  return [
    h('h2', {}, t('opt_rules')),
    h('p', { class: 'muted' }, t('rules_help')),
    h(
      'form',
      { class: 'rule new', onsubmit: add },
      h('span', {}),
      h('input', {
        type: 'text',
        id: 'new-pattern',
        class: 'pattern',
        value: draft.pattern,
        placeholder: 'example.com',
        'aria-label': t('rule_address'),
        'aria-describedby': 'rule-examples',
        autocomplete: 'off',
        oninput: (e: Event) => {
          draft.pattern = inputValue(e);
          section('new-matches').textContent = matching(draft.pattern);
        },
      }),
      actionSelect('new-action', draft.action, (action) => {
        draft.action = action;
        draw();
      }),
      draft.action === 'refresh'
        ? intervalInput('new-interval', draft.interval, {
            oninput: (e: Event) => (draft.interval = inputValue(e)),
          })
        : h('span', {}),
      h('button', { class: 'button primary' }, t('rule_add')),
      draft.error ? h('p', { class: 'error matches', role: 'alert' }, draft.error) : null,
      h('small', { class: 'matches', id: 'new-matches' }, matching(draft.pattern)),
      h('small', { class: 'matches', id: 'rule-examples' }, t('rules_examples')),
    ),
    settings.rules.length
      ? h(
          'ol',
          { class: 'rules' },
          settings.rules.map((rule, i) =>
            h(
              'li',
              { class: `rule ${rule.enabled ? '' : 'off'}` },
              h('input', {
                type: 'checkbox',
                id: `on-${rule.id}`,
                checked: rule.enabled,
                'aria-label': t('rule_enabled', rule.pattern),
                onchange: (e: Event) => change(i, { enabled: (e.target as HTMLInputElement).checked }),
              }),
              h('input', {
                type: 'text',
                id: `pattern-${rule.id}`,
                class: 'pattern',
                value: rule.pattern,
                'aria-label': t('rule_address'),
                autocomplete: 'off',
                onchange: (e: Event) => {
                  const pattern = inputValue(e).trim();
                  if (parsePattern(pattern)) change(i, { pattern });
                  else {
                    toast(t('rule_bad'));
                    draw();
                  }
                },
              }),
              actionSelect(`action-${rule.id}`, rule.action, (action) => change(i, { action })),
              rule.action === 'refresh'
                ? intervalInput(`interval-${rule.id}`, formatInterval(rule.intervalSec), {
                    onchange: (e: Event) => {
                      const parsed = parseInterval(inputValue(e));
                      if (parsed.ok) change(i, { intervalSec: parsed.seconds });
                      else {
                        toast(t(`err_${parsed.error}`));
                        draw();
                      }
                    },
                  })
                : h('span', {}),
              h(
                'div',
                { class: 'tools' },
                iconButton(`up-${rule.id}`, 'up', t('rule_up', rule.pattern), () => move(i, i - 1), i === 0),
                iconButton(
                  `down-${rule.id}`,
                  'down',
                  t('rule_down', rule.pattern),
                  () => move(i, i + 1),
                  i === settings.rules.length - 1,
                ),
                iconButton(`delete-${rule.id}`, 'trash', t('rule_delete', rule.pattern), () => {
                  const before = settings.rules;
                  void patch(
                    { rules: before.filter((r) => r !== rule) },
                    { text: t('toast_rule_deleted', rule.pattern), undo: () => save(before) },
                  );
                }),
              ),
              h('small', { class: 'matches' }, matching(rule.pattern)),
            ),
          ),
        )
      : h('p', { class: 'muted' }, t('rules_none')),
  ];
}

function saving(): HTMLElement[] {
  const { save } = settings;
  const known = folders.some((f) => f.id === save.parentFolderId);
  return [
    h('h2', {}, t('opt_save')),
    h(
      'div',
      { class: 'field' },
      h('label', { for: 'folder' }, t('opt_folder')),
      h(
        'select',
        {
          id: 'folder',
          onchange: (e: Event) => void patch({ save: { parentFolderId: inputValue(e) || null } }),
        },
        h('option', { value: '', selected: !known }, t('opt_folder_default')),
        folders.map((f) => h('option', { value: f.id, selected: f.id === save.parentFolderId }, f.label)),
      ),
    ),
    checkbox(
      'save-pinned',
      t('skip_pinned'),
      save.skipPinned,
      (skipPinned) => void patch({ save: { skipPinned } }),
      t('opt_save_pinned_help'),
    ),
    checkbox(
      'save-clean',
      t('clean_links'),
      save.cleanLinks,
      (cleanLinks) => void patch({ save: { cleanLinks } }),
    ),
    checkbox(
      'save-close',
      t('close_after'),
      save.closeAfter,
      (closeAfter) => void patch({ save: { closeAfter } }),
      t('opt_close_help'),
    ),
  ];
}

function cleaning(): HTMLElement[] {
  const lines = (
    id: 'extraParams' | 'leaveAlone',
    label: MessageKey,
    help: MessageKey,
    placeholder: string,
  ): HTMLElement =>
    h(
      'div',
      { class: 'field' },
      h('label', { for: id }, t(label)),
      h('textarea', {
        id,
        value: settings.cleaning[id].join('\n'),
        placeholder,
        spellcheck: 'false',
        'aria-describedby': `${id}-help`,
        onchange: (e: Event) => {
          const wanted = inputValue(e)
            .split('\n')
            .map((x) => x.trim())
            .filter(Boolean);
          void patch({ cleaning: { [id]: wanted } }).then(() => {
            const ignored = wanted.filter((x) => !settings.cleaning[id].includes(x));
            if (ignored.length) toast(t('ignored_lines', ignored.join(', ')));
          });
        },
      }),
      h('small', { id: `${id}-help` }, t(help)),
    );
  return [
    h('h2', {}, t('opt_clean')),
    h('p', { class: 'muted' }, t('opt_clean_help')),
    checkbox(
      'clean-auto',
      t('opt_auto'),
      settings.cleaning.auto,
      (value) => void setAuto(value),
      t('opt_auto_help'),
    ),
    h(
      'div',
      { class: 'field' },
      h('label', { for: 'try' }, t('opt_try')),
      h('input', {
        type: 'text',
        id: 'try',
        value: tried,
        placeholder: t('opt_try_placeholder'),
        autocomplete: 'off',
        spellcheck: 'false',
        oninput: (e: Event) => {
          tried = inputValue(e).trim();
          section('try-result').replaceChildren(...tryResult());
        },
      }),
      h('div', { id: 'try-result', 'aria-live': 'polite' }, tryResult()),
    ),
    builtIn(),
    lines('extraParams', 'opt_extra', 'opt_extra_help', 'ref\npromo_*'),
    lines('leaveAlone', 'opt_leave', 'opt_leave_help', 'example.com'),
  ];
}

/** The tracker list itself, so that it can't say something else than what is removed. */
function builtIn(): HTMLElement {
  const names = (params: readonly string[]): HTMLElement =>
    h(
      'ul',
      { class: 'names' },
      params.map((name) => h('li', {}, h('code', {}, name))),
    );
  const all = [...GLOBAL_PARAMS, ...SITE_TRACKERS.flatMap((s) => s.params)];
  const kept = [...new Set(all)].filter((name) => SITE_MARKERS.has(name.toLowerCase()));
  return h(
    'details',
    {
      class: 'built-in',
      open: builtInOpen,
      ontoggle: (e: Event) => (builtInOpen = (e.target as HTMLDetailsElement).open),
    },
    h('summary', { id: 'built-in' }, t('opt_builtin')),
    h(
      'div',
      { class: 'group' },
      h('small', {}, t('opt_builtin_help')),
      h('h3', {}, t('opt_builtin_everywhere')),
      names(GLOBAL_PARAMS),
      h('h3', {}, t('opt_builtin_sites')),
      h(
        'dl',
        {},
        SITE_TRACKERS.flatMap((s) => [
          h('dt', {}, s.shown.join(', ')),
          h('dd', {}, names(s.lastPart ? [...s.params, `/${s.lastPart}*`] : s.params)),
        ]),
      ),
      h('small', {}, t('opt_builtin_kept', kept.join(', '))),
    ),
  );
}

async function setAuto(auto: boolean): Promise<void> {
  // Must be the first thing after the click, or the browser refuses to ask.
  if (auto && !(await requestPageAccess('cleaning'))) {
    toast(t('guard_denied'));
    draw();
    return;
  }
  await patch({ cleaning: { auto } });
}

function cleanedLinks(): (HTMLElement | null)[] {
  const { history } = cleaned;
  const time = new Intl.DateTimeFormat(chrome.i18n.getUILanguage(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const copy = async (url: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
      toast(plural('toast_copied', 1));
    } catch (error) {
      toast(t('toast_failed', String(error)));
    }
  };
  return [
    h('h2', {}, t('opt_cleaned')),
    h(
      'p',
      { id: 'cleaned-totals' },
      plural('cleaned_links', cleaned.links),
      ' · ',
      plural('cleaned_trackers', cleaned.trackers),
    ),
    checkbox(
      'clean-history',
      t('opt_history'),
      settings.cleaning.history,
      (on) => void patch({ cleaning: { history: on } }),
      t('opt_history_help'),
    ),
    history.length
      ? h(
          'ol',
          { class: 'cleaned', 'data-scroll': 'cleaned' },
          history.map((l, i) =>
            h(
              'li',
              {},
              h(
                'div',
                {},
                h('code', {}, l.to),
                h('small', {}, `${time.format(l.at)} · ${t('opt_try_removed', l.removed.join(', '))}`),
              ),
              h(
                'button',
                {
                  type: 'button',
                  class: 'link',
                  id: `cleaned-copy-${i}`,
                  'aria-label': t('cleaned_copy_named', l.to),
                  onclick: () => void copy(l.to),
                },
                t('cleaned_copy'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  class: 'link',
                  id: `cleaned-original-${i}`,
                  title: l.from,
                  'aria-label': t('cleaned_original_named', l.from),
                  onclick: () => void copy(l.from),
                },
                t('cleaned_original'),
              ),
            ),
          ),
        )
      : settings.cleaning.history
        ? h('p', { class: 'muted' }, t('cleaned_none'))
        : null,
    cleaned.links
      ? h(
          'div',
          {},
          h(
            'button',
            {
              type: 'button',
              class: 'button',
              id: 'cleaned-clear',
              onclick: () => void call('clearCleaned', {}).then(load),
            },
            t('cleaned_clear'),
          ),
        )
      : null,
  ];
}

function tryResult(): HTMLElement[] {
  if (!tried) return [];
  if (!/^https?:\/\/[^/]/i.test(tried)) return [h('p', { class: 'error' }, t('opt_try_bad'))];
  const { url, removed } = cleanUrl(tried, settings.cleaning);
  return [
    h(
      'div',
      { class: 'result' },
      h('code', {}, url),
      h(
        'p',
        {},
        h('small', {}, removed.length ? t('opt_try_removed', removed.join(', ')) : t('opt_try_clean')),
      ),
    ),
  ];
}

function keys(): (HTMLElement | null)[] {
  const page = /\bEdg\//.test(navigator.userAgent)
    ? 'edge://extensions/shortcuts'
    : 'chrome://extensions/shortcuts';
  return [
    h('h2', {}, t('opt_keys')),
    h(
      'dl',
      { class: 'keys' },
      shortcuts.flatMap((c) => [
        h('dt', {}, c.name === '_execute_action' ? t('command_open') : (c.description ?? '')),
        h('dd', {}, c.shortcut ? h('kbd', {}, c.shortcut) : h('span', { class: 'muted' }, t('keys_none'))),
      ]),
    ),
    isFirefox
      ? h('p', { class: 'muted' }, t('keys_help_firefox'))
      : h(
          'div',
          {},
          h(
            'button',
            { type: 'button', class: 'button', onclick: () => void chrome.tabs.create({ url: page }) },
            t('keys_change'),
          ),
        ),
  ];
}

function backup(): HTMLElement[] {
  const file = h('input', {
    type: 'file',
    accept: 'application/json,.json',
    hidden: true,
    onchange: async () => {
      const text = await file.files?.[0]?.text();
      if (text === undefined) return;
      const result = await call('importSettings', { text }).catch(() => ({ ok: false }));
      await load();
      toast(t(result.ok ? 'import_ok' : 'import_bad'));
    },
  });
  const download = (): void => {
    const url = URL.createObjectURL(new Blob([exportSettings(settings)], { type: 'application/json' }));
    h('a', { href: url, download: 'tab-tender-settings.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const reset = h('button', { type: 'button', class: 'button danger', id: 'reset' }, t('reset'));
  let armed = false;
  reset.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      reset.textContent = t('reset_confirm');
      setTimeout(() => {
        armed = false;
        reset.textContent = t('reset');
      }, 4000);
      return;
    }
    void call('resetSettings', {})
      .then(load)
      .then(() => toast(t('reset_ok')));
  });
  return [
    h('h2', {}, t('opt_backup')),
    h('p', { class: 'muted' }, t('backup_help')),
    h(
      'div',
      { class: 'row' },
      h('button', { type: 'button', class: 'button', id: 'export', onclick: download }, t('export')),
      h(
        'button',
        { type: 'button', class: 'button', id: 'import', onclick: () => file.click() },
        t('import'),
      ),
      reset,
      file,
    ),
  ];
}

function markCurrentSection(): void {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('nav a')];
  const tops = links.map((a) => section(a.hash.slice(1)).getBoundingClientRect().top);
  const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
  const i = atEnd
    ? links.length - 1
    : Math.max(
        0,
        tops.findLastIndex((top) => top < innerHeight / 3),
      );
  links.forEach((a, n) =>
    n === i ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'),
  );
}

localizePage('opt_title');
void load().then(() => {
  // The sections were empty when the browser first tried to jump to the anchor.
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
  markCurrentSection();
  addEventListener('scroll', markCurrentSection, { passive: true });
  // The popup can change settings too. Don't redraw over something being typed.
  chrome.storage.onChanged.addListener((changes) => {
    if (changes['settings'] && !document.hasFocus()) void load();
    if (changes['cleaned'])
      void readCleaned().then((now) => {
        cleaned = now;
        render(section('cleaned'), cleanedLinks());
      });
  });
});
