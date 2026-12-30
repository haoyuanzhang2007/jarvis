import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { TableKit } from "@tiptap/extension-table/kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { blocksToMarkdown, markdownToTipTap } from "@/lib/markdown";
import { normalizePasteHtml } from "@/lib/paste";
import { cleanClipboardHtml } from "./page-editor-clipboard";
import { BlockIds } from "./extensions/block-ids";
import { listForRow } from "./list-edit";
import { pasteListText, pasteMarkdownText, retainPasteAnchor } from "./list-paste";
import { pasteTextLines } from "./literal-paste";
import { wholeBlockSelection } from "./whole-block-selection";

const schema = getSchema([
  StarterKit,
  TaskList,
  TaskItem.configure({ nested: true }),
]);
const state = EditorState.create({ schema, plugins: [history()] });

describe("structured Markdown clipboard", () => {
  const core = getSchema([StarterKit, TableKit, BlockIds]);
  const before = EditorState.create({
    doc: core.node("doc", null, [
      core.node("paragraph", { id: "original" }),
      core.node("paragraph", { id: "next" }, core.text("After")),
    ]),
    plugins: [history()],
  });
  const mixed = "## Title\r\n\r\n**First**\r\n\r\n> quoted\r\n\r\n- One\r\n- Two";

  it("keeps the original deep link, quoted content, marks, ending caret and one undo", () => {
    const next = before.apply(pasteTextLines(before, mixed)!);
    expect(next.doc.toString()).toBe(
      'doc(heading("Title"), paragraph(bold("First")), blockquote(paragraph("quoted")), bulletList(listItem(paragraph("One")), listItem(paragraph("Two"))), paragraph("After"))',
    );
    expect(next.doc.firstChild?.attrs).toMatchObject({ id: "original", level: 2 });
    expect(next.doc.lastChild).toBe(before.doc.lastChild);
    expect(next.selection.$from.parent.textContent).toBe("Two");
    expect(undo(next, tr => expect(tr.doc.eq(before.doc)).toBe(true))).toBe(true);
  });

  it("replaces selected blocks with a table and resumes on a fresh line", () => {
    const selection = wholeBlockSelection(before, { anchorId: "original", headId: "original" })!;
    const selected = before.apply(before.tr.setSelection(selection));
    const tr = pasteTextLines(selected, "A | B\n---|:---:\n**3** | 4")!;
    expect(tr.doc.firstChild?.firstChild?.firstChild?.type.name).toBe("tableHeader");
    expect(tr.doc.firstChild?.lastChild?.firstChild?.toString()).toBe('tableCell(paragraph(bold("3")))');
    expect(tr.selection.$from.parent).toBe(tr.doc.child(1));
    expect(tr.doc.child(1).content.size).toBe(0);
    expect(tr.doc.lastChild).toBe(before.doc.lastChild);
  });

  it("keeps source code's language, indentation and literal markup", () => {
    const tr = pasteTextLines(before, "```ts\n  const a = '**bold**';\n\n  fn()\n```")!;
    expect(tr.doc.firstChild?.type.name).toBe("codeBlock");
    expect(tr.doc.firstChild?.attrs.language).toBe("ts");
    expect(tr.doc.firstChild?.textContent).toBe("  const a = '**bold**';\n\n  fn()");
    expect(tr.doc.firstChild?.firstChild?.marks).toEqual([]);
  });

  it("rejects ambiguous, lossy or unsupported inputs and in-paragraph or nested targets", () => {
    for (const text of [
      "# comment\nvalue", "USD 20\n\nUSD 30", "## title\n- item\n```js\ncode",
      "## Title\n- A\n![photo](file:///tmp/private)", "- one\n![photo](file:///tmp/private)",
      "## Title\n- [[page:123|name]]", "## Title\n- A\nB\tC", "## Title\n#### Other",
      "a|b\n--|--\n1|2|3", "a|b\n--|--\n1|2\n" + "x".repeat(66000),
    ]) expect(pasteMarkdownText(before, text)).toBeNull();
    expect(pasteMarkdownText(state, "a|b\n--|--\n1|2")).toBeNull();
    expect(pasteMarkdownText(before.apply(before.tr.insertText("x")), mixed)).toBeNull();
    const nested = before.apply(pasteListText(before, "- A\n- ")!);
    expect(pasteMarkdownText(nested, mixed)).toBeNull();
  });
});

describe("outline clipboard", () => {
  it("keeps the blank block's deep link only on the first inserted block", () => {
    const core = getSchema([StarterKit, BlockIds]);
    const blank = core.node("paragraph", { id: "anchor" });
    const initial = EditorState.create({ doc: core.node("doc", null, blank) });
    const tr = pasteListText(initial, "- First\n  - Child\n4. Second")!;
    expect(tr.doc.childCount).toBe(2);
    expect(tr.doc.child(0).attrs.id).toBe("anchor");
    expect(tr.doc.child(1).attrs.id).toBeFalsy();
    const formatted = core.node("paragraph", null, core.text("Link", [core.mark("link", { href: "https://example.org" })]));
    const kept = retainPasteAnchor(blank, formatted);
    expect(kept.content).toBe(formatted.content);
    expect(kept.attrs.id).toBe("anchor");
    expect(retainPasteAnchor(kept, formatted)).toBe(formatted);
  });

  it("uses the actual destination of a nested link, including an address used as its label", () => {
    const tr = pasteListText(state, "- See\n\t- [https://example.org](https://example.org/article)\n\t- www.example.org")!;
    const hrefs: string[] = [];
    tr.doc.descendants(node => {
      for (const mark of node.marks) if (mark.type.name === "link") hrefs.push(mark.attrs.href);
    });
    expect(hrefs).toEqual(["https://example.org/article", "https://www.example.org"]);
    expect(tr.getMeta("preventAutolink")).toBe(true);
    expect(tr.getMeta("uiEvent")).not.toBe("paste");
  });

  it("pastes multiline list items and preserves the order of their children", () => {
    const source = "- first  \n  next\n  7. child\n\n  after\n- last";
    const pasted = pasteListText(state, source)!;
    pasted.doc.check();
    expect(blocksToMarkdown(pasted.doc.toJSON().content)).toBe(source);
    expect(pasted.selection.$from.parent.textContent).toBe("last");
  });

  it("preserves tabs, spaces, mixed tasks, numbered starts and marks through a JSON reload", () => {
    const text = "- A\n\t4. **B**\n    - [x] C\n    - D\n\t5. E\n- [ ] F\n- G";
    const tr = pasteListText(state, text)!;
    expect(tr.getMeta("paste")).toBe(true);
    const next = state.apply(tr);
    const doc = schema.nodeFromJSON(next.doc.toJSON());
    doc.check();
    expect(doc.textContent).toBe("ABCDEFG");
    expect(blocksToMarkdown(doc.toJSON().content)).toBe(
      text.replaceAll("\t", "  "),
    );
    expect(next.selection.$from.parent.textContent).toBe("G");
    expect(
      undo(next, (revert) => expect(revert.doc.eq(state.doc)).toBe(true)),
    ).toBe(true);
  });

  it("copies only the selected numbered item and its child subtree", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: markdownToTipTap("4. A\n5. B\n  - C\n6. D"),
    });
    const row = listForRow(doc, 1 + doc.child(0).child(0).nodeSize)!;
    expect(blocksToMarkdown([row.toJSON()])).toBe("5. B\n  - C");
  });

  it("replaces an empty list item, without inserting a phantom parent", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: markdownToTipTap("- A\n- "),
    });
    const caret = 3 + doc.child(0).child(0).nodeSize;
    const inList = EditorState.create({
      doc,
      selection: TextSelection.create(doc, caret),
    });
    const next = pasteListText(inList, "- B\n  - C")!;
    next.doc.check();
    expect(blocksToMarkdown(next.doc.toJSON().content)).toBe("- A\n- B\n  - C");
  });

  it("leaves single lines, TSV, prose, selections and nonblank paragraphs to ordinary paste", () => {
    for (const raw of [
      "- a",
      "A\tB\nC\tD",
      "- a\nb",
      "- a\t10\n- b\t20",
      "a\nb",
    ]) {
      expect(pasteListText(state, raw)).toBeNull();
    }
    const body = state.apply(state.tr.insertText("text"));
    expect(pasteListText(body, "- a\n- b")).toBeNull();
    expect(
      pasteListText(
        body.apply(body.tr.setSelection(TextSelection.create(body.doc, 1, 5))),
        "- a\n- b",
      ),
    ).toBeNull();
  });

  it("loads sanitized sibling sublists and checkbox runs into the real editor schema", () => {
    const html =
      '<ul><li>parent</li><ol start="7"><li>child</li></ol>' +
      '<li><input type="checkbox" checked>done</li><li>next</li></ul>';
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: normalizePasteHtml(cleanClipboardHtml(html).html).blocks,
    });
    doc.check();
    expect(blocksToMarkdown(doc.toJSON().content)).toBe(
      "- parent\n  7. child\n- [x] done\n- next",
    );
  });
});
