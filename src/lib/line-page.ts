import type { JSONContent } from "@tiptap/core";
import type { DocumentBody } from "./block-transfer";

type LineLocation = {
  /** Source document. With no destination it is also the new page's parent. */
  parentId: string;
  /** null places the linked page at the root of this workspace. */
  destinationId?: string | null;
};
export type LinePageRequest = LineLocation & {
  path: number[];
  sourceHash: string;
};
export type LinePageReceipt = LineLocation & {
  childId: string;
  versionId: string;
  path: number[];
  childRevision: string;
  undo: boolean;
};

export function lineTitle(node: JSONContent | undefined) {
  if (!node || (node.type !== "paragraph" && node.type !== "heading"))
    return null;
  const runs = node.content ?? [];
  if (
    !Array.isArray(runs) ||
    runs.some((item) => item?.type !== "text" || typeof item.text !== "string")
  )
    return null;
  const title = runs
    .map((item) => item.text)
    .join("")
    .trim();
  if (title.length > 500 || /[\r\n\u0000]/.test(title)) return null;
  return title;
}

export function replaceLineWithPage(
  body: DocumentBody,
  path: number[],
  childId: string,
) {
  if (!path.length || path.length > 64 || !childId) return null;
  const result = structuredClone(body);
  let node: JSONContent = result;
  for (const index of path) {
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      !Array.isArray(node.content) ||
      !node.content[index]
    )
      return null;
    node = node.content[index];
  }
  const title = lineTitle(node);
  if (!title) return null;
  const attrs = { ...node.attrs };
  delete attrs.level;
  delete attrs.toggleHeading;
  node.type = "paragraph";
  node.attrs = attrs;
  node.content = [
    { type: "mention", attrs: { type: "page", id: childId, label: title } },
  ];
  return { body: result, title };
}
