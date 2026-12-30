"use client";

import type { Editor } from "@tiptap/core";
import { readDraft } from "@/lib/draft-store";
import {
  readBody,
  transferChecksum,
  type DocumentBody,
} from "@/lib/block-transfer";
import { markPagesCommitted } from "./page-commits";
import { waitForPageSave } from "@/lib/page-save";
import { notifyRowChanges, waitForRowWrites } from "./row-sync";
import { safeAction } from "@/lib/actions-client";

export type LiveDocument = {
  editor: Editor;
  flush: () => Promise<boolean>;
  saved: () => string;
  pending: () => boolean;
  selection?: () => import("./agent-selection").PageSelection | null;
  clearSelection?: () => void;
  // The discussion UI also runs on database pages. Only a mounted editor
  // needs the ProseMirror decoration plugin or access to its live view.
  highlightComment?: (id: string | readonly string[] | null) => void;
  highlightDraft?: (spans: readonly import("./discussion-spans").DiscussionSpan[]) => void;
  apply: (body: DocumentBody, source?: "agent") => void;
};
export const liveEditors = new Map<string, LiveDocument>();
export const lockedEditors = new Set<string>();

export const SELECTION_CHANGED = "latent:agent-selection";
const channelName = "latent:edited-page";
// BroadcastChannel skips only the sending object, not every subscriber in
// its window. Share a port so a save does not download its own document.
let editorChannel: BroadcastChannel | undefined;
function openChannel() {
  try {
    if (typeof BroadcastChannel !== "undefined")
      return new BroadcastChannel(channelName);
  } catch {
    // Some isolated WebViews expose the constructor but reject access.
  }
}
export function registerTransferEditor(id: string, page: LiveDocument) {
  liveEditors.set(id, page);
  if (!editorChannel) {
    editorChannel = openChannel();
    if (editorChannel)
      editorChannel.onmessage = ({ data }) => {
        if (!Array.isArray(data)) return;
        markPagesCommitted(data.filter((id): id is string => typeof id === "string"));
        for (const key of new Set(data)) {
          if (typeof key === "string" && liveEditors.has(key))
            void syncPage(key, false).catch(() => false);
        }
      };
  }
  return () => {
    if (liveEditors.get(id) === page) {
      liveEditors.delete(id);
      syncSequence.delete(id);
    }
    if (!liveEditors.size) {
      editorChannel?.close();
      editorChannel = undefined;
    }
  };
}

/** Finish debounced edits before the assistant reads or undoes a page. */
export async function flushLivePages(ids: string[] = []) {
  if (!(await waitForRowWrites())) return false;
  for (const id of new Set([...liveEditors.keys(), ...ids])) {
    const page = liveEditors.get(id);
    if (
      lockedEditors.has(id) ||
      (page && !page.editor.isDestroyed && !(await page.flush()))
    )
      return false;
    await waitForPageSave(id);
    if (readDraft(localStorage, id)) return false;
  }
  return true;
}

const syncSequence = new Map<string, number>();

async function syncPage(id: string, highlight = true) {
  const live = liveEditors.get(id);
  if (!live) return true;
  if (live.editor.isDestroyed || live.pending() || lockedEditors.has(id))
    return false;
  const token = (syncSequence.get(id) ?? 0) + 1;
  syncSequence.set(id, token);
  const saved = live.saved();
  const { getPageContentAction } = await import("@/server/actions/pages");
  const result = await safeAction(() => getPageContentAction(id), {
    retries: 0,
  });
  if (
    live !== liveEditors.get(id) ||
    live.editor.isDestroyed ||
    token !== syncSequence.get(id)
  )
    return true;
  if (live.pending() || live.saved() !== saved || lockedEditors.has(id))
    return false;
  if (!result.ok || "error" in result.value) return false;
  const body = readBody(result.value.content);
  if (!body || !result.value.editable) return false;
  if (transferChecksum(body) !== transferChecksum(JSON.parse(saved))) {
    live.apply(body, highlight ? "agent" : undefined);
  }
  return true;
}

/** Only send ids across windows. Every window reads through its own page
 * permissions and declines to replace a dirty editor. */
export function notifyPageEdits(unique: string[], localUpdatedAt?: string) {
  markPagesCommitted(unique, Date.now(), localUpdatedAt);
  notifyRowChanges(unique);
  const channel = editorChannel ?? openChannel();
  if (!channel) return;
  try {
    channel.postMessage(unique);
  } finally {
    if (channel !== editorChannel) channel.close();
  }
}

export async function syncDevicePages(ids: string[]) {
  notifyPageEdits(ids);
  await Promise.all(ids.filter(id => liveEditors.has(id)).map(id => syncPage(id, false)));
}

export async function syncAgentPages(pages: string[]) {
  if (!pages.length) return true;
  const unique = [...new Set(pages)];
  notifyPageEdits(unique);
  return (await Promise.all(unique.map((id) => syncPage(id)))).every(Boolean);
}
