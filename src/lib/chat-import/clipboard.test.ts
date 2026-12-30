import { expect, it } from "vitest";
import { copiedMarkdown, combineSnapshots } from "./clipboard";
import { inlineTargets, inlinePicture } from "./media";
import { conversationCard } from "./document";
import { conversationFromText } from "./transcript";

const source =
  "https://chatgpt.com/g/g-p-11-course/c/12345678-1234-5678-9012-123456789abc";
const sample = (x: string, y: string) =>
  [
    "Choice A?Choice B?",
    "<img>",
    "" + x,
    "B",
    y,
    "Result:",
    String.raw`\\[ O=${x}X\_{\text{a}}+${y}Y \\]`,
  ].join("\n\n");
const first = copiedMarkdown(sample("0.80", "0.20"));
const other = copiedMarkdown(sample("0.20", "0.80"));
const url =
  "https://images.openai.com/static-rsc-4/1234567890abcdefgh?purpose=inline";
it("preserves two turns, both interactive states, TeX and the image at its original position", () => {
  const merged = combineSnapshots(first, other)!;
  expect(merged).toContain("&lt;img&gt;");
  expect(merged).not.toContain("<img>");
  expect(merged).toContain("width:80%");
  expect(merged).toContain("<sub>a</sub>");
  expect(merged).toContain("width:20%");
  const body = [
    "你说：",
    "问题",
    "ChatGPT 说：",
    merged,
    "[Books.](" + url + ")",
    String.raw`\\[ O=X\_{i} \\]`,
    "```mermaid\nflowchart TD\nA --> B\n```",
    "你说：",
    "追问",
    "ChatGPT 说：",
    "继续",
  ].join("\n\n");
  const card = conversationCard(
    { ...conversationFromText(copiedMarkdown(body)), source },
    true,
  );
  expect(card.attrs?.messages).toBe(4);
  expect(inlineTargets(card).map((t) => t.url)).toEqual([url]);
  expect(
    card.content
      ?.filter((n) => n.type === "interactiveVisual")
      .map((n) => n.attrs?.kind),
  ).toEqual(["html", "mermaid"]);
  expect(card.content?.find((n) => n.type === "blockMath")?.attrs?.latex).toBe(
    "O=X_{i}",
  );
});
it("declines unmatched observations and preserves code samples", () => {
  expect(combineSnapshots(first, first)).toBeUndefined();
  expect(combineSnapshots(first, other.replace("B?", "Z?"))).toBeUndefined();
  const code = "```python\n" + sample("0.1", "0.4") + "\n```";
  expect(copiedMarkdown(code)).toBe(code);
  expect(inlinePicture(url.replace(".com/", ".com.evil/"))).toBe(false);
  expect(inlinePicture(url + "&referrer=other")).toBe(false);
});
it("renders only complete numeric matrices and cleans leading spaces outside code", () => {
  const fence = "```heatmap-tsv\n\tA\tB\nrow\t0.30\t0.70\n```";
  expect(copiedMarkdown(fence)).toContain("0.30</td>");
  expect(copiedMarkdown(fence.replace("0.30", "?"))).toContain("heatmap-tsv");
  expect(copiedMarkdown("&#x20;Lesson")).toBe("Lesson");
});
