import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import {
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Fragment } from "@tiptap/pm/model";
import { toast } from "sonner";
import { MAX_PAGE_CONTENT_BYTES } from "@/lib/validation";
import { XPostError, xPostLink, type XPostIssue } from "@/lib/x-post";
import { liveEditors, lockedEditors } from "@/lib/live-pages";
import type { RichNode } from "@/lib/blocks";
import { matchesPaste, type PasteTarget } from "./paste-link";

export type PostOptions = {
  workspaceId: string;
  pageId: string;
  locale: string;
};
type Anchor = Omit<PasteTarget, "doc">;

function stillLinked(state: EditorState, range: Anchor) {
  if (
    range.from < 1 ||
    range.to > state.doc.content.size ||
    range.from >= range.to
  )
    return false;
  const fragment = state.doc.slice(range.from, range.to).content;
  const text = fragment.firstChild;
  return (
    fragment.childCount === 1 &&
    text?.text === range.raw &&
    text.marks.some(
      (mark) => mark.type.name === "link" && mark.attrs.href === range.href,
    )
  );
}

/** Split only the paragraph that held the link. The original block id
 * follows any prefix text. Leave a place to type after a terminal card. */
export function replacePostLink(
  state: EditorState,
  range: Anchor,
  block: RichNode,
) {
  if (!stillLinked(state, range) || block.type !== "xPost") return null;
  const { doc, schema } = state;
  const $from = doc.resolve(range.from),
    $to = doc.resolve(range.to);
  const line = $from.parent;
  if (!line.isTextblock || !$from.sameParent($to) || line.type.spec.code)
    return null;
  const before = line.content.cut(0, $from.parentOffset);
  const after = line.content.cut($to.parentOffset);
  const parent = $from.node(-1),
    index = $from.index(-1);
  const card = schema.nodeFromJSON(block);
  const nodes = [];
  const keepLine =
    !!before.size || !parent.canReplaceWith(index, index + 1, card.type);
  if (keepLine) nodes.push(line.copy(before));
  nodes.push(
    keepLine
      ? card
      : card.type.create(
          { ...card.attrs, id: line.attrs.id || card.attrs.id },
          card.content,
        ),
  );
  const next = parent.maybeChild(index + 1);
  if (after.size)
    nodes.push(line.type.create({ ...line.attrs, id: null }, after));
  else if (!next?.isTextblock) nodes.push(schema.nodes.paragraph.create());
  const fragment = Fragment.fromArray(nodes);
  if (!parent.canReplace(index, index + 1, fragment)) return null;
  const pos = $from.before();
  const tr = closeHistory(state.tr).replaceWith(pos, $from.after(), fragment);
  tr.doc.check();
  if (
    new TextEncoder().encode(JSON.stringify(tr.doc.toJSON())).length >
    MAX_PAGE_CONTENT_BYTES
  )
    throw new XPostError("large");
  // The fetch can finish while the user is editing either side of the URL.
  // A whole-paragraph replacement would otherwise map both ends of their
  // selection to the end of the new paragraph, even for untouched text.
  const selection = state.selection;
  if (
    selection instanceof TextSelection &&
    selection.to >= $from.start() &&
    selection.from <= $from.end()
  ) {
    const nextStart =
      pos + (keepLine ? nodes[0].nodeSize : 0) + card.nodeSize + 1;
    const map = (point: number) => {
      if (point < $from.start() || point > $from.end())
        return tr.mapping.map(point);
      if (point <= range.from && keepLine) return point;
      return nextStart + Math.max(0, point - range.to);
    };
    tr.setSelection(
      TextSelection.create(tr.doc, map(selection.anchor), map(selection.head)),
    );
    if (selection.empty)
      tr.setStoredMarks(
        selection.from >= range.from && selection.from <= range.to
          ? []
          : state.storedMarks,
      );
  }
  return tr;
}

const errors: Record<XPostIssue, [string, string]> = {
  link: ["Use a link to a single X post.", "请输入 X 的单条帖子链接。"],
  access: [
    "You need editing access to this local page.",
    "请在可编辑的本地页面中插入。",
  ],
  destination: ["This page is no longer editable.", "当前页面已无法编辑。"],
  unavailable: [
    "Couldn’t load this public X post. The link was kept.",
    "无法读取这条公开帖子，已保留原链接。",
  ],
  empty: [
    "No content to insert in this mode.",
    "没有可插入的内容，已保留原链接。",
  ],
  picture: [
    "Some images couldn’t be saved. The link was kept.",
    "部分图片无法保存，已保留原链接。",
  ],
  large: [
    "This post exceeds the size limit.",
    "内容超过大小限制，已保留原链接。",
  ],
  save: [
    "Couldn’t save the X post. The link was kept.",
    "无法保存帖子，已保留原链接。",
  ],
};

export async function importPastedPost(
  editor: Editor,
  target: PasteTarget,
  options: PostOptions,
) {
  if (
    editor.isDestroyed ||
    !editor.isEditable ||
    !matchesPaste(editor.state, target)
  )
    return;
  editor.view.focus();
  await loadPost(editor, target, options, false);
}

async function loadPost(
  editor: Editor,
  target: Anchor,
  options: PostOptions,
  textOnly: boolean,
) {
  const { pageId, workspaceId, locale } = options;
  const link = xPostLink(target.href);
  const zh = locale.startsWith("zh");
  if (
    !link ||
    editor.isDestroyed ||
    !editor.isEditable ||
    lockedEditors.has(pageId) ||
    !stillLinked(editor.state, target)
  )
    return;
  const range = { ...target };
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const pending = toast.loading(zh ? "正在保存 X 帖子…" : "Saving X post…", {
    cancel: { label: zh ? "取消" : "Cancel", onClick: cancel },
  });
  const track = ({ transaction: tr }: { transaction: Transaction }) => {
    if (!tr.docChanged) return;
    range.from = tr.mapping.map(range.from, 1);
    range.to = tr.mapping.map(range.to, -1);
    if (!stillLinked(editor.state, range)) cancel();
  };
  const stop = () => {
    editor.off("transaction", track);
    editor.off("destroy", cancel);
  };
  editor.on("transaction", track);
  editor.on("destroy", cancel);
  try {
    const response = await fetch("/api/import/x-post", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-latent-import": "xpost",
      },
      body: JSON.stringify({
        workspaceId,
        pageId,
        url: link.url,
        zh,
        textOnly,
      }),
      signal: controller.signal,
    });
    const data = await response.json();
    if (!response.ok || !data?.block)
      throw new XPostError(
        Object.hasOwn(errors, data?.error) ? data.error : "unavailable",
      );
    if (
      controller.signal.aborted ||
      editor.isDestroyed ||
      !editor.isEditable ||
      lockedEditors.has(pageId)
    )
      return;
    const tr = replacePostLink(editor.state, range, data.block);
    if (!tr) throw new XPostError("save");
    stop();
    editor.view.dispatch(tr);
    editor.view.dispatch(closeHistory(editor.state.tr));
    const live = liveEditors.get(pageId);
    if (live?.editor === editor && !(await live.flush().catch(() => false)))
      toast.warning(
        zh
          ? "已插入草稿，请检查页面保存状态。"
          : "The post is in the draft. Check the page’s save status.",
      );
  } catch (error) {
    if (controller.signal.aborted) return;
    const issue = error instanceof XPostError ? error.issue : "unavailable";
    const partial = !textOnly && (issue === "picture" || issue === "large");
    toast.error(errors[issue][zh ? 1 : 0], {
      action: {
        label: partial
          ? zh
            ? "仅插入文字"
            : "Text only"
          : zh
            ? "重试"
            : "Retry",
        onClick: () =>
          void loadPost(editor, range, options, partial || textOnly),
      },
    });
  } finally {
    stop();
    toast.dismiss(pending);
  }
}
