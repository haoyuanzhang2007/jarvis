import type { Editor } from "@tiptap/react";
import type { EditorState } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { markdownToTipTap } from "@/lib/markdown";

export type WritingSession = {
  doc: PMNode;
  from: number;
  to: number;
  afterBlock: number;
  /** The empty paragraph is safe to consume when inserting a block. */
  blank: { from: number; to: number } | null;
  selected: boolean;
  context: string;
};

export function shouldOpenWriter(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing">, state: EditorState) {
  if (event.key !== " " || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  const { $from, empty } = state.selection;
  return empty && $from.depth === 1 && $from.parent.type.name === "paragraph" && $from.parent.content.size === 0;
}

export function writingSession({ doc, selection }: EditorState): WritingSession {
  const { from, to, $from, $to, empty } = selection;
  const blank = empty && $from.depth === 1 && $from.parent.type.name === "paragraph" && !$from.parent.content.size;
  return {
    doc, from, to,
    afterBlock: $to.depth > 0 ? $to.after(1) : to,
    blank: blank ? { from: $from.before(), to: $from.after() } : null,
    selected: !empty,
    context: doc.textBetween(empty ? 0 : from, empty ? doc.content.size : to, "\n").trim(),
  };
}

export function writingInsertion(session: WritingSession, text: string, replace: boolean) {
  const result = text.trim();
  if (!result || (replace && !session.selected)) return null;
  const blocks = markdownToTipTap(result);
  if (!blocks.length) return null;
  // A one-line rewrite must not break the sentence at the selection edges.
  const inline = replace && blocks.length === 1 && blocks[0].type === "paragraph";
  const range = replace ? { from: session.from, to: session.to }
    : session.blank ?? { from: session.afterBlock, to: session.afterBlock };
  return { range, content: inline ? (blocks[0].content ?? []) : blocks };
}

export function acceptWriting(editor: Editor, session: WritingSession, text: string, replace: boolean): boolean {
  if (editor.isDestroyed || !editor.isEditable || !editor.state.doc.eq(session.doc)) return false;
  const insertion = writingInsertion(session, text, replace);
  if (!insertion?.content.length) return false;
  return editor.chain().insertContentAt(insertion.range, insertion.content).focus().scrollIntoView().run();
}
