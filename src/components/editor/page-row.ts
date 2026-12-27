import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { buildBlockDeepLink } from "@/lib/deep-links";
import type { PageTreeNode } from "@/server/queries";

// Imported pages and /page use the same on-disk representation as a mention.
// Keep that representation for clipboard, backlinks and older documents.
function pageMention(node: PMNode | null) {
  if (node?.type.name !== "paragraph" || (node.childCount === 1 && node.firstChild?.isText)) return null;
  let mention: PMNode | null = null;
  let offset = 0;
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    // The @ picker adds a space so the user can continue typing. Ignore only
    // horizontal whitespace, never a line break, another atom or actual prose.
    if (child.text && /^[\t\p{Zs}]+$/u.test(child.text)) {
      if (!mention) offset += child.nodeSize;
      continue;
    }
    if (mention || child.type.name !== "mention" || child.attrs.type !== "page") return null;
    mention = child;
  }
  const id = mention?.attrs.id;
  return mention && typeof id === "string" && id ? { id, mention, offset } : null;
}

export function pageRowId(node: PMNode | null): string | null {
  return pageMention(node)?.id ?? null;
}

export function childPageRow(
  node: PMNode | null,
  pages: ReadonlyMap<string, PageTreeNode>,
  parentId?: string,
) {
  const id = pageRowId(node);
  const page = id && parentId ? pages.get(id) : null;
  return page?.type === "PAGE" && page.parentId === parentId ? page : null;
}

// Turning a page into text only changes this reference. Keep a clickable
// title, the original block ID and the child document, in one undo step.
export function pageRowToText(
  state: EditorState,
  at: number,
  page: PageTreeNode,
  workspaceSlug?: string,
) {
  if (at < 0 || at >= state.doc.content.size) return null;
  const row = pageMention(state.doc.nodeAt(at));
  const link = state.schema.marks.link;
  if (!row || row.id !== page.id || !link) return null;
  const href = buildBlockDeepLink(page.id, undefined, { workspaceSlug });
  const label = page.title || row.mention.attrs.label || "Untitled";
  const text = state.schema.text(label, [link.create({ href, target: null })]);
  const from = at + 1 + row.offset;
  return closeHistory(state.tr).replaceWith(from, from + row.mention.nodeSize, text);
}
