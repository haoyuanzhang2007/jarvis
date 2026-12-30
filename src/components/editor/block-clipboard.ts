import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { AllSelection, NodeSelection, Selection, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { copyBlock } from "./block-commands";
import { listPart } from "./list-edit";
import { selectedItem } from "./list-selection";
import { continueAfterBlock } from "./line-edit";
import { retainPasteAnchor } from "./list-paste";
import { safeLink } from "./link-actions";
import { changeRows, MarqueeRows } from "./marquee-rows";
import { WholeBlockSelection } from "./whole-block-selection";
import { fillCells } from "./table-clipboard";
import { docToMarkdown } from "@/lib/blocks";

type LocalCopy = {
  token: string;
  workspaceId: string;
  cutFrom?: string;
  text: string;
  content: unknown;
};

// Only the latest copy in this window can restore editor-specific blocks.
// Never accept a document payload supplied by a clipboard or a web page.
const lastCopy = new WeakMap<Document, LocalCopy>();

export function hasUnloadedRows(selection: Selection, parts: { ref(node: PMNode): unknown }) {
  const { $from, to } = selection;
  let pending = false;
  $from.doc.nodesBetween($from.pos, to, node => {
    if (parts.ref(node)) pending = true;
    return false;
  });
  return pending;
}

export function copySelectedBlocks(
  view: EditorView, event: ClipboardEvent, workspaceId: string, pageId: string,
  parts?: { ref(node: PMNode): unknown } | null,
) {
  const { selection } = view.state;
  const cut = event.type === "cut";
  const data = event.clipboardData;
  // A directory slot looks like an empty paragraph. Never let native cut
  // delete its source when a document read has failed.
  if (!selection.empty && parts && hasUnloadedRows(selection, parts)) {
    event.preventDefault();
    return true;
  }
  const across = selection instanceof TextSelection && !selection.$from.sameParent(selection.$to);
  if (!data || view.composing || (cut && !view.editable) ||
      !(across || selection instanceof MarqueeRows || selectedItem(selection) || selection instanceof WholeBlockSelection || selection instanceof AllSelection ||
        (selection instanceof NodeSelection && selection.node.isBlock))) return false;

  let copied = selection.content();
  if (selectedItem(selection)) {
    const { $from, $to } = selection;
    const rows = $from.parent.content.content.slice($from.index(), $to.index());
    copied = new Slice(Fragment.from(listPart($from.parent, $from.index(), rows)), 0, 0);
  }
  const { dom, text: nativeText, slice } = view.serializeForClipboard(copied);
  if (!dom.firstElementChild || !slice.size) return false;
  const text = selectedItem(selection)
    ? docToMarkdown({ type: "doc", content: copied.content.toJSON() }, { inlineMarks: false })
    : nativeText;
  // Give other apps a working link in place of an empty atomic div.
  for (const el of dom.querySelectorAll("div[data-bookmark],div[data-embed]")) {
    const url = safeLink(el.getAttribute("url") ?? "");
    if (!url) continue;
    const p = dom.ownerDocument.createElement("p");
    const link = dom.ownerDocument.createElement("a");
    link.setAttribute("href", url);
    link.textContent = el.getAttribute("title") || url;
    p.append(link);
    el.replaceWith(p);
  }
  const token = globalThis.crypto?.randomUUID?.();
  if (!token) return false;
  dom.firstElementChild.setAttribute("data-jarvis-copy", token);
  event.preventDefault();
  try {
    data.clearData();
    data.setData("text/html", dom.innerHTML);
    data.setData("text/plain", text);
  } catch {
    // A denied clipboard write must leave the selection intact.
    return true;
  }
  lastCopy.set(view.dom.ownerDocument, {
    token, workspaceId, cutFrom: cut ? pageId : undefined, text, content: slice.toJSON(),
  });
  if (cut) {
    const tr = selection instanceof MarqueeRows ? changeRows(view.state,selection,"delete") :
      closeHistory(view.state.tr).deleteSelection();
    if (tr) view.dispatch(tr.setMeta("uiEvent","cut").scrollIntoView());
  }
  return true;
}

/** Copies get new IDs even when pasted *before* their source. Only a cut
 * pasted back to its original page may reuse a genuinely absent anchor. */
export function pasteBlocks(state: EditorState, slice: Slice, moved: boolean) {
  const { selection, doc } = state;
  const { $from } = selection;
  const partial = !!(slice.openStart || slice.openEnd);
  if (!slice.size || $from.parent.type.spec.code ||
      (partial && slice.content.childCount === 1 && slice.content.firstChild?.isTextblock)) return null;
  if (!partial && slice.content.childCount === 1 && slice.content.firstChild?.type.spec.tableRole === "table") {
    const grid = fillCells(state, slice.content.firstChild);
    if (grid) return grid.setMeta("paste", true).setMeta("preventAutolink", true).scrollIntoView();
  }
  const used = new Set<string>();
  if (moved) doc.forEach(node => { if (node.attrs.id) used.add(node.attrs.id); });
  const blank = selection.empty && $from.parent.type.name === "paragraph" && !$from.parent.content.size;
  const nodes = slice.content.content.map((node, i) => {
    if (moved && node.attrs.id && !used.has(node.attrs.id)) return node;
    const copy = copyBlock(node);
    return blank && i === 0 ? retainPasteAnchor($from.parent, copy) : copy;
  });
  if (!nodes.every(node => node.isBlock)) return null;
  const content = Fragment.fromArray(nodes);
  const tr = closeHistory(state.tr);
  if (partial && !blank) {
    // The first and last rows of a text selection are fragments. Let the
    // schema join them to the surrounding sentence and keep any full rows
    // between them (including bookmarks) as real nodes.
    tr.replaceSelection(new Slice(content, slice.openStart, slice.openEnd));
    return tr.docChanged
      ? tr.setMeta("paste", true).setMeta("preventAutolink", true).scrollIntoView()
      : null;
  }
  if (blank && $from.node(-1).canReplace($from.index(-1), $from.index(-1) + 1, content)) {
    tr.replaceWith($from.before(), $from.after(), content);
  } else {
    tr.replaceSelection(new Slice(content, 0, 0));
  }
  if (!tr.docChanged) return null;
  const end = tr.mapping.map(blank ? $from.after() : selection.to, 1);
  const last = nodes[nodes.length - 1];
  if (tr.doc.resolve(end).nodeBefore === last) {
    if (last.isAtom || last.type.spec.tableRole === "table") continueAfterBlock(tr, end - last.nodeSize);
    else tr.setSelection(Selection.near(tr.doc.resolve(end), -1));
  }
  return tr.setMeta("paste", true).setMeta("preventAutolink", true).scrollIntoView();
}

export function pasteLocalBlocks(view: EditorView, data: DataTransfer, workspaceId: string, pageId: string) {
  const cached = lastCopy.get(view.dom.ownerDocument);
  if (!cached || cached.workspaceId !== workspaceId || data.files.length ||
      !data.getData("text/html").includes(`data-jarvis-copy="${cached.token}"`) ||
      data.getData("text/plain").replace(/\r\n?/g, "\n") !== cached.text.replace(/\r\n?/g, "\n")) return false;
  let slice: Slice;
  try {
    slice = Slice.fromJSON(view.state.schema, cached.content);
    slice.content.forEach(node => node.check());
  } catch {
    // A smaller schema may not support every node. Use regular paste.
    return false;
  }
  const tr = pasteBlocks(view.state, slice, cached.cutFrom === pageId);
  if (!tr) return false;
  view.dispatch(tr);
  return true;
}
