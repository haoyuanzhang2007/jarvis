import { getSchema, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, it, expect } from "vitest";
import {
  choosePaste,
  clipboardAddress,
  localLink,
  matchesPaste,
  pasteChoices,
  pastedHref,
  pasteLink,
  webTitle,
} from "./paste-link";
import { Mention } from "./extensions/mention";
import { BlockIds } from "./extensions/block-ids";
import { IndentGroup } from "./extensions/indent-group";
import { docToMarkdown } from "@/lib/blocks";
const media = (name: string) =>
  Node.create({
    name,
    group: "block",
    atom: true,
    addAttributes() {
      return {
        url: { default: null },
        title: { default: null },
        provider: { default: null },
        host: { default: null },
      };
    },
  });
const schema = getSchema([
  StarterKit,
  BlockIds,
  Mention,
  IndentGroup,
  media("bookmark"),
  media("embed"),
]);
const p = (text = "") =>
  schema.node("paragraph", { id: "line" }, text ? schema.text(text) : []);
function editor(parent = p(), at = 1) {
  const doc = schema.node("doc", null, parent);
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, at),
    plugins: [history()],
  });
}
const address = "https://example.org/design/quick-start.html";
function paste(s = editor(), url = address) {
  const { tr, match } = pasteLink(s, url)!;
  const state = s.apply(tr);
  return { state, match: { ...match, doc: state.doc } };
}
describe("URL paste conversions", () => {
  it("trims one copied URL line without trimming prose, several lines or code", () => {
    const copied = "  " + address + "\r\n";
    expect(clipboardAddress(editor(), copied)).toBe(address);
    expect(clipboardAddress(editor(p(" \u3000")), copied)).toBe(address);
    expect(clipboardAddress(editor(p("before")), copied)).toBe(copied);
    expect(clipboardAddress(editor(schema.node("codeBlock")), copied)).toBe(copied);
    for (const raw of ["  notes\n", address + "\n" + address, "file:///tmp/x\n"]) {
      expect(clipboardAddress(editor(), raw)).toBe(raw);
    }
  });
  it.each(["tel:+1-555-0100", "mailto:hello@example.org?subject=Notes"])(
    "keeps %s clickable without offering a web bookmark or preview",
    (href) => {
      const { state, match } = paste(editor(), href);
      expect(matchesPaste(state, match)).toBe(true);
      expect(match.href).toBe(href);
      expect(pasteChoices(state, match)).toEqual(["link"]);
    },
  );

  it("normalizes www and local page addresses consistently over selected text", () => {
    expect(pastedHref("www.example.org/detail")).toBe("https://www.example.org/detail");
    expect(pastedHref("/w/home/notes#item")).toBe("/w/home/notes#item");
    expect(pastedHref("just words")).toBeNull();
  });

  it("leaves sentences and surrounding punctuation to the text parser", () => {
    for (const text of [address + "，见下文。", address + "!", "www.example.org/详情）", "https://example.org/a(b))"]) {
      expect(pastedHref(text)).toBeNull();
      expect(pasteLink(editor(), text)).toBeNull();
    }
  });

  it.each([
    ["www.example.org/文档", "https://www.example.org/文档"],
    ["https://example.org/a(b)?q=鱼#第一节", "https://example.org/a(b)?q=鱼#第一节"],
  ])("keeps the explicit destination and the conversion menu for %s", (raw, href) => {
    const before = editor();
    const { tr, match } = pasteLink(before, raw)!;
    const state = before.apply(tr);
    expect(match.href).toBe(href);
    expect(matchesPaste(state, { ...match, doc: state.doc })).toBe(true);
    expect(tr.getMeta("paste")).toBe(true);
    expect(tr.getMeta("uiEvent")).not.toBe("paste");
  });

  it("pastes immediately and keeps the next typed character out of the link", () => {
    const { state, match } = paste();
    expect(matchesPaste(state, match)).toBe(true);
    expect(state.doc.textContent).toBe(address);
    expect(pasteChoices(state, match)).toEqual(["link", "mention", "bookmark"]);
    const next = state.apply(state.tr.insertText("!"));
    expect(next.doc.firstChild?.lastChild?.marks).toHaveLength(0);
    expect(choosePaste(next, match, "bookmark")).toBeNull();
  });
  it("restores the link, then the original empty line in two individual undo steps", () => {
    const before = editor();
    const { state, match } = paste(before);
    let edited = state.apply(choosePaste(state, match, "bookmark")!);
    edited.doc.check();
    expect(edited.doc.firstChild?.attrs).toMatchObject({
      id: "line",
      title: "example.org",
      host: "example.org",
      url: address,
    });
    expect(edited.selection.$from.parent.type.name).toBe("paragraph");
    expect(undo(edited, (t) => (edited = edited.apply(t)))).toBe(true);
    expect(edited.doc.eq(state.doc)).toBe(true);
    expect(undo(edited, (t) => (edited = edited.apply(t)))).toBe(true);
    expect(edited.doc.eq(before.doc)).toBe(true);
  });
  it("shows the host before the first preview without guessing from a URL path", () => {
    const href = "https://jobs.example.org/web/position/detail?job=421#campus";
    const { state, match } = paste(editor(), href);
    const card = choosePaste(state, match, "bookmark")!.doc.firstChild!;
    expect(card.attrs).toMatchObject({ url: href, host: "jobs.example.org", title: "jobs.example.org" });
    const local = paste(editor(), "/w/personal/home");
    const linked = choosePaste(local.state, local.match, "bookmark", { title: "本地笔记", pageId: "home" });
    expect(linked?.doc.firstChild?.attrs.title).toBe("本地笔记");
  });
  it("keeps the next paste menu open while another bookmark receives metadata", () => {
    const { state, match } = paste();
    const ready = state.apply(choosePaste(state, match, "bookmark")!);
    const second = paste(ready, "https://example.org/two");
    const updated = second.state.apply(second.state.tr.setNodeAttribute(0, "title", "Article one"));
    expect(matchesPaste(updated, second.match)).toBe(true);
    const asCard = updated.apply(choosePaste(updated, second.match, "bookmark")!);
    expect(asCard.doc.firstChild?.attrs.title).toBe("Article one");
    expect(asCard.doc.child(1).attrs.url).toBe("https://example.org/two");
    const changed = updated.apply(updated.tr.setNodeAttribute(1, "id", "replacement"));
    expect(matchesPaste(changed, second.match)).toBe(false);
  });
  it.each(["paragraph", "heading"])("offers a bookmark on an otherwise blank %s", type => {
    const row = schema.node(type, { id: "line" }, schema.text("\u00a0 \u200b"));
    const { state, match } = paste(editor(row, 2), "https://example.org/detail?id=52&type=campus");
    expect(pasteChoices(state, match)).toContain("bookmark");
    const tr = choosePaste(state, match, "bookmark")!;
    expect(tr.doc.firstChild?.attrs).toMatchObject({ id: "line", url: match.href });
    expect(tr.selection.$from.parent.type.name).toBe("paragraph");
  });

  it("does not replace an inline object next to a URL", () => {
    const node = schema.node("mention", { id: "other" });
    const { state, match } = paste(editor(schema.node("paragraph", null, node)));
    expect(choosePaste(state, match, "bookmark")).toBeNull();
  });

  it("converts only the pasted line between soft breaks, with preview and undo", () => {
    const br = schema.node("hardBreak");
    const tail = schema.text("正文", [schema.mark("bold")]);
    const row = schema.node("paragraph", { id: "line" }, [schema.text("前文"), br, br, tail]);
    const { state, match } = paste(editor(row, 4));
    const tr = choosePaste(state, match, "bookmark")!;
    tr.doc.check();
    expect(tr.doc.firstChild?.attrs.id).toBe("line");
    expect(tr.doc.firstChild?.textContent).toBe("前文");
    expect(tr.doc.child(1).attrs.url).toBe(address);
    expect(tr.getMeta("jarvis:preview-bookmark")).toEqual({ at: 4, url: address });
    expect(tr.selection.$from.parent.firstChild?.eq(tail)).toBe(true);
    let edited = state.apply(tr);
    expect(undo(edited, t => (edited = edited.apply(t)))).toBe(true);
    expect(edited.doc.eq(state.doc)).toBe(true);
  });

  it("preserves the surrounding text and inline hyperlink on export", () => {
    const { state, match } = paste(editor(p("AB"), 2));
    expect(pasteChoices(state, match)).toEqual(["link", "mention"]);
    const changed = choosePaste(state, match, "mention")!;
    expect(changed.doc.textContent).toBe("AQuick startB");
    expect(docToMarkdown(changed.doc.toJSON())).toBe(
      "A[Quick start](" + address + ")B",
    );
    expect(changed.doc.firstChild?.child(1).marks[0].attrs.class).toBe(
      "latent-link-mention",
    );
    expect(choosePaste(state, match, "bookmark")).toBeNull();
  });
  it("resolves only same-workspace, visible local targets as live references", () => {
    const pages = new Map([["a", { title: "Inbox" }]]);
    const origin = "http://127.0.0.1:3200";
    const home = origin + "/w/personal/a";
    for (const href of [
      "/w/other/a",
      home + "?v=view",
      "https://else.invalid/w/personal/a",
      "/w/personal/unknown",
      "/w/personal/x/a",
    ])
      expect(localLink(href, origin, "personal", pages)).toBeNull();
    for (const href of [home, home + "#row"]) {
      const ref = localLink(href, origin, "personal", pages);
      const { state, match } = paste(editor(), href);
      expect(
        choosePaste(state, match, "mention", ref)?.doc.firstChild?.firstChild
          ?.attrs,
      ).toMatchObject(
        href === home
          ? { type: "page", id: "a", label: "Inbox" }
          : { type: "block", id: "row", pageId: "a" },
      );
    }
  });
  it("avoids code, invalid URLs, moved carets and non-embeddable hosts", () => {
    for (const raw of [
      "",
      "javascript:alert(1)",
      "//malicious.test",
      "https://a b",
      address + "\n",
      "https://a:b@x.invalid",
      "file:///home",
    ])
      expect(pasteLink(editor(), raw)).toBeNull();
    expect(pasteLink(editor(schema.node("codeBlock")), address)).toBeNull();
    const { state, match } = paste();
    expect(choosePaste(state, match, "embed")).toBeNull();
    expect(
      choosePaste(
        state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1))),
        match,
        "mention",
      ),
    ).toBeNull();
    const movie = paste(
      editor(),
      "https://www.youtube.com/watch?v=abcdefghijk",
    );
    expect(
      choosePaste(movie.state, movie.match, "embed")?.doc.firstChild?.attrs
        .provider,
    ).toBe("youtube");
    expect(webTitle(new URL("https://example.org/%E2%80%AEdoc"))).toBe(
      "example.org",
    );
  });
  it("does not remove the primary line of a list item or an indent group", () => {
    const group = schema.node("indentGroup", null, [p(), p("Note")]);
    const { state, match } = paste(editor(group, 2));
    expect(pasteChoices(state, match)).toEqual(["link", "mention"]);
    const list = schema.node("bulletList", null, [
      schema.node("listItem", null, p()),
    ]);
    const row = paste(editor(list, 3));
    expect(choosePaste(row.state, row.match, "bookmark")).toBeNull();
  });
});
