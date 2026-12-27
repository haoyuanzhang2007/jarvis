"use client";

import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { usePostFold } from "@/components/x-post/use-post-fold";
import type { DOMOutputSpec } from "@tiptap/pm/model";
import {
  linkBlockAttrs,
  LinkBlockForm,
  useLinkEditing,
} from "../link-block-actions";
import { XPostSource } from "@/components/x-post/source";
import { XPostMark } from "@/components/x-post/mark";
import { xPostLink } from "@/lib/x-post";
import { closeHistory } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import { importPastedPost, type PostOptions } from "../x-post-insert";

export { importPastedPost };

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    xPost: { setXPost: () => ReturnType };
  }
}

// Only /x starts empty. A pasted link skips this field entirely.
function PostInput(props: NodeViewProps & { options: PostOptions }) {
  const { editor, node, getPos, options } = props;
  const [editing, setEditing] = useLinkEditing(props);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const zh = options.locale.startsWith("zh");
  const title = zh ? "嵌入 X 帖子" : "Embed X post";
  const submit = () => {
    const link = xPostLink(value);
    if (!link) {
      setError(
        zh
          ? "请粘贴单条公开 X 帖子的链接。"
          : "Paste a link to a single public X post.",
      );
      return;
    }
    const pos = getPos();
    if (
      pos === undefined ||
      editor.isDestroyed ||
      !editor.isEditable ||
      !editor.state.doc.nodeAt(pos)?.eq(node)
    )
      return;
    const { state, view } = editor;
    const raw = link.url;
    const mark = state.schema.marks.link.create({
      href: raw,
      target: "_blank",
    });
    const paragraph = state.schema.nodes.paragraph.create(
      { id: node.attrs.id },
      state.schema.text(raw, [mark]),
    );
    const tr = closeHistory(state.tr).replaceWith(
      pos,
      pos + node.nodeSize,
      paragraph,
    );
    const to = pos + 1 + raw.length;
    view.dispatch(
      tr
        .setSelection(TextSelection.create(tr.doc, to))
        .setMeta("preventAutolink", true),
    );
    view.focus();
    void importPastedPost(
      editor,
      { from: pos + 1, to, href: raw, raw, doc: editor.state.doc },
      options,
    );
  };
  return (
    <>
      <button
        className="x-post-entry focus-ring"
        type="button"
        aria-expanded={editing}
        contentEditable={false}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setEditing(true)}
      >
        <XPostMark width={27} height={27} />
        {title}
      </button>
      {editing && (
        <LinkBlockForm
          block={props}
          locale={options.locale}
          value={value}
          error={error}
          editing={false}
          compact={{ title, action: zh ? "链接" : "Link" }}
          placeholder={zh ? "粘贴 https://…" : "Paste in https://..."}
          onChange={(next) => {
            setValue(next);
            setError(null);
          }}
          onSubmit={submit}
          onDismiss={() => setEditing(false)}
        />
      )}
    </>
  );
}

// A short photo set stays together on the desktop. Long-form articles
// retain their inline media positions. These remain editable image nodes.
function gallerySize(node: NodeViewProps["node"]) {
  let count = 0,
    last = -1;
  for (let i = 0; i < node.childCount; i++) {
    const type = node.child(i).type.name;
    if (type === "heading" || type === "codeBlock") return;
    if (type !== "image") continue;
    if (last !== -1 && last !== i - 1) return;
    last = i;
    if (++count > 4) return;
  }
  return count > 1 ? count : undefined;
}

function XPostView(props: NodeViewProps & { options: PostOptions }) {
  const { node, options, editor, selected } = props;
  const link = xPostLink(node.attrs.url);
  const fold = usePostFold(props, options.pageId, link?.id);
  const zh = options.locale.startsWith("zh");
  const foldLabel = fold.closed
    ? zh
      ? "展开全文"
      : "Show more"
    : zh
      ? "收起全文"
      : "Show less";
  return (
    <NodeViewWrapper
      data-x-post={!link ? "empty" : node.attrs.quoted ? "quote" : "post"}
      data-block-id={node.attrs.id}
      className={link ? "x-post-card" : "x-post-slot"}
      data-selected={selected || undefined}
    >
      {link ? (
        <XPostSource
          attrs={node.attrs}
          link={link}
          locale={options.locale}
          onCollapse={fold.long && !fold.closed ? fold.toggle : undefined}
        />
      ) : (
        editor.isEditable && <PostInput {...props} />
      )}
      <div
        ref={fold.ref}
        id={fold.id}
        className="x-post-reading"
        data-x-fold={fold.long ? (fold.closed ? "closed" : "open") : undefined}
      >
        <NodeViewContent
          className="x-post-content"
          data-x-content=""
          data-x-gallery={gallerySize(node)}
          hidden={!link && !node.textContent}
        />
      </div>
      {fold.long && (
        <div contentEditable={false} className="x-post-footer">
          <button
            type="button"
            ref={fold.control}
            className="x-post-more focus-ring"
            aria-expanded={!fold.closed}
            aria-controls={fold.id}
            onClick={fold.toggle}
          >
            {foldLabel}
            <ChevronDown aria-hidden size={16} />
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}

const field = (name: string) => ({
  default: null,
  parseHTML: (element: HTMLElement) => element.getAttribute("data-x-" + name),
  renderHTML: (attrs: Record<string, unknown>) =>
    attrs[name] ? { ["data-x-" + name]: attrs[name] } : {},
});

// One parent in the page outline, real child blocks in the editor. The
// byline is UI chrome, never part of the annotatable text offsets.
export const XPost = Node.create<PostOptions>({
  name: "xPost",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  addOptions() {
    return { locale: "en", workspaceId: "", pageId: "" };
  },
  addAttributes() {
    return {
      url: field("url"),
      author: field("author"),
      avatar: field("avatar"),
      publishedAt: field("publishedAt"),
      quoted: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-x-post") === "quote",
        renderHTML: (attrs) => ({
          "data-x-post": attrs.quoted ? "quote" : "post",
        }),
      },
    };
  },
  parseHTML() {
    return [
      { tag: "article[data-x-post]", contentElement: "[data-x-content]" },
    ];
  },
  renderHTML({ HTMLAttributes, node }) {
    const link = xPostLink(node.attrs.url);
    const source: DOMOutputSpec = link
      ? [
          "a",
          { href: link.url, rel: "noopener noreferrer" },
          String(node.attrs.author || "@" + link.handle) + " · X",
        ]
      : ["span", {}, "X"];
    return [
      "article",
      mergeAttributes(HTMLAttributes),
      source,
      ["div", { "data-x-content": "" }, 0],
    ];
  },
  addCommands() {
    return {
      setXPost:
        () =>
        ({ editor, commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: linkBlockAttrs(editor),
            content: [{ type: "paragraph" }],
          }),
    };
  },
  addNodeView() {
    const options = this.options;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <XPostView {...props} options={options} />
    ));
  },
});
