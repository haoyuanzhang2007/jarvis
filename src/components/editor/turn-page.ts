"use client";

import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { toast } from "sonner";
import { desktopLabel } from "@/lib/desktop-locale";
import { lineTitle, type LinePageReceipt } from "@/lib/line-page";
import { transferChecksum } from "@/lib/block-transfer";
import { liveEditors, lockedEditors, notifyPageEdits } from "@/lib/live-pages";
import { waitForPageSave } from "@/lib/page-save";
import { readDraft } from "@/lib/draft-store";
import { safeAction } from "@/lib/actions-client";
import { lineToPageAction } from "@/server/actions/line-page";
import type { UndoRedoApi } from "@/components/providers/undo-redo-provider";

type Line = {
  path: number[];
  doc: PMNode;
  title: string;
  destinationId?: string | null;
};

export function currentLine(editor: Editor, at?: number): Line | null {
  const { selection, doc } = editor.state;
  if (
    at == null &&
    selection instanceof NodeSelection &&
    selection.node.isTextblock
  )
    at = selection.from;
  if (
    at == null &&
    (!(selection instanceof TextSelection) ||
      !selection.$from.sameParent(selection.$to))
  )
    return null;
  if (
    at != null &&
    (at < 0 || at + 1 >= doc.content.size || !doc.nodeAt(at)?.isTextblock)
  )
    return null;
  const start = at == null ? selection.$from : doc.resolve(at + 1);
  const title = lineTitle(start.parent.toJSON());
  if (title === null) return null;
  return {
    path: Array.from({ length: start.depth }, (_, i) => start.index(i)),
    doc,
    title,
  };
}

const stale = "This page or its subpage has changed. No edits were applied.";
async function commit(
  workspaceId: string,
  pageId: string,
  intent: Line | LinePageReceipt,
) {
  const ids = "childId" in intent ? [pageId, intent.childId] : [pageId];
  if (ids.some((id) => lockedEditors.has(id))) return { error: stale };
  const live = liveEditors.get(pageId);
  if ("doc" in intent && !live) return { error: stale };
  if (live && (live.editor.isDestroyed || !live.editor.isEditable))
    return { error: stale };
  const focus = live?.editor.view.hasFocus();
  ids.forEach((id) => lockedEditors.add(id));
  try {
    live?.editor.setEditable(false, false);
    if (live && !(await live.flush())) return { error: stale };
    for (const id of ids) {
      await waitForPageSave(id);
      if (readDraft(localStorage, id) || (id !== pageId && liveEditors.has(id)))
        return { error: stale };
    }
    if (
      "doc" in intent &&
      (!live || live.editor.isDestroyed || live.editor.state.doc !== intent.doc)
    )
      return { error: stale };
    const request =
      "doc" in intent && live
        ? {
            parentId: pageId,
            destinationId: intent.destinationId,
            path: intent.path,
            sourceHash: transferChecksum(JSON.parse(live.saved())),
          }
        : (intent as LinePageReceipt);
    const result = await safeAction(
      () => lineToPageAction(workspaceId, request),
      { retries: 0 },
    );
    if (!result.ok) return { error: result.error };
    if ("error" in result.value) return result.value;
    if (live && liveEditors.get(pageId) === live && !live.editor.isDestroyed)
      live.apply(result.value.body);
    // The transaction already returned the committed document above.
    notifyPageEdits(ids);
    return result.value;
  } finally {
    ids.forEach((id) => lockedEditors.delete(id));
    if (live && !live.editor.isDestroyed && liveEditors.get(pageId) === live) {
      live.editor.setEditable(true, false);
      if (focus && document.activeElement === document.body)
        live.editor.view.focus();
    }
  }
}

// Each mutation must commit independently. Only re-fetching the workspace
// navigation tree can be coalesced. A hard reload gets a fresh tree anyway.
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
export function refreshAfterLineChange(refresh: () => void) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    refresh();
  }, 180);
}

export async function turnIntoPage(
  line: Line,
  pageId: string,
  workspaceId: string,
  undo: UndoRedoApi,
  locale: string,
  open: (id: string) => void,
  refresh: () => void,
) {
  const fail = (error: string) => toast.error(desktopLabel(locale, error));
  const result = await commit(workspaceId, pageId, line);
  if ("error" in result) {
    fail(result.error);
    return;
  }
  refreshAfterLineChange(refresh);
  let receipt = result.receipt;
  const reverse = async (back: boolean) => {
    if (receipt.undo !== back) return;
    const change = await commit(workspaceId, pageId, receipt);
    if ("error" in change) {
      fail(change.error);
      return;
    }
    receipt = change.receipt;
    refreshAfterLineChange(refresh);
  };
  const key = "transfer-doc:" + pageId;
  undo.push({
    id: ["block-transfer", pageId, receipt.childId, receipt.versionId].join(
      ":",
    ),
    at: Date.now(),
    label: desktopLabel(locale, "Turn into page"),
    apply: (state) => ({ ...state, [key]: result.after }),
    invert: (state) => ({ ...state, [key]: result.before }),
    onUndo: () => reverse(true),
    onRedo: () => reverse(false),
  });
  toast.success(desktopLabel(locale, "Page created"), {
    description: result.title,
    action: {
      label: desktopLabel(locale, "Open"),
      onClick: () => open(receipt.childId),
    },
  });
}
