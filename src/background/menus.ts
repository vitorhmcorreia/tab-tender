import { formatInterval } from '../core/interval.ts';
import { isFirefox, t } from '../shared/i18n.ts';
import { readSettings } from '../shared/storage.ts';
import { copyLink, openLink, neverRefreshSite, saveWindow, startTimer, stopTimer } from './actions.ts';

const EVERY = 'every:';
let building: Promise<void> = Promise.resolve();

/** Rebuilt as a whole: the presets are part of it, and ids left over would clash. */
export function buildMenus(): Promise<void> {
  building = building.then(build, build);
  return building;
}

async function build(): Promise<void> {
  const { refresh } = await readSettings();
  await chrome.contextMenus.removeAll();
  // Only Firefox lets extensions add to the menu of the tab strip.
  const page = (isFirefox
    ? ['page', 'tab']
    : ['page']) as unknown as chrome.contextMenus.CreateProperties['contexts'];
  const add = (props: chrome.contextMenus.CreateProperties): void => {
    chrome.contextMenus.create({ contexts: page, ...props }, () => void chrome.runtime.lastError);
  };
  add({ id: 'every', title: t('menu_every') });
  for (const sec of refresh.presetsSec) {
    add({ id: `${EVERY}${sec}`, parentId: 'every', title: formatInterval(sec) });
  }
  add({ id: 'stop', title: t('menu_stop') });
  add({ id: 'never', title: t('menu_never') });
  add({ id: 'line', type: 'separator' });
  add({ id: 'save', title: t('menu_save') });
  add({ id: 'copy-page', title: t('menu_copy_page') });
  add({ id: 'open-link', title: t('menu_open_link'), contexts: ['link'] });
  add({ id: 'copy-link', title: t('menu_copy_link'), contexts: ['link'] });
}

export async function onMenuClick(
  info: chrome.contextMenus.OnClickData,
  tab?: chrome.tabs.Tab,
): Promise<void> {
  if (tab?.id === undefined) return;
  const id = String(info.menuItemId);
  if (id.startsWith(EVERY)) await startTimer(tab, Number(id.slice(EVERY.length)));
  else if (id === 'stop') await stopTimer(tab);
  else if (id === 'never') await neverRefreshSite(tab);
  else if (id === 'save') await saveWindow(tab);
  else if (id === 'copy-page') await copyLink(tab, tab.url);
  else if (id === 'open-link') await openLink(tab, info.linkUrl);
  else if (id === 'copy-link') await copyLink(tab, info.linkUrl);
}
