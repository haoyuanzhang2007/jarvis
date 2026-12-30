import type { Node as PMNode } from "@tiptap/pm/model";
import { pageRowId } from "./page-row";

type Entry = { node: PMNode; pos: number };
type Features = {
  headings: Entry[];
  quotes: (Entry & { index: number })[];
  pageRows: Entry[];
  equations: Entry[];
  tabs: Entry[];
  singleIndents: number[];
  mirrors: Entry[];
  code: Entry[];
};

// Positions belong to an immutable ProseMirror document, never to a block
// id or an editor instance. All plugin passes for a given revision share
// this sparse index. Selection and metadata transactions reuse it as-is.
type Index = { readonly [K in keyof Features]: Readonly<Features[K]> };
const cache = new WeakMap<PMNode, Index>();

export function documentFeatures(doc: PMNode): Index {
  const previous = cache.get(doc);
  if (previous) return previous;
  const found: Features = {
    headings: [], quotes: [], pageRows: [], equations: [],
    tabs: [], singleIndents: [], mirrors: [], code: [],
  };
  doc.descendants((node, pos, parent, index) => {
    switch (node.type.name) {
      case "heading":
        found.headings.push({ node, pos });
        break;
      case "blockquote":
        if (parent === doc && node.attrs.size === "large") found.quotes.push({ node, pos, index });
        break;
      case "paragraph":
        if (pageRowId(node)) found.pageRows.push({ node, pos });
        break;
      case "inlineMath":
      case "blockMath":
        found.equations.push({ node, pos });
        break;
      case "tabSet":
        found.tabs.push({ node, pos });
        break;
      case "indentGroup":
        if (node.childCount === 1) found.singleIndents.push(pos);
        break;
      case "syncedBlock":
        found.mirrors.push({ node, pos });
        break;
      case "codeBlock":
        found.code.push({ node, pos });
        break;
    }
    // Plain paragraphs dominate long notes. Rich textblocks still need
    // traversal for inline equations, including those in lists and tables.
    return !(node.childCount === 1 && node.firstChild?.isText);
  });
  cache.set(doc, found);
  return found;
}

// Ordinary edits replace one block and reuse all its siblings. Avoid building
// two complete id lists and a joined string for every typed character.
export function sameTopLevelIds(previous: PMNode, next: PMNode) {
  const before = previous.content.content;
  const after = next.content.content;
  if (before.length !== after.length) return false;
  for (let i = 0; i < before.length; i++) {
    if (before[i] !== after[i] && before[i].attrs.id !== after[i].attrs.id) return false;
  }
  return true;
}
