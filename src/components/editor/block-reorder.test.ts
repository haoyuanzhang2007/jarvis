import {
  MarqueeRows,
  changeRows,
  documentRows,
  moveMarquee,
} from "./marquee-rows";
import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { history, undo } from "@tiptap/pm/history";
import { blockMove, blockSource, insertionIndex } from "./block-reorder";

import { expect, it } from "vitest";

it("uses the nearest insertion gap even between unequal rows", () => {
  const box = (i: number) =>
    [
      { top: 25, bottom: 55 },
      { top: 65, bottom: 150 },
      { top: 165, bottom: 185 },
    ][i];
  expect(
    [20, 39, 40, 58, 106, 108, 163, 182, 193].map((y) =>
      insertionIndex(3, y, box),
    ),
  ).toEqual([0, 0, 1, 1, 1, 2, 2, 3, 3]);
});

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      group: "block",
      content: "text*",
      attrs: { id: { default: null } },
    },
    columns: { group: "block", content: "column+" },
    column: { content: "block+" },
    bulletList: { group: "block", content: "listItem+" },
    listItem: { content: "paragraph block*" },
    toggle: { group: "block", content: "block*" },
    text: { group: "inline" },
  },
});
const p = (id: string) => schema.node("paragraph", { id }, schema.text(id));
const make = (...labels: string[]) =>
  EditorState.create({
    doc: schema.node("doc", null, labels.map(p)),
    plugins: [history()],
  });

it("moves the grabbed row, not its predecessor, and undoes in one step", () => {
  const state = make("A", "B", "C", "D"),
    source = blockSource(state.doc, 3, [])!;
  const tr = blockMove(state, source, { at: 12 })!;
  expect(tr.getMeta("uiEvent")).toBe("drop");
  expect(tr.doc.textContent).toBe("ACDB");
  expect(tr.doc.lastChild).toBe(state.doc.child(1));
  const moved = state.apply(tr);
  expect(undo(moved, (t) => expect(t.doc.eq(state.doc)).toBe(true))).toBe(true);
});
it("moves a complete selection from any of its grips and ignores self drops", () => {
  const state = make("A", "B", "C", "D"),
    source = blockSource(state.doc, 6, ["B", "C"])!;
  expect(blockMove(state, source, { at: 0 })!.doc.textContent).toBe("BCAD");
  expect(blockMove(state, source, { at: 12 })!.doc.textContent).toBe("ADBC");
  for (const at of [3, 6, 9])
    expect(blockMove(state, source, { at })).toBeNull();
  expect(blockMove(state, source, { at: 6, side: "left" })).toBeNull();
});
it("copies the whole range before its source, including adjacent gaps, in one history step", () => {
  const state = make("A", "B", "C", "D");
  const source = blockSource(state.doc, 6, ["B", "C"])!;
  for (const at of [0, 3, 9, 12]) {
    const tr = blockMove(state, source, { at }, true)!;
    const expected = ["A", "B", "C", "D"];
    expected.splice(at / 3, 0, "B", "C");
    tr.doc.check();
    expect(tr.getMeta("uiEvent")).toBe("drop");
    expect(tr.doc.textContent).toBe(expected.join(""));
    expect(tr.doc.nodeAt(at)?.attrs.id).toBeNull();
    expect(tr.doc.nodeAt(at + 3)?.attrs.id).toBeNull();
    expect(tr.doc.content.content.filter((n) => n.attrs.id)).toEqual(
      state.doc.content.content,
    );
    expect(
      undo(state.apply(tr), (t) => expect(t.doc.eq(state.doc)).toBe(true)),
    ).toBe(true);
  }
  for (const at of [6, -1, 20, 1.25])
    expect(blockMove(state, source, { at }, true)).toBeNull();
  expect(blockMove(state, source, { at: 3, side: "right" }, true)).toBeNull();
});

it("keeps both columns when copying the last block out of one column", () => {
  const state = make("A", "B", "C");
  const side = blockMove(
    state,
    blockSource(state.doc, 3, [])!,
    { at: 0, side: "right" },
    true,
  )!;
  side.doc.check();
  const pair = side.doc.firstChild!;
  expect(pair.textContent).toBe("AB");
  expect(pair.lastChild!.firstChild!.attrs.id).toBeNull();
  expect(side.doc.child(1)).toBe(state.doc.child(1));
  const split = state.apply(side);
  const out = blockMove(
    split,
    blockSource(split.doc, 2, [])!,
    { at: split.doc.content.size },
    true,
  )!;
  out.doc.check();
  expect(out.doc.firstChild).toBe(pair);
  expect(out.doc.textContent).toBe("ABBCA");
  expect(out.doc.lastChild?.attrs.id).toBeNull();
});

it.each(["left", "right"] as const)(
  "forms columns on the %s and moves back out",
  (side) => {
    const state = make("A", "B", "C");
    const tr = blockMove(state, blockSource(state.doc, 0, [])!, {
      at: 3,
      side,
    })!;
    tr.doc.check();
    const row = tr.doc.firstChild!;
    expect(row.type.name).toBe("columns");
    expect(row.textContent).toBe(side === "left" ? "AB" : "BA");
    const moved = state.apply(tr);
    const out = blockMove(moved, blockSource(moved.doc, 2, [])!, {
      at: moved.doc.content.size,
    })!;
    out.doc.check();
    expect(out.doc.childCount).toBe(3);
    expect(out.doc.textContent).toBe(side === "left" ? "BCA" : "ACB");
  },
);
it("keeps the original target when dragging into a neighbouring column", () => {
  const state = make("A", "B", "C");
  const moved = state.apply(
    blockMove(state, blockSource(state.doc, 3, [])!, { at: 0, side: "right" })!,
  );
  const tr = blockMove(moved, blockSource(moved.doc, 2, [])!, { at: 10 })!;
  tr.doc.check();
  expect(tr.doc.textContent).toBe("BAC");
  expect(tr.doc.childCount).toBe(3);
});
it("moves into an open container and refuses its own descendants", () => {
  const state = EditorState.create({
    doc: schema.node("doc", null, [
      p("A"),
      schema.node("toggle", null, p("B")),
    ]),
  });
  expect(
    blockMove(state, blockSource(state.doc, 3, [])!, { at: 4 }),
  ).toBeNull();
  const tr = blockMove(state, blockSource(state.doc, 0, [])!, { at: 7 })!;
  tr.doc.check();
  expect(tr.doc.firstChild?.textContent).toBe("BA");
});
it("reorders and indents bullets with the label grip", () => {
  const li = (id: string) => schema.node("listItem", null, p(id));
  const state = EditorState.create({
    doc: schema.node(
      "doc",
      null,
      schema.node("bulletList", null, [li("A"), li("B"), li("C")]),
    ),
  });
  const source = blockSource(state.doc, 7, [])!;
  expect(blockMove(state, source, { at: 1 })!.doc.textContent).toBe("BAC");
  const nested = blockMove(state, source, {
    at: 6,
    list: { pos: 3, zone: "indent" },
  })!;
  nested.doc.check();
  expect(nested.getMeta("jarvis:drop-range")).toBeDefined();
  expect(nested.doc.firstChild?.childCount).toBe(2);
  expect(nested.doc.firstChild?.firstChild?.textContent).toBe("AB");
  const copy = blockMove(
    state,
    source,
    { at: 6, list: { pos: 3, zone: "indent" } },
    true,
  )!;
  copy.doc.check();
  expect(copy.doc.firstChild?.childCount).toBe(3);
  expect(copy.doc.firstChild?.firstChild?.textContent).toBe("AB");
  expect(copy.doc.firstChild?.child(1)).toBe(state.doc.firstChild?.child(1));
  expect(copy.doc.textContent).toBe("ABBC");
});
it("does not remove a list wrapper or unwrap its only item when copying", () => {
  const list = schema.node(
    "bulletList",
    null,
    schema.node("listItem", null, p("A")),
  );
  const state = EditorState.create({
    doc: schema.node("doc", null, [list, p("B")]),
  });
  const copy = blockMove(
    state,
    blockSource(state.doc, 2, [])!,
    { at: state.doc.content.size },
    true,
  )!;
  copy.doc.check();
  expect(copy.doc.textContent).toBe("ABA");
  expect(copy.doc.firstChild).toBe(list);
  expect(copy.doc.lastChild?.type).toBe(list.type);
});
it("keeps all blocks for every top-level source, range and gap", () => {
  const ids = ["A", "B", "C", "D", "E"];
  const state = make(...ids);
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j <= ids.length; j++) {
      const range = ids.slice(i, j);
      const source = blockSource(state.doc, i * 3, range)!;
      for (let k = 0; k <= ids.length; k++) {
        const tr = blockMove(state, source, { at: k * 3 });
        if (k >= i && k <= j) {
          expect(tr).toBeNull();
          continue;
        }
        const rest = ids.filter((id) => !range.includes(id));
        rest.splice(k < i ? k : k - range.length, 0, ...range);
        tr!.doc.check();
        expect(tr!.doc.textContent).toBe(rest.join(""));
      }
    }
});

function mixedRows(first: number, last: number) {
  const list = schema.node(
    "bulletList",
    null,
    ["B", "C", "D", "E"].map((label) =>
      schema.node("listItem", null, p(label)),
    ),
  );
  const doc = schema.node("doc", null, [p("A"), list, p("F"), p("G")]);
  const rows = documentRows(doc);
  const selection = MarqueeRows.between(doc, rows[first].from, rows[last].to);
  return {
    state: EditorState.create({ doc, selection, plugins: [history()] }),
    rows,
    selection,
  };
}

it.each([
  [0, 2, "ABC", "DEFG"],
  [1, 2, "BC", "ADEFG"],
  [3, 5, "DEF", "ABCG"],
  [1, 4, "BCDE", "AFG"],
] as const)(
  "only copies or removes selected visible rows %i through %i",
  (a, b, part, rest) => {
    const { state, selection } = mixedRows(a, b);
    expect(
      selection
        .content()
        .content.textBetween(0, selection.content().content.size, ""),
    ).toBe(part);
    const tr = changeRows(state, selection, "delete")!;
    tr.doc.check();
    expect(tr.doc.textContent).toBe(rest);
    expect(
      undo(state.apply(tr), (t) => expect(t.doc.eq(state.doc)).toBe(true)),
    ).toBe(true);
  },
);

it("inserts a mixed selection into the untouched portion of its list without dropping either edge", () => {
  const { state, rows, selection } = mixedRows(0, 2);
  const tr = moveMarquee(state, selection, { at: rows[4].from }, false)!;
  tr.doc.check();
  expect(tr.doc.textContent).toBe("DABCEFG");
  expect(
    undo(state.apply(tr), (t) => expect(t.doc.eq(state.doc)).toBe(true)),
  ).toBe(true);
});

it("moves every item outside a list without leaving an empty bullet", () => {
  const { state, rows, selection } = mixedRows(1, 4);
  const tr = moveMarquee(state, selection, { at: rows[6].from }, false)!;
  tr.doc.check();
  expect(tr.doc.textContent).toBe("AFBCDEG");
  expect(tr.doc.childCount).toBe(4);
  expect(tr.doc.child(2).childCount).toBe(4);
});

it("moves two items in place or copies them with one history entry", () => {
  const { state, rows, selection } = mixedRows(1, 2);
  for (const copy of [true, false]) {
    const tr = moveMarquee(state, selection, { at: rows[4].to }, copy)!;
    tr.doc.check();
    expect(tr.doc.textContent).toBe(copy ? "ABCDEBCFG" : "ADEBCFG");
    expect(
      undo(state.apply(tr), (t) => expect(t.doc.eq(state.doc)).toBe(true)),
    ).toBe(true);
  }
});
