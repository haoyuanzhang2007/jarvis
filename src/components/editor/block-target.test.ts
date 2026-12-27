import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { EditorState } from "@tiptap/pm/state";
import { blockMove, liveBlockPosition, nodeAtOffset } from "./block-target";

const schema = getSchema([StarterKit, TaskList, TaskItem]);
const paragraph = (text: string) => schema.node("paragraph", null, text ? [schema.text(text)] : []);
const doc = schema.node("doc", null, [paragraph("before"), paragraph("after")]);

describe("block menu targets", () => {
  it("expires after select-all and delete, even before the menu unmounts", () => {
    const blank = schema.node("doc", null, [paragraph("")]);
    const target = { pos: doc.child(0).nodeSize, node: doc.child(1) };
    expect(liveBlockPosition(doc, target)).toBe(target.pos);
    expect(liveBlockPosition(blank, target)).toBeNull();
    for (const pos of [null, -1, 1.1, NaN, 2, 8, 4000]) expect(nodeAtOffset(blank, pos)).toBeNull();
  });
  it("does not retarget a replacement at the same position", () => {
    const other = schema.node("doc", null, [paragraph("other")]);
    expect(liveBlockPosition(other, { pos: 0, node: doc.child(0) })).toBeNull();
  });
  it("moves different-sized siblings correctly in either direction", () => {
    const state = EditorState.create({ doc });
    for (const [pos, direction] of [[0, 1], [doc.child(0).nodeSize, -1]] as const) {
      const move = blockMove(doc, pos, direction)!;
      const result = state.tr.delete(move.from, move.to).insert(move.insertAt, move.node);
      expect(result.doc.textContent).toBe("afterbefore");
      result.doc.check();
    }
    expect(blockMove(doc, 0, -1)).toBeNull();
    expect(blockMove(doc, doc.child(0).nodeSize, 1)).toBeNull();
  });
  it("moves just one task with its checkbox and leaves other blocks alone", () => {
    const item = (label: string, checked: boolean) => schema.node("taskItem", { checked }, [paragraph(label)]);
    const list = schema.node("taskList", null, [item("a", true), item("longer", false)]);
    const page = schema.node("doc", null, [paragraph("title"), list, paragraph("last")]);
    const state = EditorState.create({ doc: page });
    const offset = page.child(0).nodeSize + 1;
    for (const pos of [offset, offset + 1]) {
      const move = blockMove(page, pos, 1)!;
      const result = state.tr.delete(move.from, move.to).insert(move.insertAt, move.node);
      expect(result.doc.textContent).toBe("titlelongeralast");
      expect(result.doc.child(1).child(1).attrs.checked).toBe(true);
      result.doc.check();
    }
    expect(blockMove(page, offset, -1)).toBeNull();
  });
});
