import { flushLivePages, liveEditors, lockedEditors } from "./live-pages";
import { flushTitles, titlesSaved } from "./page-title-save";
import { waitForRowWrites } from "./row-sync";

// Never reload over typing that happened while another pane was saving.
// Only a mounted local editor can initiate recovery for a specific note.
export async function readyToReload(pageId?: string) {
  const pages = new Map(liveEditors);
  if (pageId && !pages.has(pageId)) return false;
  function current() {
    if (pages.size !== liveEditors.size) return false;
    for (const [id, page] of pages) {
      if (liveEditors.get(id) !== page || lockedEditors.has(id) ||
          page.editor.isDestroyed || page.editor.view.composing) return false;
    }
    return true;
  }
  try {
    // A database drag can finish while the editor is flushing another pane.
    return current() && await flushTitles() && await flushLivePages() &&
      await waitForRowWrites() && current() && titlesSaved() &&
      [...pages.values()].every(page => !page.pending());
  } catch {
    return false;
  }
}

let reloading: Promise<boolean> | undefined;

/** A completed rename normally refreshes the sidebar. During ⌘R the
 * navigation will do that, unless another pending edit keeps us here.
 * Do not await the navigation inside a save it is itself waiting on. */
export function refreshIfStaying(refresh: () => void) {
  if (!reloading) return refresh();
  void reloading.then(navigated => { if (!navigated) refresh(); });
}

/** A shortcut, the native menu and the tool recovery button share a
 * single save and a single navigation. Never reload a different route. */
export function reloadAfterSaving(pageId?: string) {
  if (reloading) return reloading;
  const href = window.location.href;
  reloading = readyToReload(pageId).then(ready => {
    if (!ready || window.location.href !== href) return false;
    window.location.reload();
    return true;
  }).finally(() => { reloading = undefined; });
  return reloading;
}
