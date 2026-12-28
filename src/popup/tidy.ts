import { findDuplicates } from '../core/duplicates.ts';
import { findLinks, formatLinks, type LinkFormat } from '../core/links.ts';
import { loopingSite } from '../core/loop-guard.ts';
import { isWebPage } from '../core/schedule.ts';
import { cleanUrl } from '../core/url-clean.ts';
import { matchesUrl, sitePattern } from '../core/url-match.ts';
import { plural, t } from '../shared/i18n.ts';
import { favicon, h, segmented, toast } from '../ui/dom.ts';
import type { View } from './popup.ts';

type From = 'tab' | 'window';
const ui = { from: 'tab' as From, format: 'text' as LinkFormat, pasted: '' };

export function tidyPanel(view: View): (HTMLElement | null)[] {
  return [automatic(view), duplicates(view), copy(view), paste(view)];
}

function duplicates(view: View): HTMLElement {
  const timed = new Set(view.state.timers.filter((x) => !x.stopped).map((x) => x.tabId));
  const groups = findDuplicates(view.tabs, view.settings.cleaning, timed);
  const extra = groups.flatMap((g) => g.close.map((x) => x.id));
  const close = async (tabIds: number[]): Promise<void> => {
    const done = await view.ask('closeTabs', { tabIds });
    if (!done) return;
    const kept = done.kept ? ` ${plural('toast_kept', done.kept)}` : '';
    if (done.closed) view.offerUndo(`${plural('toast_closed', done.closed)}.${kept}`);
    else toast(kept.trim());
  };
  return h(
    'section',
    { class: 'stack' },
    h('h2', {}, t('dups')),
    groups.length
      ? [
          h(
            'ul',
            { class: 'rows box', 'data-scroll': 'dups' },
            groups.map(({ keep, close: copies }) =>
              h(
                'li',
                {},
                favicon(keep.url, keep.favIconUrl),
                h(
                  'div',
                  { class: 'grow' },
                  h('span', { class: 'title clip', title: keep.url }, keep.title || keep.url),
                  copies.map((x) => h('small', { class: 'clip', title: x.url }, t('dups_closes', x.url))),
                ),
              ),
            ),
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'button primary wide',
              id: 'close-dups',
              onclick: () => void close(extra),
            },
            plural('dups_close', extra.length),
          ),
          h('small', {}, t('dups_note')),
        ]
      : h('p', { class: 'empty' }, t('dups_none')),
  );
}

function copy(view: View): HTMLElement {
  const tabs = (
    ui.from === 'tab'
      ? view.current
        ? [view.current]
        : []
      : view.tabs.filter((x) => x.windowId === view.windowId)
  ).filter((x) => isWebPage(x.url));
  const run = async (): Promise<void> => {
    const at = Date.now();
    const links = tabs.map((x) => {
      const { url: to, removed } = cleanUrl(x.url, view.settings.cleaning);
      return { at, from: x.url, to, removed, title: x.title };
    });
    try {
      const text = links.map((l) => ({ title: l.title, url: l.to }));
      await navigator.clipboard.writeText(formatLinks(text, ui.format));
      toast(plural('toast_copied', links.length));
      await view.ask('noteCleaned', {
        links: links.map(({ at, from, to, removed }) => ({ at, from, to, removed })),
      });
    } catch (error) {
      toast(t('toast_failed', String(error)));
    }
  };
  return h(
    'section',
    { class: 'stack' },
    h('h2', {}, t('copy_title')),
    segmented<From>(
      'copy-from',
      t('save_from'),
      [
        ['tab', t('scope_tab')],
        ['window', t('scope_window')],
      ],
      ui.from,
      (from) => {
        ui.from = from;
        view.redraw();
      },
    ),
    segmented<LinkFormat>(
      'copy-format',
      t('copy_format'),
      [
        ['text', t('format_text')],
        ['markdown', t('format_markdown')],
      ],
      ui.format,
      (format) => {
        ui.format = format;
        view.redraw();
      },
    ),
    h(
      'button',
      { type: 'button', class: 'button wide', id: 'copy', disabled: !tabs.length, onclick: () => void run() },
      plural('copy_button', tabs.length),
    ),
  );
}

/** With cleaning while browsing on: the way out for a site that doesn't take it well. */
function automatic(view: View): HTMLElement | null {
  const { auto, leaveAlone } = view.settings.cleaning;
  const url = view.current?.url ?? '';
  const site = sitePattern(url);
  if (!auto || !isWebPage(url) || !site) return null;
  const change = async (next: string[], done: string): Promise<void> => {
    const ok = await view.ask('patchSettings', { patch: { cleaning: { leaveAlone: next } } });
    if (!ok) return;
    toast(done, {
      label: t('undo'),
      run: () => void view.ask('patchSettings', { patch: { cleaning: { leaveAlone } } }),
    });
  };
  const left = leaveAlone.filter((p) => matchesUrl(p, url));
  const looping = loopingSite(view.looping, url);
  const cleanAgain = async (): Promise<void> => {
    if (await view.ask('cleanAgain', { site: looping! })) toast(t('toast_cleaned_again', looping!));
  };
  if (looping && !left.length) {
    return h(
      'div',
      { class: 'banner' },
      h('span', {}, t('auto_looping')),
      h(
        'button',
        { type: 'button', class: 'link', id: 'auto-site', onclick: () => void cleanAgain() },
        t('auto_resume'),
      ),
    );
  }
  return h(
    'div',
    { class: 'banner' },
    h('span', {}, t(left.length ? 'auto_left' : 'auto_on')),
    h(
      'button',
      {
        type: 'button',
        class: 'link',
        id: 'auto-site',
        onclick: () =>
          void (left.length
            ? change(
                leaveAlone.filter((p) => !left.includes(p)),
                t('toast_cleaned_again', site),
              )
            : change([...leaveAlone, site], t('toast_left_alone', site))),
      },
      t(left.length ? 'auto_resume' : 'auto_leave'),
    ),
  );
}

function paste(view: View): HTMLElement {
  const result = h('div', { class: 'stack', id: 'paste-result', 'aria-live': 'polite' });
  const show = (): void => {
    const at = Date.now();
    const links = findLinks(ui.pasted).map((from) => {
      const { url: to, removed } = cleanUrl(from, view.settings.cleaning);
      return { at, from, to, removed };
    });
    const trackers = links.reduce((n, l) => n + l.removed.length, 0);
    const run = async (): Promise<void> => {
      try {
        await navigator.clipboard.writeText(links.map((l) => l.to).join('\n'));
        toast(plural('toast_copied', links.length));
        await view.ask('noteCleaned', { links });
      } catch (error) {
        toast(t('toast_failed', String(error)));
      }
    };
    result.replaceChildren(
      ...(links.length
        ? [
            h(
              'ul',
              { class: 'rows box pasted', 'data-scroll': 'pasted' },
              links.map((l) => h('li', {}, h('span', { class: 'grow clip', title: l.to }, l.to))),
            ),
            h('small', {}, trackers ? plural('trackers', trackers) : t('opt_try_clean')),
            h(
              'button',
              { type: 'button', class: 'button wide', id: 'paste-copy', onclick: () => void run() },
              plural('copy_button', links.length),
            ),
          ]
        : ui.pasted.trim()
          ? [h('p', { class: 'error' }, t('paste_none'))]
          : []),
    );
  };
  show();
  return h(
    'section',
    { class: 'stack' },
    h('h2', {}, h('label', { for: 'paste' }, t('paste_title'))),
    h('textarea', {
      id: 'paste',
      rows: 2,
      value: ui.pasted,
      placeholder: t('paste_placeholder'),
      spellcheck: 'false',
      oninput: (e: Event) => {
        ui.pasted = (e.target as HTMLTextAreaElement).value;
        show();
      },
    }),
    result,
  );
}
