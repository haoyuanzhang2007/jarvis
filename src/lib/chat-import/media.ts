import { csvToMatrix } from "../serialize";
import type { RichNode } from "../blocks";

export type ShareAsset = {
  turn: number;
  slot: number;
  kind: "image" | "table";
  id: string;
  title: string;
};
export type ResolvedMedia = Map<number, Map<number, RichNode>>;

// Imported cells are literal content, never evaluated formulas or markup.
export function chatTable(text: string, tsv = false): RichNode {
  if (text.length > 180000 || /[\u0000\ufffd]/.test(text)) throw Error("table");
  const rows = csvToMatrix(text, tsv ? "\t" : ",", true, 4000);
  const width = rows[0]?.length;
  if (
    !width ||
    width > 64 ||
    rows.length > 1000 ||
    rows.some((row) => row.length !== width)
  )
    throw Error("table");
  return {
    type: "table",
    content: rows.map((row, i) => ({
      type: "tableRow",
      content: row.map((value) => ({
        type: i === 0 ? "tableHeader" : "tableCell",
        content: [
          {
            type: "paragraph",
            content: value ? [{ type: "text", text: value }] : [],
          },
        ],
      })),
    })),
  };
}

export const inlinePicture = (url: unknown): url is string =>
  typeof url === "string" &&
  /^https:\/\/images\.openai\.com\/static-rsc-\d+\/[A-Za-z0-9_-]{16,1600}(?:\?purpose=inline)?$/.test(
    url,
  );

// Only imported standalone illustration links, never URLs embedded in prose or code.
export function inlineTargets(card: RichNode) {
  const result: { index: number; url: string; alt: string }[] = [];
  card.content?.forEach((block, index) => {
    if (block.type !== "paragraph" || block.content?.length !== 1) return;
    const text = block.content[0],
      url = text.marks?.find((m) => m.type === "link")?.attrs?.href;
    if (inlinePicture(url))
      result.push({
        index,
        url,
        alt: (text.text === url ? "ChatGPT" : text.text || "ChatGPT").slice(
          0,
          240,
        ),
      });
  });
  return result;
}
