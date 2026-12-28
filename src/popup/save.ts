import { folderName, planSave, type SaveEntry, type SkipReason } from '../core/save-plan.ts';
import type { TabInfo } from '../core/types.ts';
import { plural, t } from '../shared/i18n.ts';
import { call, type SavedSet } from '../shared/messages.ts';
import { checkbox, favicon, h, iconButton, segmented, toast } from '../ui/dom.ts';
import type { View } from './popup.ts';

type From = 'window' | 'all';
/** Opening this many tabs at once is worth a second click. */
const CONFIRM_ABOVE = 20;

const ui = {
  from: 'window' as From,
  name: '',
  unticked: new Set<number>(),
  sets: null as SavedSet[] | null,
  folder: null as string | null,
  confirming: '',
  opening: '',
  busy: false,
};
const defaultName = folderName(new Date());

export function savePanel(view: View): (HTMLElement | null)[] {
  if (!ui.sets) void loadSets(view);
  const tabs = view.tabs.filter((x) => ui.from === 'all' || x.windowId === view.windowId);
  const plan = planSave(tabs, { ...view.settings.save, unticked: [...ui.unticked] }, view.settings.cleaning);
  const count = plan.entries.length;
  const patch = (save: Partial<View['settings']['save']>): void =>
    void view.ask('patchSettings', { patch: { save } });

  const save = async (e: Event): Promise<void> => {
    e.preventDefault();
    if (ui.busy) return;
    ui.busy = true;
    view.redraw();
    const done = await view.ask('save', {
      scope: ui.from === 'all' ? null : view.windowId,
      name: ui.name.trim() || defaultName,
      unticked: [...ui.unticked],
    });
    ui.busy = false;
    if (done) {
      ui.name = '';
      ui.unticked.clear();
      await loadSets(view);
      if (done.saved) view.offerUndo(plural('toast_saved', done.saved, done.folder));
      else toast(t('save_nothing'));
    }
    view.redraw();
  };

  return [
    h(
      'form',
      { class: 'stack', onsubmit: (e: Event) => void save(e) },
      segmented<From>(
        'from',
        t('save_from'),
        [
          ['window', t('scope_window')],
          ['all', t('scope_all')],
        ],
        ui.from,
        (from) => {
          ui.from = from;
          view.redraw();
        },
      ),
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'set-name' }, t('save_name')),
        h('input', {
          type: 'text',
          id: 'set-name',
          value: ui.name,
          placeholder: defaultName,
          autocomplete: 'off',
          maxlength: 200,
          oninput: (e: Event) => {
            ui.name = (e.target as HTMLInputElement).value;
          },
        }),
        h(
          'small',
          {},
          `${t('save_in')} “${ui.folder ?? t('default_folder')}”. `,
          h(
            'button',
            { type: 'button', class: 'link', id: 'change-folder', onclick: () => openSettings('saving') },
            t('change'),
          ),
        ),
      ),
      h(
        'div',
        { class: 'stack' },
        checkbox('save-pinned', t('skip_pinned'), view.settings.save.skipPinned, (skipPinned) =>
          patch({ skipPinned }),
        ),
        checkbox('save-clean', t('clean_links'), view.settings.save.cleanLinks, (cleanLinks) =>
          patch({ cleanLinks }),
        ),
        checkbox('save-close', t('close_after'), view.settings.save.closeAfter, (closeAfter) =>
          patch({ closeAfter }),
        ),
      ),
      preview(view, tabs, plan.entries, new Map(plan.skipped.map((s) => [s.tabId, s.reason]))),
      h(
        'button',
        { class: 'button primary wide', id: 'save', disabled: !count || ui.busy },
        count ? plural('save_button', count) : t('save_nothing'),
      ),
    ),
    sets(view),
  ];
}

function preview(
  view: View,
  tabs: readonly TabInfo[],
  entries: readonly SaveEntry[],
  skipped: ReadonlyMap<number, SkipReason>,
): HTMLElement {
  const byTab = new Map(entries.map((e) => [e.tabId, e]));
  return h(
    'ul',
    { class: 'rows box', 'data-scroll': 'preview', 'aria-label': t('preview') },
    tabs.map((tab) => {
      const entry = byTab.get(tab.id);
      const reason = skipped.get(tab.id);
      const name = tab.title || tab.url;
      const id = `keep-${tab.id}`;
      const canChoose = !reason || reason === 'unticked';
      return h(
        'li',
        { class: entry ? '' : 'off' },
        h('input', {
          type: 'checkbox',
          id,
          checked: !!entry,
          disabled: !canChoose,
          'aria-label': t('include', name),
          onchange: (e: Event) => {
            if ((e.target as HTMLInputElement).checked) ui.unticked.delete(tab.id);
            else ui.unticked.add(tab.id);
            view.redraw();
          },
        }),
        favicon(tab.url, tab.favIconUrl),
        h(
          'label',
          { class: 'grow', for: id, title: entry?.url ?? tab.url },
          h('span', { class: 'title clip' }, name),
          reason
            ? h('small', {}, t(`skip_reason_${reason}`))
            : entry?.removed.length
              ? h(
                  'small',
                  { class: 'tag clip', title: entry.removed.join(', ') },
                  plural('trackers', entry.removed.length),
                )
              : null,
        ),
      );
    }),
  );
}

async function loadSets(view: View): Promise<void> {
  ui.sets = [];
  try {
    const { parentFolderId } = view.settings.save;
    const [sets, folder] = await Promise.all([
      call('listSets', {}),
      parentFolderId ? chrome.bookmarks.get(parentFolderId).catch(() => []) : [],
    ]);
    ui.sets = sets;
    ui.folder = folder[0]?.title ?? null;
  } catch (error) {
    console.error('[tab-tender]', error);
  }
  view.redraw();
}

function sets(view: View): HTMLElement {
  const open = async (set: SavedSet, newWindow: boolean): Promise<void> => {
    if (set.count > CONFIRM_ABOVE && ui.confirming !== `${set.id}:${newWindow}`) {
      ui.confirming = `${set.id}:${newWindow}`;
      view.redraw();
      document.getElementById(`confirm-${set.id}`)?.focus();
      return;
    }
    ui.confirming = '';
    ui.opening = set.id;
    view.redraw();
    const done = await view.ask('openSet', { id: set.id, newWindow, windowId: view.windowId });
    ui.opening = '';
    view.redraw();
    if (done)
      toast(
        done.failed
          ? t('toast_opened_partly', done.opened, done.failed)
          : plural('toast_opened', done.opened),
      );
  };
  const list = ui.sets ?? [];
  return h(
    'section',
    {},
    h('div', { class: 'section-head' }, h('h2', {}, t('sets'))),
    list.length
      ? h(
          'ul',
          { class: 'rows' },
          list.map((set) => {
            const [askedId, asked] = ui.confirming.split(':');
            return h(
              'li',
              {},
              h(
                'div',
                { class: 'grow' },
                h('span', { class: 'title clip', title: set.title }, set.title),
                h('small', {}, plural('n_tabs', set.count)),
              ),
              ui.opening === set.id
                ? h('span', { class: 'muted' }, t('opening'))
                : askedId === set.id
                  ? h(
                      'button',
                      {
                        type: 'button',
                        class: 'button',
                        id: `confirm-${set.id}`,
                        onclick: () => void open(set, asked === 'true'),
                      },
                      t('open_confirm', set.count),
                    )
                  : [
                      iconButton(
                        `here-${set.id}`,
                        'open',
                        `${t('open_here')}: ${set.title}`,
                        () => void open(set, false),
                      ),
                      iconButton(
                        `new-${set.id}`,
                        'window',
                        `${t('open_new')}: ${set.title}`,
                        () => void open(set, true),
                      ),
                    ],
            );
          }),
        )
      : h('p', { class: 'empty' }, t('sets_none')),
  );
}

export function openSettings(section: string): void {
  void chrome.tabs
    .create({ url: chrome.runtime.getURL(`options.html#${section}`) })
    .then(() => window.close());
}
