import { describe, expect, it, vi } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, redo, undo, undoDepth } from "@tiptap/pm/history";
import { AllSelection, EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { BlockIds, ensureBlockIds } from "./extensions/block-ids";
import { highlightBlocks, selectionHighlights } from "./extensions/block-highlights";
import { Bookmark } from "./extensions/bookmark";
import { copySelectedBlocks, hasUnloadedRows, pasteBlocks } from "./block-clipboard";
import { replaceSelectedBlocks, resumeAfterBookmark, wholeBlockSelection, WholeBlockSelection } from "./whole-block-selection";
import { createdBookmark, createdBookmarkId } from "./bookmark-preview";
import { blockCompositionPlugin, committedDocument, finishBlockComposition, startBlockComposition } from "./block-composition";
import { clipboardAddress, matchesPaste, pasteChoices, pasteLink } from "./paste-link";
import { pasteListText } from "./list-paste";

const schema = getSchema([StarterKit, BlockIds, Bookmark]);
const p = (id: string, text = id) => schema.node("paragraph", { id },
  text ? schema.text(text, [schema.mark("bold")]) : []);
const title = schema.node("heading", { id: "title", level: 2 }, schema.text("Title"));
const card = schema.node("bookmark", { id: "card", url: "https://example.org/jobs", title: "Jobs" });
const rows = [p("start"), title, card, p("note"), p("end")];
function page(content = rows) {
  const doc = schema.node("doc", null, content);
  const selection = content[0].isTextblock
    ? TextSelection.create(doc, content[0].content.size ? 2 : 1) : undefined;
  return EditorState.create({ doc, selection, plugins: [history()] });
}
const select = (state: EditorState, anchorId: string, headId = anchorId) =>
  state.apply(state.tr.setSelection(wholeBlockSelection(state, { anchorId, headId })!));

describe("atomic blocks covered by a text selection", () => {
  it("marks cards and dividers in either direction without entering block mode", () => {
    const first = p("a", "Alpha");
    const line = schema.node("horizontalRule");
    const { doc } = page([first, card, line, p("b", "Bravo")]);
    const at = first.nodeSize;
    for (const [a, b] of [[3, at + 5], [at + 5, 3]]) {
      const range = TextSelection.create(doc, a, b);
      const marks = selectionHighlights(doc, range).find();
      expect(marks.map(d => [d.from, d.to])).toEqual([[at, at + 1], [at + 1, at + 2]]);
      expect(range.anchor).toBe(a);
      expect(range.head).toBe(b);
    }
    expect(selectionHighlights(doc, new AllSelection(doc)).find()).toHaveLength(2);
    for (const range of [NodeSelection.create(doc, at), TextSelection.create(doc, 2, 4),
      TextSelection.create(doc, 3)]) {
      expect(selectionHighlights(doc, range).find()).toHaveLength(0);
    }
  });

  it("finds cards nested in an editable container without selecting its other children", () => {
    const group = schema.node("blockquote", null, [p("a"), card, p("b")]);
    const { doc } = page([p("before"), group, p("after")]);
    const decorations = selectionHighlights(doc, TextSelection.create(doc, 2, doc.content.size - 1));
    expect(decorations.find().map(d => doc.nodeAt(d.from))).toEqual([card]);
  });
});

describe("a freshly created bookmark", () => {
  const selected = () => {
    const s = page([card, p("empty", ""), title]);
    const after = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 2)));
    return after.apply(after.tr.setSelection(wholeBlockSelection(after, { anchorId: "card", headId: "card" }, true)!));
  };
  it("uses the committed ID only for the exact new top-level bookmark", () => {
    const s = page([card, p("empty", ""), title]);
    const after = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 2)));
    expect(createdBookmarkId(after, s.tr.setMeta(createdBookmark, 0))).toBe("card");
    expect(createdBookmarkId(after, s.tr.setMeta(createdBookmark, 1))).toBeNull();
    expect(createdBookmarkId(after, s.tr)).toBeNull();
    const nested = page([schema.node("blockquote", null, [card, p("empty", "")])]);
    const inner = nested.apply(nested.tr.setSelection(TextSelection.create(nested.doc, 3)));
    expect(createdBookmarkId(inner, nested.tr.setMeta(createdBookmark, 1))).toBeNull();
  });
  it("copies the card and composes on the line below, even after a preview arrives", () => {
    const s = selected();
    const updated = s.apply(s.tr.setNodeAttribute(0, "title", "美团招聘").setMeta("addToHistory", false));
    expect(updated.selection.content().content.firstChild?.attrs.title).toBe("美团招聘");
    const active = updated.reconfigure({ plugins: [history(), blockCompositionPlugin()] });
    const ime = active.apply(startBlockComposition(active)!);
    expect(committedDocument(ime).eq(updated.doc)).toBe(true);
    expect(ime.selection.from).toBe(2);
    expect(ime.selection.empty).toBe(true);
    let composing = ime.apply(ime.tr.insertText("中文").setMeta("composition", 1));
    expect(committedDocument(composing).eq(updated.doc)).toBe(true);
    finishBlockComposition({ get state() { return composing; },
      dispatch(tr: Transaction) { composing = composing.apply(tr); } } as unknown as EditorView);
    expect(composing.doc.child(1).textContent).toBe("中文");
    expect(composing.doc.child(1).attrs.id).toBe("empty");
    expect(composing.doc.childCount).toBe(3);
    expect(undoDepth(composing)).toBe(1);
    const typed = updated.apply(replaceSelectedBlocks(updated, "中文")!);
    expect(typed.doc.firstChild?.attrs.title).toBe("美团招聘");
    expect(typed.doc.child(1).textContent).toBe("中文");
    expect(undo(typed, tr => expect(typed.apply(tr).doc.eq(updated.doc)).toBe(true))).toBe(true);
  });
  it("does not turn deliberate block replacement into continuation", () => {
    const s = selected();
    const manual = select(s, "card");
    expect(s.selection.eq(manual.selection)).toBe(false);
    expect(resumeAfterBookmark(manual)).toBeNull();
    expect(manual.apply(replaceSelectedBlocks(manual, "文字")!).doc.firstChild?.textContent).toBe("文字");
  });
});

describe("IME over block selections", () => {
  function composer(first: string, last = first, content = rows) {
    const original = page(content);
    let state = original.reconfigure({ plugins: [history(), blockCompositionPlugin()] });
    const dispatch = (tr: Transaction) => { state = state.apply(tr); };
    dispatch(state.tr.insertText("X"));
    const prior = state.doc;
    state = select(state, first, last);
    dispatch(startBlockComposition(state)!);
    const input = (text: string) => {
      const { $from } = state.selection;
      const tr = state.tr.insertText(text, $from.start(), $from.end()).setMeta("composition", 1);
      dispatch(tr);
      expect(tr.getMeta("preventUpdate")).toBe(true);
      expect(committedDocument(state).eq(prior)).toBe(true);
    };
    return {
      input, prior, dispatch, original, get state() { return state; },
      finish() {
        finishBlockComposition({ get state() { return state; }, dispatch } as unknown as EditorView);
      },
    };
  }

  it.each([["note", "title"], ["title", "note"], ["card", "card"]])(
    "keeps pending text local and records one replacement for %s to %s", (a, b) => {
      const c = composer(a, b, a === "card" ? rows : [rows[0], title, p("middle"), rows[3], rows[4]]);
      c.input("x");
      c.input("xin'ci");
      c.input("新词");
      c.finish();
      const final = c.state.doc;
      expect(final.child(a === "card" ? 2 : 1).textContent).toBe("新词");
      expect(final.childCount).toBe(a === "card" ? 5 : 3);
      expect(undoDepth(c.state)).toBe(2);
      expect(undo(c.state, c.dispatch)).toBe(true);
      expect(c.state.doc.eq(c.prior)).toBe(true);
      expect(redo(c.state, c.dispatch)).toBe(true);
      expect(c.state.doc.eq(final)).toBe(true);
    },
  );

  it.each(["新词", ""])("keeps the group around a bookmark on an IME finish with %s", (value) => {
    const c = composer("note", "title");
    c.input("xin'ci");
    c.input(value);
    c.finish();
    expect(c.state.doc.eq(c.prior)).toBe(true);
    expect(c.state.selection).toBeInstanceOf(WholeBlockSelection);
    expect(c.state.selection.anchor).toBeGreaterThan(c.state.selection.head);
    expect(undoDepth(c.state)).toBe(1);
  });

  it("cancels without consuming an undo step or dropping earlier edits", () => {
    const c = composer("title", "note");
    c.input("ni");
    c.input("");
    c.finish();
    expect(c.state.doc.eq(c.prior)).toBe(true);
    expect(undoDepth(c.state)).toBe(1);
    expect(undo(c.state, c.dispatch)).toBe(true);
    expect(c.state.doc.eq(c.original.doc)).toBe(true);
    expect(startBlockComposition(c.state)).toBeNull();
  });
});

describe("keyboard and pointer block selections", () => {
  it("replaces closed ranges with a single link and keeps the conversion menu anchored to that link", () => {
    const state = select(page(), "note", "title");
    const url = "https://example.org/job?a=1";
    const { tr, match } = pasteLink(state, clipboardAddress(state, url + "\r\n"))!;
    const next = state.apply(tr);
    expect(next.doc.childCount).toBe(3);
    expect(next.doc.child(1).textContent).toBe(url);
    expect(next.doc.child(1).firstChild?.marks[0].attrs.href).toBe(url);
    expect(matchesPaste(next, { ...match, doc: next.doc })).toBe(true);
    expect(pasteChoices(next, { ...match, doc: next.doc })).toContain("bookmark");
    expect(next.doc.lastChild).toBe(rows[4]);
    const text = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 3)));
    expect(pasteLink(text, url)).toBeNull();
  });

  it("pastes an outline over a bookmark without modifying either neighbour", () => {
    const state = select(page(), "card");
    const next = state.apply(pasteListText(state, "- one\n- two")!);
    expect(next.doc.child(2).type.name).toBe("bulletList");
    expect(next.doc.child(2).childCount).toBe(2);
    expect(next.doc.child(1)).toBe(title);
    expect(next.doc.child(3)).toBe(rows[3]);
  });

  it.each([["title", "note"], ["note", "title"]])("exposes exactly the visible rows, %s to %s", (a, b) => {
    const state = select(page(), a, b);
    const slice = state.selection.content();
    expect(state.selection.visible).toBe(false);
    expect(state.selection.head < state.selection.anchor).toBe(a === "note");
    expect([slice.openStart, slice.openEnd]).toEqual([0, 0]);
    expect(slice.content.content).toEqual(rows.slice(1, 4));
    expect(state.apply(state.tr.deleteSelection()).doc.content.content).toEqual([rows[0], rows[4]]);
    expect(wholeBlockSelection(state, { anchorId: a, headId: "gone" })).toBeNull();
  });

  it("restores a text caret after opening a bookmark and after undo, without reviving a hidden selection", () => {
    const state = select(page(), "card");
    expect((state.selection as WholeBlockSelection).resume.eq(page().selection)).toBe(true);
    const after = state.apply(replaceSelectedBlocks(state, "改写🙂")!);
    expect(after.doc.child(2).textContent).toBe("改写🙂");
    expect(after.selection.$from.parentOffset).toBe("改写🙂".length);
    expect(undo(after, tr => {
      const restored = after.apply(tr);
      expect(restored.doc.eq(state.doc)).toBe(true);
      expect(restored.selection).toBeInstanceOf(TextSelection);
      expect(restored.selection.empty).toBe(true);
    })).toBe(true);
  });

  it("does not join or format the neighbours when typing across multiple selected rows", () => {
    const state = select(page(), "note", "title");
    const tr = replaceSelectedBlocks(state, "替换")!;
    expect(tr.doc.content.content).toEqual([rows[0], schema.node("paragraph", {}, schema.text("替换")), rows[4]]);
    expect(tr.selection.$from.parentOffset).toBe(2);
    expect(replaceSelectedBlocks(page(), "x")).toBeNull();
  });

  it("keeps a reversed range through a delayed bookmark preview, formatting and changes above it", () => {
    const s = select(page(), "note", "title");
    const cardPos = rows[0].nodeSize + title.nodeSize;
    const preview = s.apply(s.tr.setNodeAttribute(cardPos, "title", "Loaded").setMeta("addToHistory", false));
    const formatted = preview.apply(preview.tr.addMark(preview.selection.from, preview.selection.to, schema.mark("italic")));
    const next = formatted.apply(formatted.tr.insert(0, p("new")));
    expect(next.selection).toBeInstanceOf(WholeBlockSelection);
    expect(next.selection.head).toBeLessThan(next.selection.anchor);
    const selection = next.selection as WholeBlockSelection;
    expect(selection.content().content.content.map(n => n.attrs.id)).toEqual(["title", "card", "note"]);
    expect(highlightBlocks(next.doc, selection).find()).toHaveLength(3);
    expect(next.apply(next.tr.insertText("X", selection.from + 1)).selection).toBeInstanceOf(TextSelection);
    expect(next.apply(next.tr.setNodeAttribute(selection.from, "id", "other")).selection).toBeInstanceOf(TextSelection);
  });

  it("protects a cut with unread directory slots or a refused clipboard", () => {
    const state = select(page(), "title", "note");
    const parts = { ref: (n: typeof card) => n === card };
    expect(hasUnloadedRows(state.selection, parts)).toBe(true);
    expect(hasUnloadedRows(select(page(), "end").selection, parts)).toBe(false);
    const view = { state, editable: true, dispatch: vi.fn(), serializeForClipboard: vi.fn(() => ({
      dom: { firstElementChild: { setAttribute() {} }, querySelectorAll: () => [] },
      text: "title", slice: state.selection.content(),
    })) } as unknown as EditorView;
    const event = { type: "cut", clipboardData: { clearData() { throw new Error("denied"); } },
      preventDefault: vi.fn() } as unknown as ClipboardEvent;
    expect(copySelectedBlocks(view, event, "w", "p", parts)).toBe(true);
    expect(view.serializeForClipboard).not.toHaveBeenCalled();
    expect(copySelectedBlocks(view, event, "w", "p")).toBe(true);
    expect(view.dispatch).not.toHaveBeenCalled();
  });
});

describe("local structured clipboard", () => {
  it("pastes before the source without stealing its block links or losing rich content", () => {
    const state = page([p("blank", ""), ...rows]);
    const slice = select(state, "title", "note").selection.content();
    const target = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)));
    const tr = pasteBlocks(target, slice, false)!;
    tr.doc.check();
    let seed = 0;
    const { doc } = ensureBlockIds(tr.doc, () => "copy-" + (++seed));
    expect(doc.content.content.map(n => n.attrs.id)).toEqual(["blank", "copy-1", "copy-2", ...rows.map(n => n.attrs.id)]);
    expect(doc.firstChild?.attrs.level).toBe(2);
    expect(doc.child(1).attrs.url).toBe(card.attrs.url);
    expect(doc.child(2).firstChild?.marks[0].type.name).toBe("bold");
    expect(tr.selection.$from.parentOffset).toBe(4);
  });

  it("reuses missing anchors for a move, and gives a repeated paste a fresh identity", () => {
    const state = select(page(), "card");
    const slice = state.selection.content();
    const target = page([p("blank", "")]);
    const moved = target.apply(pasteBlocks(target, slice, true)!);
    expect(moved.doc.firstChild?.attrs.id).toBe("card");
    expect(moved.selection.$from.parent.type.name).toBe("paragraph");
    const next = pasteBlocks(moved, slice, true)!;
    expect(next.doc.firstChild?.attrs.id).toBe("card");
    expect(next.doc.child(1).attrs.id).not.toBe("card");
    expect(next.doc.lastChild?.type.name).toBe("paragraph");
  });

  it.each([true, false])("joins partial rows around a real bookmark in the middle of a sentence, cut %s", moved => {
    const source = page([p("a", "Alpha"), card, p("b", "Charlie")]);
    const piece = TextSelection.create(source.doc, 3, source.doc.resolve(0).posAtIndex(2) + 4);
    const slice = piece.content();
    expect([slice.openStart, slice.openEnd]).toEqual([1, 1]);
    const target = page([p("dest", "Echo")]);
    const body = target.apply(target.tr.setSelection(TextSelection.create(target.doc, 3)));
    const tr = pasteBlocks(body, slice, moved)!;
    tr.doc.check();
    expect(tr.doc.childCount).toBe(3);
    expect(tr.doc.firstChild?.textContent).toBe("Ecpha");
    expect(tr.doc.firstChild?.attrs.id).toBe("dest");
    expect(tr.doc.child(1).attrs.url).toBe(card.attrs.url);
    expect(tr.doc.child(1).attrs.id).toBe(moved ? "card" : null);
    expect(tr.doc.lastChild?.textContent).toBe("Chaho");
    expect(tr.doc.lastChild?.firstChild?.marks[0].type.name).toBe("bold");
    expect(tr.selection.$from.parentOffset).toBe(3);
  });

  it("defers inline-only slices and text inside code to their own handlers", () => {
    const state = page();
    const partial = TextSelection.create(state.doc, 2, 4).content();
    expect(pasteBlocks(state, partial, false)).toBeNull();
    const code = page([schema.node("codeBlock", {}, schema.text("abc"))]);
    expect(pasteBlocks(code, select(state, "title").selection.content(), false)).toBeNull();
  });
});
