/**
 * B86 — export/serialize fidelity (HTML + Markdown), red-first.
 *
 * Pure unit pins over `src/lib/serialize.ts` (HTML: `blockHtml`/`inlineHtml`/
 * `docToHtml`/`pageToHtml`; Markdown: `pageToMarkdown`) and `docToMarkdown`
 * in `src/lib/blocks.ts` (the page Markdown export path), plus
 * `markdownToDoc` where it consumes what the exporters emit (round-trip).
 * Trace: B23 audit → `docs/specs/import-export.md` §2.1 (D23.6),
 * requirements R23.13 / R23.14. Explicit expect lists, no snapshots.
 *
 * Red-first evidence: the first revision of this file asserted the
 * SPEC-DESIRED behavior (plus deliberate control mismatches) and failed
 * 14/19 against the current tree. That red run
 * is what proves each assertion below bites.
 *
 * Remaining known gaps have explicit pins. Media captions now have positive
 * checks for export, escaping and re-import.
 *
 * Off-limits honored: export routes + format allowlist (B91 — the
 * unknown-format→400 contract lives in `src/lib/export-format.ts` and
 * `api/export/*`, deliberately not asserted here) and importers
 * (B71 — `src/server/actions/import.ts`).
 */

import { describe, expect, it } from "vitest";
import { docToHtml, markdownToDoc, pageToHtml, pageToMarkdown } from "@/lib/serialize";
import { docToMarkdown, type BlockDoc, type RichNode } from "@/lib/blocks";

/* ---------------------------------- fixtures ---------------------------------- */

const text = (t: string): RichNode => ({ type: "text", text: t });
const para = (...content: RichNode[]): RichNode => ({ type: "paragraph", content });
const heading = (level: number | undefined, t: string): RichNode => ({
  type: "heading",
  ...(level === undefined ? {} : { attrs: { level } }),
  content: [text(t)],
});
const doc = (...content: RichNode[]): BlockDoc => ({ type: "doc", content });

const tableDoc = (): BlockDoc =>
  doc({
    type: "table",
    content: [
      {
        type: "tableRow",
        content: [
          { type: "tableHeader", content: [para(text("Name"))] },
          { type: "tableHeader", content: [para(text("Qty"))] },
        ],
      },
      {
        type: "tableRow",
        content: [
          { type: "tableCell", content: [para(text("Widget <big>"))] },
          { type: "tableCell", content: [para(text("3"))] },
        ],
      },
    ],
  });

const imageDoc = (): BlockDoc =>
  doc({
    type: "image",
    attrs: { src: "/api/files/1.png", alt: 'A <red> & "blue"', caption: "My caption" },
  });

/* ------------------------------- heading levels ------------------------------- */

describe("B86 heading levels", () => {
  it("HTML: renders h1-h6 verbatim with matching close tags", () => {
    const html = docToHtml(
      doc(
        heading(1, "One"),
        heading(2, "Two"),
        heading(3, "Three"),
        heading(4, "Four"),
        heading(5, "Five"),
        heading(6, "Six"),
      ),
    );
    for (const [level, label] of [[1, "One"], [2, "Two"], [3, "Three"], [4, "Four"], [5, "Five"], [6, "Six"]] as const) {
      expect(html).toContain(`<h${level}>${label}</h${level}>`);
    }
    expect(html).not.toContain("<h7>");
    expect(html.split("\n")).toHaveLength(6);
  });

  it("HTML: clamps out-of-range and missing levels into h1..h6", () => {
    const html = docToHtml(doc(heading(0, "Zero"), heading(9, "Nine"), heading(undefined, "NoLevel")));
    expect(html).toContain("<h1>Zero</h1>");
    expect(html).toContain("<h6>Nine</h6>");
    expect(html).toContain("<h1>NoLevel</h1>");
    expect(html).not.toContain("<h0>");
    expect(html).not.toContain("<h9>");
  });

  it("Markdown: emits #..###### with the same clamping", () => {
    const md = docToMarkdown(doc(heading(1, "One"), heading(6, "Six"), heading(0, "Zero"), heading(9, "Nine")));
    expect(md).toBe("# One\n\n###### Six\n\n# Zero\n\n###### Nine");
  });

  it("Markdown: pageToMarkdown titles the page as a single H1", () => {
    expect(pageToMarkdown("My page", doc(para(text("body"))))).toBe("# My page\n\nbody\n");
  });

  it("retains all six heading levels on export and re-import", () => {
    const original = doc(...[1, 2, 3, 4, 5, 6].map((level) => heading(level, "Level " + level)));
    expect(markdownToDoc(docToMarkdown(original))).toEqual(original);
  });
});

/* --------------------------------- lang / dir --------------------------------- */

describe("B86 pageToHtml lang/dir", () => {
  it("KNOWN GAP (R23.14): standalone shell pins lang=en and no dir attribute", () => {
    const html = pageToHtml("A < B & C", doc(para(text("x"))));
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<meta charset="utf-8"/>');
    expect(html).toContain("<title>A &lt; B &amp; C</title>");
    // Current: lang is hardcoded "en" (serialize.ts pageToHtml) and dir is
    // never emitted. Desired (R23.14): lang + dir="rtl" derived from the
    // exporting user's locale. Red run asserted /<html[^>]*\bdir="/ and failed.
    expect(html).toContain('<html lang="en">');
    expect(html).not.toMatch(/<html[^>]*\bdir=/);
  });
});

/* ------------------------------------ math ------------------------------------ */

describe("B86 math handling", () => {
  it("KNOWN GAP (R23.13): inline math renders as <code>, LaTeX escaped", () => {
    const html = docToHtml(
      doc(para(text("a "), { type: "inlineMath", attrs: { latex: "E=mc^2 & more < less" } }, text(" b"))),
    );
    // Current (serialize.ts inlineHtml): inlineMath → <code>latex</code>.
    // Desired (R23.13): <span class="math-literal">…</span> (+ optional
    // KaTeX reference). Red run asserted the span and failed.
    expect(html).toBe("<p>a <code>E=mc^2 &amp; more &lt; less</code> b</p>");
  });

  it("KNOWN GAP (R23.13): block math renders as <div class=\"math\">, LaTeX escaped", () => {
    const html = docToHtml(doc({ type: "blockMath", attrs: { latex: "\\frac{a}{b} < x" } }));
    // Current: <div class="math">. Desired (R23.13 names inline AND block
    // math): span.math-literal. Red run asserted the span and failed.
    expect(html).toBe('<div class="math">\\frac{a}{b} &lt; x</div>');
  });

  it("Markdown: math exports as $inline$ and $$block$$", () => {
    const md = docToMarkdown(
      doc(
        para(text("a "), { type: "inlineMath", attrs: { latex: "E=mc^2" } }, text(" b")),
        { type: "blockMath", attrs: { latex: "\\frac{a}{b}" } },
      ),
    );
    expect(md).toBe("a $E=mc^2$ b\n\n$$\n\\frac{a}{b}\n$$");
  });

  it("restores inline, adjacent and display equations without treating code as math", () => {
    const original = doc(
      para(text("before "), { type: "inlineMath", attrs: { latex: "E=mc^2" } }, text(" after")),
      para(text("x"), { type: "inlineMath", attrs: { latex: "\\sqrt{y}" } }, text("z")),
      { type: "blockMath", attrs: { latex: "\\frac{a}{b}\n+ c" } },
      { type: "blockMath", attrs: { latex: "x\n\ny" } },
    );
    expect(markdownToDoc(docToMarkdown(original))).toEqual(original);
    expect(markdownToDoc("$10 and $20").content[0]).toEqual(para(text("$10 and $20")));
    expect(markdownToDoc("`$x$`").content[0].content?.[0]?.marks).toEqual([{ type: "code" }]);
  });
});

/* -------------------------------- table fidelity ------------------------------ */

describe("B86 table fidelity", () => {
  it("HTML: nested table>tbody>tr>th/td structure with escaped cell text", () => {
    const html = docToHtml(tableDoc());
    expect(html).toBe(
      '<table><tbody><tr><th><p>Name</p></th><th><p>Qty</p></th></tr>' +
        '<tr><td><p>Widget &lt;big&gt;</p></td><td><p>3</p></td></tr></tbody></table>',
    );
    expect(html).not.toContain("&amp;lt;");
  });

  it("emits contiguous GFM rows and restores the table on import", () => {
    const md = docToMarkdown(tableDoc());
    expect(md).toBe("| Name | Qty |\n| --- | --- |\n| Widget <big> | 3 |");
    expect(markdownToDoc(md)).toEqual(tableDoc());
  });

  it("retains blank cells, escaped pipes, marks and the following paragraph", () => {
    const md = "| A |  | C |\n| --- | --- | --- |\n|  | a \\| b | **text** |\n|  |  |  |\n\nAfter";
    const parsed = markdownToDoc(md);
    expect(parsed.content.map(n => n.type)).toEqual(["table", "paragraph"]);
    expect(parsed.content[0].content?.map(row => row.content?.length)).toEqual([3, 3, 3]);
    expect(docToMarkdown(parsed)).toBe(md);
  });

  it("recovers tables saved by the old exporter with a blank line after each row", () => {
    const old = "| Name | Qty |\n\n| --- | --- |\n\n| Widget <big> | 3 |";
    expect(markdownToDoc(old)).toEqual(tableDoc());
  });
});

describe("Markdown source round trips", () => {
  it("preserves fence length, blank code lines and presentation settings", () => {
    const original = doc({
      type: "codeBlock",
      attrs: { language: "md", lineNumbers: true, wrap: true, caption: "Markdown" },
      content: [text("first\n\n\n" + "```" + "\nlast")],
    });
    expect(markdownToDoc(docToMarkdown(original))).toEqual(original);
    expect(markdownToDoc("~~~js\n\n~~~").content[0].content).toEqual([]);
  });

  it("retains a pull quote, nested outline and explicit line breaks", () => {
    const original = doc({
      type: "blockquote", attrs: { size: "large" },
      content: [
        para(text("First"), { type: "hardBreak" }, text("next")),
        ...markdownToDoc("- Parent\n  - Child").content,
      ],
    });
    expect(markdownToDoc(docToMarkdown(original))).toEqual(original);
  });

  it("keeps a title and list together on export after Tab indentation", () => {
    const original = doc({
      type: "indentGroup",
      content: [heading(4, "Topic"), ...markdownToDoc("4. Parent\n  - [x] Child").content],
    });
    expect(markdownToDoc(docToMarkdown(original))).toEqual(original);
  });

  it("keeps matching parentheses in a destination and only one mark on an autolink label", () => {
    const href = "https://example.org/wiki/Topic_(one)";
    const linked = (value: string) => ({ type: "text", text: value, marks: [{ type: "link", attrs: { href } }] });
    const original = doc(para(linked("Read")), para(linked("https://example.org")));
    expect(markdownToDoc(docToMarkdown(original))).toEqual(original);
  });
});

/* ---------------------------- image alt / caption ----------------------------- */

describe("B86 image alt/caption round-trip", () => {
  it("escapes image attributes exactly once", () => {
    const html = docToHtml(imageDoc());
    expect(html).toContain('<img src="/api/files/1.png" alt="A &lt;red&gt; &amp; &quot;blue&quot;"');
    expect(html).not.toContain("&amp;lt;");
  });

  it("preserves the visible caption in HTML", () => {
    const html = docToHtml(imageDoc());
    expect(html).toContain("<figcaption>My caption</figcaption>");
    expect(html).toContain("</figure>");
  });

  it("includes the caption as a Markdown image title", () => {
    const md = docToMarkdown(imageDoc());
    expect(md).toBe('![A <red> & "blue"](/api/files/1.png "My caption")');
  });

  it("re-imports exported Markdown as an image with its caption", () => {
    expect(markdownToDoc(docToMarkdown(imageDoc()))).toEqual(imageDoc());
  });
});

/* ------------------------------ unknown-node fallback ------------------------- */

describe("B86 unknown-node fallback", () => {
  it("KNOWN GAP (R23.13 wording): unknown block renders children bare, no data-block-type", () => {
    // blockHtml's default: joins readable children with NO wrapper. R23.13's
    // parenthetical claims the default already emits
    // <div data-block-type="…"> — it does not (spec wording ahead of code).
    // Red run asserted the wrapper and failed.
    const html = docToHtml(doc({ type: "futureBlock", attrs: { foo: 1 }, content: [para(text("child"))] }));
    expect(html).toBe("<p>child</p>");
    expect(html).not.toContain("data-block-type");
  });

  it("empty/absent doc renders an empty fragment", () => {
    expect(docToHtml({ type: "doc" })).toBe("");
    expect(docToHtml(null)).toBe("");
  });
});
