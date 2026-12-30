import type { EditorEvents } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { fileKeyFromUrl } from "@/lib/asset-key";

const previewKey = "jarvis:preview-bookmark";
export const createdBookmark = "jarvis:created-bookmark";
export const REPLACE_BOOKMARK = "jarvis:replace-bookmark";
const pending = new WeakSet<PMNode>();

/** Only a local creation with a continuation caret selects the card. Resolve
 * after block IDs are assigned. The parent of a nested card is never selected. */
export function createdBookmarkId(state: EditorState, tr: Transaction): string | null {
  const at = tr.getMeta(createdBookmark) ?? tr.getMeta(previewKey)?.at;
  if (at === undefined || !state.selection.empty || state.selection.$from.depth !== 1) return null;
  const row = state.selection.$from;
  if (row.parentOffset || row.parent.type.name !== "paragraph" || !row.index(0)) return null;
  const block = state.doc.child(row.index(0) - 1);
  return block.type.name === "bookmark" && block.attrs.url && at + block.nodeSize === row.before()
    ? block.attrs.id || null : null;
}

/** Intent lives only on the user's insertion transaction. Neither opening an
 * old note nor receiving content from a remote editor schedules a request. */
export function requestBookmarkPreview(tr: Transaction, at: number) {
  const block = tr.doc.nodeAt(at);
  if (block?.type.name === "bookmark" && block.attrs.url) {
    tr.setMeta(previewKey, { at, url: block.attrs.url });
  }
  return tr;
}

export function prepareBookmarkPreview({ transaction, nextState }: EditorEvents["beforeTransaction"]) {
  const request = transaction.getMeta(previewKey);
  if (!request || request.at >= nextState.doc.content.size) return;
  // Use the actual node after ID assignment and other appended transactions.
  const node = nextState.doc.nodeAt(request.at);
  if (node?.type.name === "bookmark" && node.attrs.url === request.url) pending.add(node);
}

export function takeBookmarkPreview(node: PMNode) {
  return pending.delete(node);
}

export type BookmarkDestination = { workspaceId: string; pageId: string };
export type BookmarkDetails = Partial<Record<"title" | "description" | "icon" | "image", string>>;

export async function readBookmarkPreview(
  url: string,
  destination: BookmarkDestination,
  signal: AbortSignal,
  showText: (details: BookmarkDetails) => void,
) {
  const response = await fetch("/api/import/bookmark", {
    method: "POST",
    headers: { "content-type": "application/json", "x-latent-workspace": destination.workspaceId },
    body: JSON.stringify({ pageId: destination.pageId, url }),
    signal,
  });
  if (!response.ok || !response.body) throw new Error("Unavailable bookmark");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const details: BookmarkDetails = {};
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      pending += decoder.decode(value, { stream: !done }) + (done ? "\n" : "");
      const lines = pending.split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const part = JSON.parse(line);
        for (const field of ["title", "description"] as const) {
          if (typeof part[field] === "string" && part[field].trim()) details[field] = part[field];
        }
        for (const field of ["image", "icon"] as const) {
          const path = part[field];
          if (typeof path === "string" && fileKeyFromUrl(path, destination.workspaceId))
            details[field] = path;
        }
        if (part.title || part.description) showText({ ...details });
      }
      if (done) break;
    }
    return details;
  } finally {
    reader.releaseLock();
  }
}
