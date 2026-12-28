import { folderName, planSave } from '../core/save-plan.ts';
import { isWebPage } from '../core/schedule.ts';
import type { SavedSet, SaveRequest } from '../shared/messages.ts';
import { queryTabs, readSettings, readUndo, type UndoRecord } from '../shared/storage.ts';
import { updateSettings } from './store.ts';
import { closeTabs, openTabs, reopenTabs } from './tabs.ts';

type Node = chrome.bookmarks.BookmarkTreeNode;

export const DEFAULT_FOLDER = 'Tab Tender';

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

export async function save(request: SaveRequest): Promise<{ saved: number; closed: number; folder: string }> {
  const settings = await readSettings();
  const tabs = await queryTabs(request.scope === null ? {} : { windowId: request.scope });
  const title = request.name.trim() || folderName(new Date());
  const options = { ...settings.save, unticked: request.unticked };
  if (!planSave(tabs, options, settings.cleaning).entries.length)
    return { saved: 0, closed: 0, folder: title };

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
  const done = new Set([
    ...plan.entries.map((e) => e.tabId),
    ...plan.skipped.filter((s) => s.reason === 'duplicate').map((s) => s.tabId),
  ]);
  const closed = settings.save.closeAfter
    ? await closeTabs(tabs.filter((t) => done.has(t.id) && !t.pinned))
    : [];
  await rememberUndo({
    kind: 'save',
    count: bookmarkIds.length,
    folderId: existing ? null : folder.id,
    bookmarkIds,
    closed,
  });
  return { saved: bookmarkIds.length, closed: closed.length, folder: title };
}

export async function closeWithUndo(tabIds: readonly number[]): Promise<number> {
  const wanted = new Set(tabIds);
  const closed = await closeTabs((await queryTabs({})).filter((t) => wanted.has(t.id)));
  if (closed.length) {
    await rememberUndo({ kind: 'close', count: closed.length, folderId: null, bookmarkIds: [], closed });
  }
  return closed.length;
}

const rememberUndo = (record: Omit<UndoRecord, 'at'>): Promise<void> =>
  chrome.storage.session.set({ undo: { ...record, at: Date.now() } satisfies UndoRecord });

export async function undo(): Promise<number> {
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

export async function listSets(): Promise<SavedSet[]> {
  const parent = await parentFolder(false);
  if (!parent) return [];
  const [tree] = await chrome.bookmarks.getSubTree(parent.id);
  return (tree?.children ?? [])
    .filter((n) => !n.url)
    .map((n) => ({
      id: n.id,
      title: n.title,
      count: (n.children ?? []).filter((c) => c.url && isWebPage(c.url)).length,
      dateAdded: n.dateAdded ?? 0,
    }))
    .filter((s) => s.count > 0)
    .sort((a, b) => b.dateAdded - a.dateAdded);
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
