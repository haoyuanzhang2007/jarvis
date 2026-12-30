import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Mathematics } from "@tiptap/extension-mathematics";
import { TableKit } from "@tiptap/extension-table/kit";
import { ChatShare } from "@/components/editor/extensions/chat-share";
import { equationLayout } from "../equation-layout";
import { displayRows } from "./share-stream";
import { conversationCard } from "./document";
import { validConversation } from "./transcript";

const schema = getSchema([StarterKit, Mathematics, TableKit, ChatShare]);
const source = "https://chatgpt.com/share/12345678-1234-5678-9012-123456789abc";
const card = (body: string) => {
  const node = schema.nodeFromJSON(
    conversationCard(
      {
        title: "Test",
        source,
        missing: 0,
        turns: [{ role: "assistant", body }],
      },
      true,
    ),
  );
  node.check();
  return node;
};

describe("shared ChatGPT rich content", () => {
  it("joins consecutive numbers without renumbering a jump or a restart", () => {
    const node = card("7. A\n\n8. B\n\n12. C\n\n1. D");
    expect(node.childCount).toBe(4);
    expect(node.child(1).attrs.start).toBe(7);
    expect(node.child(1).childCount).toBe(2);
    expect(node.child(2).attrs.start).toBe(12);
    expect(node.child(3).attrs.start).toBe(1);
  });

  it("preserves literal code, decimals, currency, large integers and formula delimiters", () => {
    const raw =
      "n = 9007199254740993\n\nprint('  $x$  |  -3.141592653589793  ')";
    const node = card(
      [
        "从 $12.50 到 $45，-1.2e-8，0.000001%，9007199254740993。",
        "```python filename=calc.py",
        raw,
        "```",
        "> Result **42** and `$100`",
      ].join("\n"),
    );
    expect(node.child(1).textContent).toBe(
      "从 $12.50 到 $45，-1.2e-8，0.000001%，9007199254740993。",
    );
    expect(node.child(2).type.name).toBe("codeBlock");
    expect(node.child(2).attrs.language).toBe("python");
    expect(node.child(2).textContent).toBe(raw);
    expect(node.child(3).type.name).toBe("blockquote");
    expect(node.child(3).textContent).toBe("Result 42 and $100");
  });

  it("keeps pipes in formulas and code inside the original table cell", () => {
    const node = card(
      [
        "| P | Shell | Cost |",
        "| --- | --- | --- |",
        "| \\(P(A|B)\\) | `a | b` | $7.00 |",
        "| $|x|$ | `a\\|b` | $8.25 |",
      ].join("\n"),
    );
    const table = node.child(1);
    expect(table.type.name).toBe("table");
    for (let i = 0; i < 3; i++) expect(table.child(i).childCount).toBe(3);
    expect(table.child(1).child(0).child(0).child(0).attrs.latex).toBe(
      "P(A|B)",
    );
    expect(table.child(1).child(1).textContent).toBe("a | b");
    expect(table.child(2).child(0).child(0).child(0).attrs.latex).toBe("|x|");
    expect(table.child(2).child(1).textContent).toBe("a|b");
    expect(table.child(2).child(2).textContent).toBe("$8.25");
  });

  it("renders multi-line display math without treating minus signs as lists", () => {
    const latex = "a^2\n- 2ab\n+ b^2";
    const node = card(
      ["\\[", latex, "\\]", "$$", "\\frac{1}{2}", "$$"].join("\n"),
    );
    expect(node.childCount).toBe(3);
    expect(node.child(1).attrs.latex).toBe(latex);
    for (const i of [1, 2]) {
      expect(node.child(i).type.name).toBe("blockMath");
      expect(equationLayout(node.child(i).attrs.latex, "block").html).toContain(
        "katex",
      );
    }
  });

  it("preserves the position of image-only questions and interactive files without persisting private identifiers", () => {
    const rows = [
      {
        frame: {
          role: "user",
          text: "",
          fileAttachments: [
            { kind: "image", sharedImage: { fileId: "private" } },
            { kind: "image", url: "blob:private" },
          ],
        },
      },
      {
        frame: {
          role: "assistant",
          publicPythonFiles: [{ kind: "table", target: "private" }],
        },
        source: { markdown: "Value 32" },
      },
    ];
    const chat = validConversation({
      ...displayRows({ rows }, "Report"),
      source,
    });
    const node = schema.nodeFromJSON(conversationCard(chat, true));
    node.check();
    expect(node.attrs.messages).toBe(2);
    expect(node.attrs.missing).toBe(3);
    expect(node.textContent).toMatch(/你图片 × 2.*ChatGPTValue 32交互表格/);
    expect(JSON.stringify(node.toJSON())).not.toContain("private");
    expect(node.child(1).lastChild?.marks[0].attrs.href).toBe(source);
  });
});
