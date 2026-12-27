import { committedSince } from "./page-commits";
import { parsePageContent } from "./validation";

export const PAGE_SAVE_CONFLICT =
  "The page has changed elsewhere. Your local draft has been kept. Review the latest page before saving.";

/**
 * The editor may include transient attributes on the document root, and the
 * page writer strips unsafe link attributes. Retain the exact persisted shape
 * as the next save / selection / transfer baseline. Keep the local draft raw
 * so a pending edit can still be identified while the write is in flight.
 */
export function pageSaveSnapshot(payload: string) {
  const parsed = parsePageContent(payload);
  if (!parsed.ok) return parsed;
  return { ok: true as const, payload: JSON.stringify(parsed.doc) };
}

/**
 * Serialize writes to the same page, including across a route change that
 * unmounts and remounts the editor. Each callback reads the latest dirty
 * snapshot when its turn starts. Unrelated pages can save independently.
 */
const writes = new Map<string, Promise<boolean>>();

export function staleDesktopPage(id: string, readAt: number) {
  return writes.has(id) || committedSince(id, readAt);
}

export function saveInOrder(pageId: string, save: () => Promise<boolean>): Promise<boolean> {
  const previous = writes.get(pageId);
  const current = previous ? previous.then(save, save) : save();
  writes.set(pageId, current);
  const release = () => {
    if (writes.get(pageId) === current) writes.delete(pageId);
  };
  void current.then(release, release);
  return current;
}

/** A reopened row must not read its body ahead of the prior editor's last flush. */
export async function waitForPageSave(pageId: string): Promise<void> {
  // The editor offers draft recovery when a write fails. Don't block that read.
  let pending;
  while ((pending = writes.get(pageId))) await pending.catch(() => undefined);
}
