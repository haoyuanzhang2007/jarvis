import { describe, it, expect } from "vitest";
import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { history, undo } from "@tiptap/pm/history";
import StarterKit from "@tiptap/starter-kit";
import { BlockIds } from "./extensions/block-ids";
import { TabSet } from "./extensions/tabs";
import {
  choosePanel,
  dropIntoPanel,
  editPanels,
  makePanel,
  panelAt,
  tabsKey,
  tabVisibility,
} from "./tab-edit";
import { tabInfo, linkedTab, nextTabLabel, tabArrow } from "@/lib/article-tabs";
import { blocksToHtml } from "@/lib/html-export";
import { docToHtml } from "@/lib/serialize";
import { docToMarkdown, prosemirrorToText } from "@/lib/blocks";
import { docToMarkdownFidelity } from "@/lib/markdown-fidelity";
import { blocksToMarkdown } from "@/lib/markdown";
import { normalizePasteHtml } from "@/lib/paste";
import { cleanClipboardHtml } from "./page-editor-clipboard";

const schema = getSchema([StarterKit, BlockIds, TabSet]);
const para = (text: string) =>
  schema.nodes.paragraph.create(null, text ? schema.text(text) : null);
const first = para("Introduction");
const second = para("Next");
const make = () =>
  schema.nodes.tabSet.create({ id: "group" }, [
    schema.nodes.tabPanel.create(
      { label: "Overview", tabId: "a" },
      para("First panel"),
    ),
    schema.nodes.tabPanel.create(
      { label: "Ask <me>", tabId: "b" },
      schema.nodes.heading.create({ level: 2 }, schema.text("Second panel")),
    ),
    makePanel(schema, "Tab 3"),
  ]);
const start = first.nodeSize + second.nodeSize;
function setup() {
  return EditorState.create({
    schema,
    doc: schema.nodes.doc.create(null, [first, second, make()]),
    plugins: [tabVisibility("en"), history()],
  });
}
const current = (state: EditorState, pos = start) =>
  tabsKey.getState(state)?.active.get(pos);

describe("article tabs", () => {
  it("keeps visibility out of the document, follows selections and preserves it when text moves", () => {
    let state = setup();
    const tr = state.tr;
    expect(choosePanel(tr, start, 2, true)).toBe(true);
    expect(tr.docChanged).toBe(false);
    state = state.apply(tr);
    expect(current(state)).toBe(2);
    expect(undo(state)).toBe(false);
    expect(tabsKey.getState(state)?.decorations.find().length).toBe(3);
    state = state.apply(state.tr.insertText("Saved"));
    const set = state.doc.child(2);
    expect(set.child(2).textContent).toBe("Saved");
    const next = TextSelection.create(state.doc, panelAt(set, start, 1) + 2);
    state = state.apply(state.tr.setSelection(next));
    expect(current(state)).toBe(1);
    state = state.apply(state.tr.insertText("A", 1));
    expect(current(state, start + 1)).toBe(1);
    expect(state.doc.child(2).child(1)).toBe(set.child(1));
  });

  it("preserves rich panels, identity, undo, and the last panel", () => {
    let state = setup();
    const tr = state.tr;
    const item = state.doc.child(2).child(1);
    expect(
      editPanels(tr, start, 1, { type: "move", index: 1, target: 0 }),
    ).toBe(0);
    state = state.apply(tr);
    expect(current(state)).toBe(0);
    expect(state.doc.child(2).child(0)).toBe(item);
    expect(
      undo(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.child(2).child(1).eq(item)).toBe(true);
    const edits = state.tr;
    expect(
      editPanels(edits, start, 1, {
        type: "update",
        index: 1,
        label: " 潮汐 ",
        icon: "🌊",
      }),
    ).toBe(1);
    expect(edits.doc.child(2).child(1).attrs).toMatchObject({
      label: "潮汐",
      icon: "🌊",
      tabId: "b",
    });
    expect(editPanels(edits, start, 1, { type: "remove", index: 0 })).toBe(0);
    expect(editPanels(edits, start, 0, { type: "remove", index: 1 })).toBe(0);
    expect(
      editPanels(edits, start, 0, { type: "remove", index: 0 }),
    ).toBeNull();
    expect(edits.doc.child(2).firstChild?.firstChild?.type.name).toBe(
      "heading",
    );
    expect(
      editPanels(edits, start, 0, { type: "insert", label: "Notes" }),
    ).toBe(1);
    edits.doc.check();
  });

  it("moves a range into an empty panel as one action without leaving a blank paragraph", () => {
    let state = setup();
    const before = state.doc;
    const tr = state.tr;
    const drop = panelAt(before.child(2), start, 2) + 2;
    expect(dropIntoPanel(tr, start, 1, drop, () => true)).toBe(true);
    expect(tr.docChanged).toBe(false);
    expect(dropIntoPanel(tr, 0, 2, drop, () => true)).toBe(true);
    state = state.apply(tr);
    state.doc.check();
    expect(state.doc.childCount).toBe(1);
    expect(current(state, 0)).toBe(2);
    const group = state.doc.child(0);
    expect(group.child(2).childCount).toBe(2);
    expect(group.child(2).child(1)).toBe(second);
    expect(
      undo(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.eq(before)).toBe(true);
  });
  it("handles tab-specific links and bidirectional keyboard navigation", () => {
    const tabs = make().content.content.map((p, i) => tabInfo(p.attrs, i));
    expect(
      linkedTab("https://local.invalid/page?tab=b#group", "group", tabs),
    ).toBe(1);
    expect(
      linkedTab("https://local.invalid/page?tab=b#different", "group", tabs),
    ).toBe(-1);
    expect(tabArrow("ArrowLeft", 0, 3, false)).toBe(2);
    expect(tabArrow("ArrowLeft", 0, 3, true)).toBe(1);
    expect(tabArrow("End", 0, 3, true)).toBe(2);
    expect(nextTabLabel(["Notes", "Tab 3"], "en")).toBe("Tab 4");
    expect(nextTabLabel(["公式"], "zh-CN")).toBe("标签 2");
  });
  it("keeps panel labels searchable and expands inactive contents on export", () => {
    const doc = setup().doc.toJSON();
    expect(prosemirrorToText(doc)).toContain("Ask <me>");
    for (const html of [docToHtml(doc), blocksToHtml(doc.content)]) {
      expect(html).toContain("<summary>Ask &lt;me&gt;</summary>");
      expect(html).toContain("Second panel");
      expect(html).not.toContain("<me>");
    }
    for (const md of [
      docToMarkdown(doc),
      docToMarkdownFidelity(doc),
      blocksToMarkdown(doc.content),
    ]) {
      expect(md).toContain("**Overview**");
      expect(md).toContain("First panel");
      expect(md).toContain("Second panel");
      expect(md).toContain("Tab 3");
    }
  });
  it("round trips copied panels with math, a bounded interactive spec and no executable DOM", () => {
    const spec = JSON.stringify({
      version: 1,
      kind: "html",
      title: "Sample",
      source: "<b>Test</b>",
      state: { step: 4 },
    })
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    const clean = cleanClipboardHtml(
      '<div data-tab-set="" data-pm-slice="0 0 []"><div data-tab-panel="" data-tab-key="first" data-tab-name="Math"><p>A <span data-type="inline-math" data-latex="a+b"></span></p><div data-type="block-math" data-latex="x^2"></div></div><div data-tab-panel="" data-tab-key="first" data-tab-name="Explore"><section data-latent-visual="' +
        spec +
        '" onclick="evil()"><pre>fallback</pre></section></div></div>',
    );
    expect(clean.html).not.toContain("onclick");
    const result = normalizePasteHtml(clean.html);
    const a = result.blocks[0],
      one = a.content?.[0],
      two = a.content?.[1];
    expect(a.type).toBe("tabSet");
    expect(one?.attrs?.tabId).not.toEqual(two?.attrs?.tabId);
    expect(one?.content?.[0].content?.[1]).toMatchObject({
      type: "inlineMath",
      attrs: { latex: "a+b" },
    });
    expect(one?.content?.[1]).toMatchObject({
      type: "blockMath",
      attrs: { latex: "x^2" },
    });
    expect(two?.content?.[0]).toMatchObject({
      type: "interactiveVisual",
      attrs: { source: "<b>Test</b>", state: { step: 4 } },
    });
  });
});
