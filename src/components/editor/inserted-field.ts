"use client";

import type { CommandProps, Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { useLayoutEffect, useRef } from "react";
import { defaultBlockIdFactory } from "./extensions/block-ids";

// One explicit insertion can ask for keyboard focus. A node view may mount
// many more times on a drop, undo or reload, even for an empty placeholder.
const requested = new WeakMap<Editor, string>();

export function insertFieldBlock(
  { commands, editor, dispatch }: CommandProps,
  type: string,
  attrs?: Record<string, unknown>,
) {
  if (!dispatch || attrs?.id || attrs?.inline || attrs?.databasePageId || attrs?.pageId || attrs?.url || attrs?.lat != null)
    return commands.insertContent({ type, attrs });
  const id = defaultBlockIdFactory();
  const inserted = commands.insertContent({ type, attrs: { ...attrs, id } });
  if (inserted) requested.set(editor, id);
  return inserted;
}

export function useInsertedField(editor: Editor, id: unknown) {
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!id || requested.get(editor) !== id) return;
    // Wait for Tiptap's own focus restore on the insertion frame. A lazy
    // picker must not take focus if the user has already moved on.
    const frame = requestAnimationFrame(() => {
      if (requested.get(editor) !== id) return;
      requested.delete(editor);
      if (!field.current || editor.isDestroyed || !editor.isEditable) return;
      const { selection } = editor.state;
      if (!(selection instanceof NodeSelection) || selection.node.attrs.id !== id) return;
      const root = editor.view.dom;
      if (root.ownerDocument.activeElement === root) field.current.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, id]);
  return field;
}
