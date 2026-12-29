import { folderName, planSave } from '../core/save-plan.ts';
import { AUDIO_QUIET_MS, isWebPage } from '../core/schedule.ts';
import type { Settings, TabInfo } from '../core/types.ts';
import type { SavedSet, SaveRequest, SaveResult } from '../shared/messages.ts';
import { queryTabs, readSettings, readUndo, type UndoRecord } from '../shared/storage.ts';
import { readTabFact, updateSettings } from './store.ts';
import { closeTabs, openTabs, reopenTabs } from './tabs.ts';
import { askPage } from './typing.ts';

type Node = chrome.bookmarks.BookmarkTreeNode;

export const DEFAULT_FOLDER = 'Tab Tender';

/** One at a time: two quick saves must not both create the folder, or mix up their undo. */
let queue: Promise<unknown> = Promise.resolve();
const inTurn =
  <A extends unknown[], R>(work: (...args: A) => Promise<R>) =>
  (...args: A): Promise<R> => {
    const run = queue.then(() => work(...args));
    queue = run.catch(() => undefined);
    return run;
  };
export const save = inTurn(saveNow);
export const closeWithUndo = inTurn(closeNow);
export const undo = inTurn(undoNow);

const getNode = (id: string): Promise<Node | null> =>
  chrome.bookmarks.get(id).then(
    ([node]) => node ?? null,
    () => null,
  );

/**
 * The folder that receives saved sets, found by id. A folder is only ever looked up by
 * name to recognise our own default one, and only in the place we would create it.
 */
async function parentFolder(create: true): Promise<Node>;
async function parentFolder(create: false): Promise<Node | null>;
async function parentFolder(create: boolean): Promise<Node | null> {
  const { save } = await readSettings();
  const chosen = save.parentFolderId ? await getNode(save.parentFolderId) : null;
  if (chosen && !chosen.url) return chosen;

  const [root] = await chrome.bookmarks.getTree();
  const other = root?.children?.find(
    (n) => n.folderType === 'other' || n.id === '2' || n.id === 'unfiled_____',
  );
  const existing = other?.children?.find((n) => !n.url && n.title === DEFAULT_FOLDER);
  if (!existing && !create) return null;
  const folder =
    existing ??
    (await chrome.bookmarks.create({
      title: DEFAULT_FOLDER,
      ...(other ? { parentId: other.id } : {}),
    }));
  if (create) {
    await updateSettings((s) => ({ ...s, save: { ...s.save, parentFolderId: folder.id } }));
  }
  return folder;
}

async function saveNow(request: SaveRequest): Promise<SaveResult> {
  const settings = await readSettings();
  const tabs = await queryTabs(request.scope === null ? {} : { windowId: request.scope });
  const title = request.name.trim() || folderName(new Date());
  const options = { ...settings.save, unticked: request.unticked };
  const nothing = { saved: 0, closed: 0, kept: 0, present: 0, folder: title };
  if (!planSave(tabs, options, settings.cleaning).entries.length) return nothing;

  const parent = await parentFolder(true);
  const siblings = await chrome.bookmarks.getChildren(parent.id);
  const existing = siblings.find((n) => !n.url && n.title === title);
  const present = existing ? await chrome.bookmarks.getChildren(existing.id) : [];
  const plan = planSave(
    tabs,
    { ...options, existing: present.flatMap((n) => n.url ?? []) },
    settings.cleaning,
  );

  const folder = existing ?? (await chrome.bookmarks.create({ parentId: parent.id, title }));
  const bookmarkIds: string[] = [];
  try {
    for (const { title, url } of plan.entries) {
      bookmarkIds.push((await chrome.bookmarks.create({ parentId: folder.id, title, url })).id);
    }
  } catch (error) {
    await removeSaved(bookmarkIds, existing ? null : folder.id);
    throw error;
  }

  // A second copy of a saved page counts as saved. Pinned tabs always stay open.
  const twins = plan.skipped.filter((s) => s.reason === 'duplicate').map((s) => s.tabId);
  const done = new Set([...plan.entries.map((e) => e.tabId), ...twins]);
  const { free, kept } = settings.save.closeAfter
    ? await spareBusy(
        tabs.filter((t) => done.has(t.id) && !t.pinned),
        settings,
      )
    : { free: [], kept: 0 };
  const closed = await closeTabs(free);
  // If nothing happened, the previous action can still be undone.
  if (bookmarkIds.length || closed.length) {
    await rememberUndo({
      kind: 'save',
      count: bookmarkIds.length,
      folderId: existing ? null : folder.id,
      bookmarkIds,
      closed,
    });
  }
  return { saved: bookmarkIds.length, closed: closed.length, kept, present: twins.length, folder: title };
}

/**
 * Undo brings back a page, but not a call or a half-written text. Such tabs stay open, and
 * so does one that doesn't answer, because it may hold text nobody knows about.
 */
async function spareBusy(
  tabs: readonly TabInfo[],
  settings: Settings,
): Promise<{ free: TabInfo[]; kept: number }> {
  const busy = await Promise.all(
    tabs.map(async (tab) => {
      const heard = await readTabFact('audible', tab.id);
      if (tab.audible || (typeof heard === 'number' && Date.now() - heard < AUDIO_QUIET_MS)) return true;
      if (!settings.guards.typing || tab.discarded) return false;
      const page = await askPage(tab.id);
      return page.typing || page.video || page.silent;
    }),
  );
  const free = tabs.filter((_, i) => !busy[i]);
  return { free, kept: tabs.length - free.length };
}

async function closeNow(tabIds: readonly number[]): Promise<{ closed: number; kept: number }> {
  const wanted = new Set(tabIds);
  const tabs = (await queryTabs({})).filter((t) => wanted.has(t.id));
  const { free, kept } = await spareBusy(tabs, await readSettings());
  const closed = await closeTabs(free);
  if (closed.length) {
    await rememberUndo({ kind: 'close', count: closed.length, folderId: null, bookmarkIds: [], closed });
  }
  return { closed: closed.length, kept };
}

const rememberUndo = (record: Omit<UndoRecord, 'at'>): Promise<void> =>
  chrome.storage.session.set({ undo: { ...record, at: Date.now() } satisfies UndoRecord });

async function undoNow(): Promise<number> {
  const record = await readUndo();
  if (!record) return 0;
  await chrome.storage.session.remove('undo');
  await removeSaved(record.bookmarkIds, record.folderId);
  const reopened = await reopenTabs(record.closed);
  return record.kind === 'save' ? record.count : reopened;
}

/** Removes only what we created; a folder the user has since added to is left alone. */
async function removeSaved(bookmarkIds: readonly string[], folderId: string | null): Promise<void> {
  for (const id of bookmarkIds) await chrome.bookmarks.remove(id).catch(() => undefined);
  // `remove` refuses a folder that is not empty, which is exactly what we want.
  if (folderId) await chrome.bookmarks.remove(folderId).catch(() => undefined);
}

export async function listSets(): Promise<{ folder: string | null; sets: SavedSet[] }> {
  const parent = await parentFolder(false);
  if (!parent) return { folder: null, sets: [] };
  const [tree] = await chrome.bookmarks.getSubTree(parent.id);
  const sets = (tree?.children ?? [])
    .filter((n) => !n.url)
    .map((n) => ({
      id: n.id,
      title: n.title,
      count: (n.children ?? []).filter((c) => c.url && isWebPage(c.url)).length,
      dateAdded: n.dateAdded ?? 0,
    }))
    .filter((s) => s.count > 0)
    .sort((a, b) => b.dateAdded - a.dateAdded);
  return { folder: parent.title, sets };
}

export async function openSet(
  id: string,
  target: { newWindow: boolean; windowId: number },
): Promise<{ opened: number; failed: number }> {
  const pages = (await chrome.bookmarks.getChildren(id)).flatMap((n) =>
    n.url && isWebPage(n.url) ? [{ url: n.url, title: n.title }] : [],
  );
  return openTabs(pages, target);
}
