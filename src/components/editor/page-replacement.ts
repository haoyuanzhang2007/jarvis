"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { toast } from "sonner";
import { savedRow } from "@/lib/autofill-rules";
import {
  readBody,
  transferChecksum,
  type DocumentBody,
} from "@/lib/block-transfer";
import { safeAction } from "@/lib/actions-client";
import { readDraft } from "@/lib/draft-store";
import { liveEditors, lockedEditors, notifyPageEdits } from "@/lib/live-pages";
import { pageSaveSnapshot, waitForPageSave } from "@/lib/page-save";
import { updatePageAction } from "@/server/actions/pages";
import { shortcutFor, useUndoRedo } from "../providers/undo-redo-provider";

type Revision = { title: string; body?: DocumentBody };
type Request = {
  source: PMNode;
  field: HTMLTextAreaElement;
  title: string;
  next: string;
  body?: PMNode;
};

function fieldFor(editor: Editor) {
  return editor.view.dom
    .closest(".document-root")
    ?.querySelector<HTMLTextAreaElement>("textarea.latent-page-title");
}

function stamp(revision: Revision) {
  return (
    revision.title +
    "|" +
    (revision.body ? transferChecksum(revision.body) : "")
  );
}

/** A title and a body are two controls backed by the same Page. Save both
 * in a single guarded write, including on undo and redo after navigation. */
export async function writeReplacement(
  pageId: string,
  change: Request | { from: Revision; to: Revision },
  changed: string,
) {
  if (lockedEditors.has(pageId)) throw Error(changed);
  lockedEditors.add(pageId);
  const live = liveEditors.get(pageId);
  const editor = live?.editor;
  let field: HTMLTextAreaElement | null | undefined;
  let held = false;
  try {
    if (live && editor) {
      if (editor.isDestroyed || !editor.isEditable) throw Error(changed);
      field = fieldFor(editor);
      if (!field || field.readOnly) throw Error(changed);
      field.readOnly = true;
      editor.setEditable(false, false);
      held = true;
      if (!(await live.flush())) throw Error(changed);
    }
    await waitForPageSave(pageId);
    if (
      live !== liveEditors.get(pageId) ||
      editor?.isDestroyed ||
      live?.pending() ||
      readDraft(localStorage, pageId)
    )
      throw Error(changed);
    let from: Revision, to: Revision;
    if ("source" in change) {
      if (
        !editor ||
        !live ||
        field !== change.field ||
        !editor.state.doc.eq(change.source)
      )
        throw Error(changed);
      from = { title: change.title };
      to = { title: change.next };
      if (change.body) {
        const parsed = pageSaveSnapshot(JSON.stringify(change.body.toJSON()));
        if (!parsed.ok) throw Error(parsed.error);
        const before = readBody(JSON.parse(live.saved()));
        const after = readBody(JSON.parse(parsed.payload));
        if (!before || !after) throw Error(changed);
        from.body = before;
        to.body = after;
      }
    } else {
      ({ from, to } = change);
    }
    if (field && field.value !== from.title) throw Error(changed);
    if (
      live &&
      from.body &&
      transferChecksum(JSON.parse(live.saved())) !== transferChecksum(from.body)
    )
      throw Error(changed);
    const outcome = await safeAction(
      () =>
        updatePageAction(pageId, {
          title: to.title,
          ifTitleMatches: from.title,
          ...(to.body && from.body
            ? {
                content: to.body,
                ifContentMatches: transferChecksum(from.body),
              }
            : {}),
        }),
      { retries: 0 },
    );
    if (!outcome.ok) throw Error(outcome.error);
    if ("error" in outcome.value) throw Error(outcome.value.error);
    if (
      to.body &&
      live &&
      live === liveEditors.get(pageId) &&
      !live.editor.isDestroyed &&
      !live.pending()
    )
      live.apply(to.body);
    savedRow({ rowId: pageId });
    notifyPageEdits([pageId]);
    return { from, to };
  } finally {
    if (
      held &&
      live &&
      live === liveEditors.get(pageId) &&
      !live.editor.isDestroyed
    ) {
      live.editor.setEditable(true, false);
      if (field?.isConnected) field.readOnly = false;
    }
    lockedEditors.delete(pageId);
  }
}

export function usePageReplacement(
  pageId: string,
  editor: Editor,
  locale: string,
) {
  const zh = locale.startsWith("zh");
  const changed = zh
    ? "页面已更改，请重新查找。"
    : "Page changed. Find the text again.";
  const undo = useUndoRedo();
  const latest = useRef(undo);
  const router = useRouter();
  const key = "page-replacement:" + pageId;
  useEffect(() => {
    latest.current = undo;
  }, [undo]);
  // A single command spans the form field and the rich-text editor. Ordinary
  // typing still goes through the editor's own history, including pending edits.
  useEffect(() => {
    const root = editor.view.dom;
    const onKey = (event: KeyboardEvent) => {
      const direction = shortcutFor(event);
      if (
        !direction ||
        event.isComposing ||
        event.defaultPrevented ||
        editor.isDestroyed
      )
        return;
      const stack = latest.current;
      const entry =
        direction === "undo"
          ? stack.history.findLast((row) => row.applied && !row.remote)
          : stack.history.find((row) => !row.applied && !row.remote);
      if (!entry?.id.startsWith(key + ":")) return;
      const live = liveEditors.get(pageId);
      const field = fieldFor(editor);
      if (
        !field ||
        !live ||
        live.editor !== editor ||
        live.pending() ||
        !editor.isEditable
      )
        return;
      const expected = stack.state[key];
      if (
        expected !== field.value + "|" &&
        expected !==
          field.value + "|" + transferChecksum(JSON.parse(live.saved()))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      stack[direction]();
    };
    root.addEventListener("keydown", onKey, true);
    return () => root.removeEventListener("keydown", onKey, true);
  }, [editor, key, pageId]);

  return async (change: Request, count: number) => {
    const error = (reason: unknown) => {
      toast.error(reason instanceof Error ? reason.message : changed);
    };
    try {
      const { from, to } = await writeReplacement(pageId, change, changed);
      const replay = async (before: Revision, after: Revision) => {
        try {
          await writeReplacement(pageId, { from: before, to: after }, changed);
          router.refresh();
        } catch (e) {
          error(e);
        }
      };
      const id = key + ":" + Date.now();
      const before = stamp(from),
        after = stamp(to);
      latest.current.push({
        id,
        at: Date.now(),
        label: zh ? "替换文字" : "Replace text",
        apply: (state) => ({ ...state, [key]: after }),
        invert: (state) => ({ ...state, [key]: before }),
        onUndo: () => replay(to, from),
        onRedo: () => replay(from, to),
      });
      router.refresh();
      toast.success(
        zh
          ? `已替换 ${count} 处`
          : `Replaced ${count} ${count === 1 ? "match" : "matches"}`,
        {
          action: {
            label: zh ? "撤销" : "Undo",
            onClick: () => {
              const stack = latest.current;
              if (
                stack.history.findLast((row) => row.applied && !row.remote)
                  ?.id !== id
              ) {
                error(changed);
                return;
              }
              stack.undo();
            },
          },
        },
      );
    } catch (e) {
      error(e);
    }
  };
}
