import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import {
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Fragment } from "@tiptap/pm/model";
import { toast } from "sonner";
import {
  privateChatLink,
  conversationLink,
} from "@/lib/chat-import/share-link";
import { ImportProblem } from "@/lib/chat-import/transcript";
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
  if (!stillLinked(state, range)) return null;
  if (block.type === "chatShare") {
    const source = conversationLink(range.href);
    if (!source || source !== block.attrs?.url) return null;
  } else if (block.type !== "xPost" || !xPostLink(range.href)) return null;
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

async function loadChatCard(
  { workspaceId, pageId }: PostOptions,
  url: string,
  zh: boolean,
  signal: AbortSignal,
) {
  const [
    { readPasted, requestChat, readPrivate, hasPrivateReader },
    { conversationCard },
  ] = await Promise.all([
    import("@/components/chat-import/reader"),
    import("@/lib/chat-import/document"),
  ]);
  signal.throwIfAborted();
  if (privateChatLink(url)) {
    if (hasPrivateReader()) {
      const { chat, pictures } = await readPrivate(
        workspaceId,
        url,
        true,
        signal,
      );
      signal.throwIfAborted();
      const { attachPictures } = await import("@/lib/chat-import/captured");
      const card = await attachPictures(
        conversationCard(chat, zh),
        pictures,
        workspaceId,
        zh,
        signal,
      );
      if (card.attrs?.missing)
        toast.warning(
          zh
            ? "有附件未能保存，可从原对话查看。"
            : "Some attachments are available only in the original conversation.",
        );
      return card;
    }
    const { promptTranscript } =
      await import("@/lib/chat-import/private-dialog");
    const local = await promptTranscript(url, zh, signal);
    return loadIllustrations(conversationCard(local, zh));
  }
  const chat = await readPasted(workspaceId, url, "", signal);
  signal.throwIfAborted();
  if (
    chat.turns.some((t) =>
      t.unavailable?.some((k) => k === "image" || k === "table"),
    )
  ) {
    try {
      const { block } = await requestChat<{ block: RichNode | null }>(
        { action: "media", workspaceId, pageId, url, zh },
        signal,
      );
      signal.throwIfAborted();
      if (
        block?.type === "chatShare" &&
        block.attrs?.url === url &&
        block.attrs.messages === chat.turns.length
      )
        return loadIllustrations(block);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ImportProblem && error.issue === "denied")
        throw error;
      toast.warning(
        zh
          ? "附件未能载入，已保留正文和附件位置。"
          : "Media unavailable. Text and attachment positions were kept.",
      );
    }
  }
  return loadIllustrations(conversationCard({ ...chat, source: url }, zh));
  async function loadIllustrations(card: RichNode) {
    const { inlineTargets } = await import("@/lib/chat-import/media");
    const targets = inlineTargets(card);
    if (!targets.length) return card;
    const urls = [...new Set(targets.map((t) => t.url))].slice(0, 16);
    const loading = toast.loading(zh ? "正在保存对话图片…" : "Saving images…");
    try {
      const { copies } = await requestChat<{ copies: (string | null)[] }>(
        { action: "illustrations", workspaceId, pageId, urls },
        signal,
      );
      for (const { index, alt, url } of targets) {
        const src = copies[urls.indexOf(url)];
        if (src?.startsWith("/api/files/") && card.content)
          card.content[index] = {
            type: "image",
            attrs: { src, alt, mediaType: "image", align: "center" },
          };
      }
    } catch {
      signal.throwIfAborted();
    } finally {
      toast.dismiss(loading);
    }
    if (inlineTargets(card).length)
      toast.warning(
        zh
          ? "部分图片未载入，已保留原图链接。"
          : "Some images remain as links.",
      );
    return card;
  }
}

async function loadXCard(
  { workspaceId, pageId }: PostOptions,
  url: string,
  zh: boolean,
  textOnly: boolean,
  signal: AbortSignal,
): Promise<RichNode> {
  const response = await fetch("/api/import/x-post", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-latent-import": "xpost",
    },
    body: JSON.stringify({
      workspaceId,
      pageId,
      url,
      zh,
      textOnly,
    }),
    signal,
  });
  const data = await response.json();
  if (!response.ok || !data?.block)
    throw new XPostError(
      Object.hasOwn(errors, data?.error) ? data.error : "unavailable",
    );
  return data.block;
}

async function loadPost(
  editor: Editor,
  target: Anchor,
  options: PostOptions,
  textOnly: boolean,
) {
  const { pageId, locale } = options;
  const link = xPostLink(target.href);
  const chatURL = conversationLink(target.href);
  const zh = locale.startsWith("zh");
  if (
    (!link && !chatURL) ||
    editor.isDestroyed ||
    !editor.isEditable ||
    lockedEditors.has(pageId) ||
    !stillLinked(editor.state, target)
  )
    return;
  const range = { ...target };
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const loading = chatURL
    ? zh
      ? "正在读取 ChatGPT 对话和附件…"
      : "Reading ChatGPT conversation…"
    : zh
      ? "正在保存 X 帖子…"
      : "Saving X post…";
  const pending = toast.loading(loading, {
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
    const block = chatURL
      ? await loadChatCard(options, chatURL, zh, controller.signal)
      : await loadXCard(options, link!.url, zh, textOnly, controller.signal);
    if (
      controller.signal.aborted ||
      editor.isDestroyed ||
      !editor.isEditable ||
      lockedEditors.has(pageId)
    )
      return;
    const tr = replacePostLink(editor.state, range, block);
    if (!tr) throw new XPostError("save");
    stop();
    editor.view.dispatch(tr);
    editor.view.dispatch(closeHistory(editor.state.tr));
    const live = liveEditors.get(pageId);
    if (live?.editor === editor && !(await live.flush().catch(() => false)))
      toast.warning(
        zh
          ? "已插入草稿，请检查页面保存状态。"
          : "Saved to draft. Check the page’s save status.",
      );
  } catch (error) {
    if (
      controller.signal.aborted ||
      (error instanceof DOMException && error.name === "AbortError")
    )
      return;
    const issue = error instanceof XPostError ? error.issue : "unavailable";
    if (chatURL) {
      const large =
        issue === "large" ||
        (error instanceof ImportProblem && error.issue === "large");
      const denied = error instanceof ImportProblem && error.issue === "denied";
      const message = large
        ? zh
          ? "超出单页上限，已保留链接。请用 /ChatGPT 导入到新页面。"
          : "Page size limit reached. Link kept. Use /ChatGPT to import into a new page."
        : denied
          ? errors.access[zh ? 1 : 0]
          : error instanceof ImportProblem && error.issue === "private"
            ? zh
              ? "请切回 Jarvis 窗口重试。若登录窗口未打开，请重启开发版。"
              : "Return to Jarvis and retry. If the sign-in window does not open, restart the app."
            : privateChatLink(chatURL)
              ? zh
                ? "未读到完整对话，已保留链接。请确认登录的账号能打开这条对话。"
                : "Link kept. Check that the signed-in account can open this conversation."
              : zh
                ? "无法嵌入完整对话，已保留链接。请检查分享链接或用 /ChatGPT 导入正文。"
                : "Couldn’t embed the full conversation. Link kept. Check the share link or paste the text via /ChatGPT.";
      toast.error(
        message,
        large || denied
          ? {}
          : {
              action: {
                label: zh ? "重试" : "Retry",
                onClick: () => void loadPost(editor, range, options, false),
              },
            },
      );
      return;
    }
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
