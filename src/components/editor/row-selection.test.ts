import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { applyBlockAction } from "./block-command-keys";
import { wholeBlockSelection } from "./whole-block-selection";
import { describe, expect, it, vi } from "vitest";
import { rowMotion, toggleRows } from "./block-commands";
import { IndentGroup } from "./extensions/indent-group";
import { BlockIds } from "./extensions/block-ids";
import { changeRows, documentRows, MarqueeRows, moveMarquee } from "./marquee-rows";
import { adjacentRow, rowAt, rowEnds } from "./row-selection";

const schema = getSchema([StarterKit, IndentGroup, TaskList, TaskItem.configure({ nested: true }), BlockIds]);
const p = (id: string) => schema.node("paragraph", { id }, schema.text(id));
const doc = schema.node("doc", null, [
  p("A"),
  schema.node(
    "orderedList",
    { id: "numbers", start: 7 },
    [..."BCD"].map((t) => schema.node("listItem", null, p(t))),
  ),
  p("E"),
  schema.node(
    "taskList",
    { id: "tasks" },
    [..."FGH"].map((t) => schema.node("taskItem", null, p(t))),
  ),
  p("I"),
]);
const rows = documentRows(doc);
function selected(a: number, b: number) {
  const s =
    a > b
      ? MarqueeRows.between(doc, rows[a].to, rows[b].from)
      : MarqueeRows.between(doc, rows[a].from, rows[b].to);
  return { s, state: EditorState.create({ doc, selection: s, plugins: [history()] }) };
}

describe("visual block ranges", () => {
  it("keeps the original endpoints when a menu move crosses the first numbered item", () => {
    const base = schema.node("doc", null, [p("A"), p("Q"), doc.child(1), p("Z")]);
    const range = { anchorId: "Q", headId: "A" };
    const state = EditorState.create({ doc: base, plugins: [history()] });
    const view = {
      editable: true,
      state: state.apply(state.tr.setSelection(wholeBlockSelection(state, range)!)),
      dispatch(tr: Transaction) { view.state = view.state.apply(tr); view.state.doc.check(); },
    } as unknown as EditorView;
    const paint = vi.fn();
    expect(applyBlockAction(view, "down", range, paint, 0)).toBe(true);
    expect(view.state.doc.textContent).toBe("BAQCDZ");
    expect(view.state.doc.child(0).attrs.start).toBe(7);
    expect(view.state.doc.child(3).attrs.start).toBe(8);
    expect(paint).toHaveBeenCalledWith(range);
    expect(undo(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(view.state.doc.eq(base)).toBe(true);
  });

  it("keeps moved siblings inside an open branch separate from its title and other children", () => {
    const group = schema.node("indentGroup", { id: "parent" }, [p("T"), p("C")]);
    const base = schema.node("doc", null, [p("A"), p("B"), group, p("Z")]);
    const state = EditorState.create({ doc: base, plugins: [history()] });
    const view = {
      editable: true,
      state,
      dispatch(tr: Transaction) { view.state = view.state.apply(tr); view.state.doc.check(); },
    } as unknown as EditorView;
    const paint = vi.fn();
    expect(applyBlockAction(view, "down", { anchorId: "B", headId: "A" }, paint, 0)).toBe(true);
    const moved = view.state.selection as MarqueeRows;
    expect(moved).toBeInstanceOf(MarqueeRows);
    expect(moved.anchor).toBeGreaterThan(moved.head);
    expect(moved.content().content.content.map((n) => n.textContent)).toEqual(["A", "B"]);
    expect(paint).not.toHaveBeenCalled();
    view.dispatch(changeRows(view.state, moved, "delete")!);
    expect(view.state.doc.firstChild?.eq(group)).toBe(true);
    expect(view.state.doc.textContent).toBe("TCZ");
    expect(undo(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(view.state.doc.textContent).toBe("TABCZ");
    expect(undo(view.state, (tr) => view.dispatch(tr))).toBe(true);
    expect(view.state.doc.eq(base)).toBe(true);
  });

  it("finds each row in either direction and at the caret inside it", () => {
    rows.forEach((row, i) => {
      expect(adjacentRow(doc, row, -1)).toEqual(rows[i - 1] ?? null);
      expect(adjacentRow(doc, row, 1)).toEqual(rows[i + 1] ?? null);
      expect(rowAt(doc.resolve(row.from + 1), 1)).toEqual(row);
      expect(rowAt(doc.resolve(row.to - 1), -1)).toEqual(row);
    });
  });
  it("keeps the moving endpoint through attribute-only changes", () => {
    const { state, s } = selected(7, 2);
    const result = state.apply(state.tr.setNodeAttribute(rows[6].from, "checked", true));
    expect(result.selection).toBeInstanceOf(MarqueeRows);
    expect(rowEnds(result.selection)).toEqual({ anchor: rows[7], head: rows[2] });
    expect(s.rows()).toEqual(rows.slice(2, 8));
  });
  it("only checks selected tasks in a mixed selection", () => {
    const { state, s } = selected(6, 3);
    const tr = toggleRows(
      state,
      s.rows().map(({ from: pos }) => ({ node: doc.nodeAt(pos)!, pos })),
    )!;
    expect(tr.doc.child(3).content.content.map((t) => t.attrs.checked)).toEqual([true, true, false]);
    expect(rowEnds(tr.selection)).toEqual({ anchor: rows[6], head: rows[3] });
  });
  it("indents a reversed paragraph and partial list without swallowing their suffix", () => {
    const { state, s } = selected(6, 4);
    // A list cannot parent a mixed range. The command must do nothing,
    // including leaving both ordered and task list wrappers intact.
    expect(changeRows(state, s, { lift: false })).toBeNull();
    const local = schema.node("doc", null, [p("P"), ...doc.content.content]);
    const ranges = documentRows(local);
    const box = MarqueeRows.between(local, ranges[3].to, ranges[1].from);
    const initial = EditorState.create({ doc: local, selection: box, plugins: [history()] });
    const tr = changeRows(initial, box, { lift: false })!;
    tr.doc.check();
    expect(tr.doc.firstChild?.type.name).toBe("indentGroup");
    expect(tr.doc.firstChild?.textContent).toBe("PABC");
    expect(tr.doc.child(1).textContent).toBe("D");
    expect(tr.doc.child(1).attrs.start).toBe(9);
    const inside = tr.selection as MarqueeRows;
    expect(inside.anchor).toBeGreaterThan(inside.head);
    expect(inside.content().content.textBetween(0, inside.content().size)).toBe("ABC");
    const back = changeRows(initial.apply(tr), inside, { lift: true })!;
    back.doc.check();
    expect(back.doc.textContent).toBe(local.textContent);
    expect(back.doc.firstChild?.textContent).toBe("P");
    expect(back.doc.child(1).textContent).toBe("A");
    expect(undo(initial.apply(tr), (u) => expect(u.doc.eq(local)).toBe(true))).toBe(true);
  });
  it("indents and lifts only two selected list items, preserving direction", () => {
    const { state, s } = selected(3, 2);
    const tr = changeRows(state, s, { lift: false })!;
    tr.doc.check();
    expect(tr.doc.child(1).childCount).toBe(1);
    const nested = tr.selection as MarqueeRows;
    expect(nested).toBeInstanceOf(MarqueeRows);
    expect(nested.anchor).toBeGreaterThan(nested.head);
    expect(nested.rows().map((r) => tr.doc.nodeAt(r.from)?.textContent)).toEqual(["C", "D"]);
    const back = changeRows(state.apply(tr), nested, { lift: true })!;
    expect(back.doc.eq(doc)).toBe(true);
    expect(back.selection.eq(s)).toBe(true);
  });
  it("copies partial end lists to a distant gap without fragmenting the originals", () => {
    const { state, s } = selected(2, 6);
    const tr = moveMarquee(state, s, { at: doc.content.size }, true)!;
    tr.doc.check();
    expect(tr.doc.textContent).toBe("ABCDEFGHICDEFG");
    doc.forEach((node, _, i) => expect(tr.doc.child(i)).toBe(node));
    expect(tr.doc.child(5).attrs.start).toBe(8);
    expect(tr.doc.child(5).attrs.id).toBeNull();
    expect(tr.doc.child(7).attrs.id).toBeNull();
    expect(undo(state.apply(tr), (t) => expect(t.doc.eq(doc)).toBe(true))).toBe(true);
  });
  it("preserves content, order and undo for every mixed source and destination gap", () => {
    for (let a = 0; a < rows.length; a++)
      for (let b = a; b < rows.length; b++) {
        const { s, state } = selected(b, a);
        if (s.$from.sameParent(s.$to)) continue;
        for (let k = 0; k <= rows.length; k++)
          for (const copy of [false, true]) {
            if (k >= a && k <= b + 1) continue;
            const at = rows[k]?.from ?? doc.content.size;
            const tr = moveMarquee(state, s, { at }, copy);
            const id = [a, b, k, copy].join("/");
            expect(tr, id).toBeTruthy();
            tr!.doc.check();
            const body = [...doc.textContent];
            const group = body.slice(a, b + 1);
            if (!copy) body.splice(a, group.length);
            body.splice(copy || k < a ? k : k - group.length, 0, ...group);
            expect(tr!.doc.textContent, id).toBe(body.join(""));
            const span = tr!.getMeta("jarvis:drop-range");
            expect(tr!.doc.textBetween(span.from, span.to), id).toBe(group.join(""));
            const ids = tr!.doc.content.content.map((n) => n.attrs.id).filter(Boolean);
            expect(new Set(ids).size, id).toBe(ids.length);
            expect(undo(state.apply(tr!), (u) => expect(u.doc.eq(doc)).toBe(true))).toBe(true);
          }
      }
  });
  it("moves every forward and reverse range one row without touching the wrong neighbour", () => {
    for (const [a] of rows.entries())
      for (const [b] of rows.entries()) {
        const { s, state } = selected(a, b);
        const first = Math.min(a, b),
          last = Math.max(a, b);
        for (const action of ["up", "down"] as const) {
          const tr = changeRows(state, s, action);
          const up = action === "up";
          if (up ? first === 0 : last === rows.length - 1) {
            expect(tr).toBeNull();
            continue;
          }
          const expected = [...doc.textContent];
          const others = expected.splice(first, last - first + 1);
          expected.splice(first + (up ? -1 : 1), 0, ...others);
          tr!.doc.check();
          expect(tr!.doc.textContent).toBe(expected.join(""));
          const range = tr!.selection as MarqueeRows;
          expect(range.anchor > range.head).toBe(a > b);
          expect(range.rows().map((row) => tr!.doc.nodeAt(row.from)!.textContent)).toEqual(others);
          for (const { from, to } of tr!.getMeta(rowMotion)) {
            expect(tr!.doc.nodeAt(to)?.textContent).toBe(doc.nodeAt(from)?.textContent);
          }
          expect(undo(state.apply(tr!), (back) => expect(back.doc.eq(doc)).toBe(true))).toBe(true);
        }
      }
  });
});

describe("modifier picks with gaps", () => {
  const pick = (...indexes: number[]) => {
    const s = MarqueeRows.pick(doc, indexes.map(i => rows[i]), indexes.length - 1);
    return { s, state: EditorState.create({ doc, selection: s, plugins: [history()] }) };
  };
  it("retains the holes as list attributes change and clears stale picks after a deletion", () => {
    const { s, state } = pick(1, 3, 5, 7);
    const updated = state.apply(state.tr.setNodeAttribute(rows[7].from, "checked", true));
    expect(updated.selection.eq(s)).toBe(true);
    expect(s.includes(rows[1].from + 1)).toBe(true);
    expect(s.includes(rows[2].from + 1)).toBe(false);
    expect(s.includes(rows[6].from)).toBe(false);
    expect(s.content().content.content.map(n => n.textContent)).toEqual(["BD", "FH"]);
    const deleted = updated.apply(updated.tr.delete(rows[3].from, rows[3].to));
    expect(deleted.selection).not.toBeInstanceOf(MarqueeRows);
  });
  it("moves all selected runs by one visual item and retains the same picks for deletion", () => {
    const { s, state } = pick(1, 3, 4, 6);
    for (const [command, expected] of [["up", "BADECGFHI"], ["down", "ACBFDEHGI"]] as const) {
      const moved = state.apply(changeRows(state, s, command)!);
      moved.doc.check();
      expect(moved.doc.textContent).toBe(expected);
      const group = moved.selection as MarqueeRows;
      expect(group.rows().map(r => moved.doc.nodeAt(r.from)!.textContent).join("")).toBe("BDEG");
      const remaining = moved.apply(changeRows(moved, group, "delete")!);
      expect(remaining.doc.textContent).toBe("ACFHI");
      expect(undo(remaining, t => expect(t.doc.eq(moved.doc)).toBe(true))).toBe(true);
      expect(undo(moved, t => expect(t.doc.eq(doc)).toBe(true))).toBe(true);
    }
  });
  it("does not turn a skipped list item into a heading or remove a skipped task", () => {
    const { s, state } = pick(1, 3, 5, 7);
    const tr = changeRows(state, s, { digit: 2 })!;
    tr.doc.check();
    expect(tr.doc.textContent).toBe(doc.textContent);
    const result = tr.doc.content.content;
    expect(result.filter(n => n.type.name === "heading").map(n => n.textContent)).toEqual(["B", "D", "F", "H"]);
    expect(result.find(n => n.type.name === "orderedList")?.firstChild).toBe(doc.child(1).child(1));
    expect(result.find(n => n.type.name === "taskList")?.firstChild).toBe(doc.child(3).child(1));
  });
  it("keeps disjoint children inside a nested list when moving, cutting or dropping", () => {
    const childList = schema.node(
      "orderedList", { id: "nested", start: 5 },
      [..."BCDEF"].map(name => schema.node("listItem", null, p(name))),
    );
    const parentItem = schema.node("listItem", null, [p("A"), childList]);
    const source = schema.node("doc", null, [schema.node("bulletList", null, [parentItem]), p("G")]);
    const at: { from: number; to: number }[] = [];
    source.descendants((node, pos, parent) => {
      if (parent === childList && ["C", "E"].includes(node.textContent))
        at.push({ from: pos, to: pos + node.nodeSize });
    });
    const selection = MarqueeRows.pick(source, at, 0);
    const initial = EditorState.create({ doc: source, selection, plugins: [history()] });
    const up = initial.apply(changeRows(initial, selection, "up")!);
    up.doc.check();
    expect(up.doc.textContent).toBe("ACBEDFG");
    const moved = up.selection as MarqueeRows;
    expect(changeRows(up, moved, "up")).toBeNull();
    expect(moved.content().content.firstChild?.textContent).toBe("CE");
    expect(moved.$from.parent.attrs.start).toBe(5);
    const cut = changeRows(up, moved, "delete")!;
    expect(cut.doc.textContent).toBe("ABDFG");
    expect(cut.doc.firstChild?.firstChild?.firstChild).toBe(parentItem.firstChild);
    const drop = moveMarquee(initial, selection, { at: source.content.size }, false)!;
    drop.doc.check();
    expect(drop.doc.textContent).toBe("ABDFGCE");
    expect(drop.doc.lastChild?.type.name).toBe("orderedList");
    expect(drop.doc.lastChild?.attrs.start).toBe(6);
    expect(undo(initial.apply(drop), u => expect(u.doc.eq(source)).toBe(true))).toBe(true);
  });
  it("keeps order, identity and a single undo for discontinuous moves and copies at every gap", () => {
    for (const indexes of [[0, 2], [1, 3], [5, 7], [1, 2, 3, 6], [1, 3, 5, 7], [0, 3, 4, 7, 8], [0, 2, 4, 5, 6, 7, 8]]) {
      const { state, s } = pick(...indexes);
      const all = [...doc.textContent], group = indexes.map(i => all[i]);
      const rest = all.filter((_, i) => !indexes.includes(i));
      const deleted = state.apply(changeRows(state, s, "delete")!);
      deleted.doc.check();
      expect(deleted.doc.textContent).toBe(rest.join(""));
      expect(undo(deleted, t => expect(t.doc.eq(doc)).toBe(true))).toBe(true);
      for (let k = 0; k <= rows.length; k++) for (const copy of [false, true]) {
        const id = [indexes, k, copy].join("/");
        const at = rows[k]?.from ?? doc.content.size;
        const tr = moveMarquee(state, s, { at }, copy);
        expect(tr, id).toBeTruthy();
        tr!.doc.check();
        const body = (copy ? all : rest).slice();
        body.splice(copy ? k : k - indexes.filter(i => i < k).length, 0, ...group);
        expect(tr!.doc.textContent, id).toBe(body.join(""));
        const span = tr!.getMeta("jarvis:drop-range");
        expect(tr!.doc.textBetween(span.from, span.to), id).toBe(group.join(""));
        const ids = tr!.doc.content.content.map(n => n.attrs.id).filter(Boolean);
        expect(new Set(ids).size, id).toBe(ids.length);
        expect(undo(state.apply(tr!), u => expect(u.doc.eq(doc), id).toBe(true))).toBe(true);
      }
    }
  });
});
