"use client";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { VISUAL } from "./spec";
import { REVEAL_INSERTION_EVENT } from "../editor-events";
import { liveEditors, lockedEditors } from "../live-pages";
import { MAX_PAGE_CONTENT_BYTES } from "../validation";
import type { RichNode } from "../blocks";

export function canInsertIntoPage(pageId: string) {
  const live = liveEditors.get(pageId);
  return (
    !!live &&
    !live.editor.isDestroyed &&
    live.editor.isEditable &&
    !lockedEditors.has(pageId)
  );
}
/** Dialog focus restoration normally returns to the chat action. After
 * inserting content, the document must instead receive the next Cmd+Z. */
export function focusInsertion(pageId: string) {
  const expected = liveEditors.get(pageId);
  if (!expected || !canInsertIntoPage(pageId)) return;
  const target = expected.editor.view.dom;
  if (target.closest("#main[inert]")) {
    target.dispatchEvent(
      new CustomEvent(REVEAL_INSERTION_EVENT, { bubbles: true }),
    );
  }
  requestAnimationFrame(() => {
    if (expected !== liveEditors.get(pageId) || !canInsertIntoPage(pageId))
      return;
    const { editor } = expected;
    const { selection } = editor.state;
    // The chart was inserted while the document had a different width.
    // ProseMirror's first scroll can leave its controls below the fold.
    const chart =
      selection instanceof NodeSelection && selection.node.type.name === VISUAL
        ? editor.view.nodeDOM(selection.from)
        : null;
    if (!(chart instanceof HTMLElement)) {
      editor.commands.focus();
      return;
    }
    editor.commands.focus(undefined, { scrollIntoView: false });
    requestAnimationFrame(() => {
      if (
        !chart.isConnected ||
        expected !== liveEditors.get(pageId) ||
        editor.isDestroyed ||
        !selection.eq(editor.state.selection)
      )
        return;
      const frame = chart
        .closest("[data-row-id][role=complementary], main")
        ?.getBoundingClientRect();
      const rect = chart.getBoundingClientRect();
      const placeholder =
        !rect.height || !!chart.querySelector(".visual-skeleton");
      if (
        !placeholder &&
        frame &&
        rect.top >= frame.top + 48 &&
        rect.bottom <= frame.bottom - 12
      )
        return;
      chart.scrollIntoView({
        block:
          placeholder || (frame && rect.height > frame.height - 60)
            ? "start"
            : "center",
        inline: "nearest",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    });
  });
}
export type InsertResult = "saved" | "locked" | "large" | "invalid" | "draft";
/** One user action, one editor history event. Never replace a live selection,
 * pass the source through HTML, or race the editor's debounced page save. */
export async function insertIntoPage(
  pageId: string,
  blocks: RichNode[],
  at?: number,
): Promise<InsertResult> {
  const live = liveEditors.get(pageId);
  if (
    !live ||
    !live.editor.isEditable ||
    live.editor.isDestroyed ||
    lockedEditors.has(pageId)
  )
    return "locked";
  const { editor } = live;
  try {
    const { state, view } = editor;
    const content = Fragment.fromArray(
      blocks.map((block) => editor.schema.nodeFromJSON(block)),
    );
    if (!content.size) return "invalid";
    const blank =
      state.doc.childCount === 1 &&
      state.doc.firstChild?.type.name === "paragraph" &&
      !state.doc.firstChild.content.size;
    const pos = blank ? 0 : (at ?? state.doc.content.size);
    if (pos < 0 || pos > state.doc.content.size) return "invalid";
    const target = state.doc.nodeAt(pos);
    const end =
      at !== undefined &&
      target?.type.name === "paragraph" &&
      !target.content.size
        ? pos + target.nodeSize
        : pos;
    const tr = closeHistory(state.tr).replaceWith(
      pos,
      blank ? state.doc.content.size : end,
      content,
    );
    if (!tr.docChanged) return "invalid";
    tr.doc.check();
    if (
      new TextEncoder().encode(JSON.stringify(tr.doc.toJSON())).length >
      MAX_PAGE_CONTENT_BYTES
    )
      return "large";
    tr.setSelection(
      TextSelection.near(
        tr.doc.resolve(Math.min(tr.doc.content.size, pos + content.size)),
        -1,
      ),
    );
    view.dispatch(tr.scrollIntoView());
    view.dispatch(closeHistory(view.state.tr));
  } catch {
    return "invalid";
  }
  try {
    return (await live.flush()) ? "saved" : "draft";
  } catch {
    return "draft";
  }
}
export function insertionMessage(status: InsertResult, zh: boolean) {
  return {
    saved: zh
      ? "已插入页面，可按 ⌘Z 撤销"
      : "Inserted in page. Press ⌘Z to undo.",
    locked: zh ? "请先打开可编辑的页面。" : "Open an editable page first.",
    large: zh
      ? "插入后将超过页面的 2 MB 上限。"
      : "This would exceed the 2 MB page limit.",
    invalid: zh
      ? "无法在这里插入内容。"
      : "This content could not be inserted here.",
    draft: zh
      ? "已插入草稿，请检查页面保存状态。"
      : "Inserted in the draft. Check the page’s save status.",
  }[status];
}
