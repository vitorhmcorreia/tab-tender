import { findDuplicates } from '../core/duplicates.ts';
import { formatLinks, type LinkFormat } from '../core/links.ts';
import { isWebPage } from '../core/schedule.ts';
import { cleanUrl } from '../core/url-clean.ts';
import { plural, t } from '../shared/i18n.ts';
import { favicon, h, segmented, toast } from '../ui/dom.ts';
import type { View } from './popup.ts';

type From = 'tab' | 'window';
const ui = { from: 'tab' as From, format: 'text' as LinkFormat };

export function tidyPanel(view: View): (HTMLElement | null)[] {
  return [duplicates(view), copy(view)];
}

function duplicates(view: View): HTMLElement {
  const groups = findDuplicates(view.tabs, view.settings.cleaning);
  const extra = groups.flatMap((g) => g.close.map((x) => x.id));
  const close = async (tabIds: number[]): Promise<void> => {
    const done = await view.ask('closeTabs', { tabIds });
    if (done) view.offerUndo(plural('toast_closed', done.closed));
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
                  h('small', {}, plural('dups_copies', copies.length)),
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
    const links = tabs.map((x) => ({ title: x.title, url: cleanUrl(x.url, view.settings.cleaning).url }));
    try {
      await navigator.clipboard.writeText(formatLinks(links, ui.format));
      toast(plural('toast_copied', links.length));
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
