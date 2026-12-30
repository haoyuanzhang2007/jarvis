"use client";

import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import type { MaybeRange } from "@/lib/block-selection";
import type { TransferRange, TransferReceipt, TransferRequest } from "@/lib/block-transfer";
import { readDraft } from "@/lib/draft-store";
import { transferChecksum } from "@/lib/block-transfer";
import { waitForPageSave } from "@/lib/page-save";
import { safeAction } from "@/lib/actions-client";
import { transferPageBlocksAction } from "@/server/actions/block-transfer";
import { selectedBlocks } from "./block-commands";

import { liveEditors as editors, lockedEditors as locked, type LiveDocument } from "@/lib/live-pages";
export { registerTransferEditor } from "@/lib/live-pages";

/** Give ordinary typing to Tiptap even during the autosave delay. */
export function matchesTransfer(id: string, expected: unknown) {
  const live = editors.get(id);
  return Boolean(live && !live.pending() && expected && transferChecksum(JSON.parse(live.saved())) === expected);
}

export type CapturedBlocks = TransferRange & { doc: PMNode };

export function captureBlocks(state: EditorState, range?: MaybeRange, at?: number): CapturedBlocks | null {
  const run = selectedBlocks(state, range, at);
  if (!run) return null;
  const start = state.doc.resolve(run.from);
  const path = Array.from({ length: start.depth }, (_, i) => start.index(i));
  return { path, first: run.first, count: run.nodes.length, doc: state.doc };
}

export function requestMove(editor: Editor, range?: MaybeRange, at?: number) {
  if (!editor.isEditable || editor.isDestroyed) return;
  const detail = captureBlocks(editor.state, range, at);
  if (detail) editor.view.dom.dispatchEvent(new CustomEvent(MOVE_BLOCKS, { detail }));
}

export const MOVE_BLOCKS = "latent:move-blocks";

export type TransferIntent =
  | { fromId: string; toId: string; selection: CapturedBlocks }
  | TransferReceipt;

const changed = "A page changed. Select the blocks again.";

/** The same transaction can be reversed from either page. Re-resolve the
 * live editor for each invocation, not the one from before navigation. */
export async function applyTransfer(
  workspaceId: string, intent: TransferIntent,
): Promise<{ error: string } | { receipt: TransferReceipt; anchor?: string }> {
  const from = "from" in intent ? intent.from.id : intent.fromId;
  const to = "to" in intent ? intent.to.id : intent.toId;
  const ids = [from, to];
  if (ids.some(id => locked.has(id))) return { error: "A move is already in progress." };
  const held: LiveDocument[] = [];
  let focused: LiveDocument | undefined;
  ids.forEach(id => locked.add(id));
  try {
    for (const id of ids) {
      const live = editors.get(id);
      if (live) {
        if (live.editor.isDestroyed || !live.editor.isEditable) return { error: changed };
        if (live.editor.view.hasFocus()) focused = live;
        live.editor.setEditable(false, false);
        held.push(live);
        if (!await live.flush()) return { error: "Wait for the page to finish saving." };
      }
      await waitForPageSave(id);
      if (readDraft(localStorage, id)) return { error: "Recover or discard the unsaved draft on this page first." };
    }
    let request: TransferRequest | TransferReceipt;
    if ("selection" in intent) {
      const live = editors.get(from);
      const { doc, path, first, count } = intent.selection;
      if (!live || live.editor.isDestroyed || !live.editor.state.doc.eq(doc)) return { error: changed };
      request = { fromId: from, toId: to, sourceHash: transferChecksum(JSON.parse(live.saved())), path, first, count };
    } else request = intent;

    const result = await safeAction(() => transferPageBlocksAction(workspaceId, request), { retries: 0 });
    if (!result.ok) return { error: result.error };
    if ("error" in result.value) return result.value;
    const { receipt, anchor } = result.value;
    for (const side of ["from", "to"] as const) {
      const live = editors.get(receipt[side].id);
      if (live && held.includes(live) && !live.editor.isDestroyed) live.apply(result.value[side]);
    }
    return { receipt, anchor };
  } finally {
    for (const id of ids) {
      const item = editors.get(id);
      if (!item || !held.includes(item) || item.editor.isDestroyed) continue;
      item.editor.setEditable(true, false);
      if (focused === item && document.activeElement === document.body) item.editor.view.focus();
    }
    ids.forEach(id => locked.delete(id));
  }
}
