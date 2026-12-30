"use client";

import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { ChevronDown, Info } from "lucide-react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { toast } from "sonner";
import { docToMarkdownFidelity } from "@/lib/markdown-fidelity";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { ChatShareSource } from "@/components/x-post/chat-share-source";
import { usePostFold } from "@/components/x-post/use-post-fold";
import { chatAttribution } from "@/lib/chat-import/share-link";

import {
  attachAction,
  missingAttachment,
} from "@/lib/chat-import/attach-action";
type Options = { locale: string; pageId: string; workspaceId?: string };

// Style the original editable blocks in place. This also works on saved
// cards without changing their text, comment offsets or undo history.
type TurnPart = {
  from: number;
  to: number;
  part: string;
  bodySize?: number;
  attach?: "image" | "table";
};
export function chatTurns(card: PMNode) {
  const result: TurnPart[] = [];
  let speaker: TurnPart | undefined;
  const boundary = (end: number) => {
    if (speaker && end > speaker.to) speaker.bodySize = end - speaker.to;
    speaker = undefined;
  };
  card.forEach((block, offset, index) => {
    const next = card.maybeChild(index + 1);
    const isSpeaker = block.type.name === "heading" && block.attrs.level === 2;
    const from = offset + 1;
    function mark(name: string) {
      const part = { from, to: from + block.nodeSize, part: name };
      result.push(part);
      return part;
    }
    if (isSpeaker) {
      boundary(from);
      if (/^(你|You)$/.test(block.textContent)) speaker = mark("user");
      else if (block.textContent === "ChatGPT") speaker = mark("assistant");
    } else if (
      block.type.name === "horizontalRule" &&
      next?.type.name === "heading" &&
      next.attrs.level === 2
    ) {
      boundary(from);
      mark("separator");
    } else {
      const attachment = missingAttachment(block, card.attrs.url);
      if (speaker?.part === "user" || attachment) {
        const item: TurnPart = mark(
          speaker?.part === "user" ? "prompt" : "attachment",
        );
        item.attach = attachment?.kind;
      }
    }
  });
  boundary(1 + card.content.size);
  return result;
}

// Read the live range on click so a moved or edited turn never copies stale text.
function copyAction(end: number, length: number, user: boolean, zh: boolean) {
  return Decoration.widget(
    end,
    (view, getPos) => {
      const row = view.dom.ownerDocument.createElement("div");
      row.className = "chat-turn-actions";
      row.dataset.speaker = user ? "user" : "assistant";
      const button = row.appendChild(
        view.dom.ownerDocument.createElement("button"),
      );
      button.type = "button";
      button.className = "focus-ring";
      button.title = user
        ? zh
          ? "复制提问"
          : "Copy"
        : zh
          ? "复制回答"
          : "Copy response";
      button.setAttribute("aria-label", button.title);
      button.onmousedown = (event) => event.preventDefault();
      button.onclick = async () => {
        const pos = getPos();
        if (pos == null || view.isDestroyed || pos < length) return;
        const content = view.state.doc
          .slice(pos - length, pos)
          .content.toJSON();
        try {
          await navigator.clipboard.writeText(
            docToMarkdownFidelity({ type: "doc", content }),
          );
          button.dataset.copied = "";
          setTimeout(() => delete button.dataset.copied, 1500);
        } catch {
          toast.error(zh ? "无法复制这条消息" : "Couldn’t copy this message");
        }
      };
      return row;
    },
    {
      key: "chat-copy-" + user + "-" + length + "-" + zh,
      side: -1,
      ignoreSelection: true,
      stopEvent: () => true,
    },
  );
}

// Cache relative positions per immutable subtree. Typing elsewhere shouldn't
// rescan hundreds of turns, nor should moving a card invalidate its styling.
function turnDecorations(zh: boolean, workspace?: string) {
  const cache = new WeakMap<PMNode, TurnPart[]>();
  function collect(node: PMNode): TurnPart[] {
    const previous = cache.get(node);
    if (previous) return previous;
    const marks = node.type.name === "chatShare" ? chatTurns(node) : [];
    node.forEach((child, offset) => {
      if (child.isLeaf || child.isTextblock) return;
      const start = offset + (node.type.name === "doc" ? 0 : 1);
      for (const d of collect(child))
        marks.push({ ...d, from: d.from + start, to: d.to + start });
    });
    cache.set(node, marks);
    return marks;
  }
  return (doc: PMNode) => {
    const result: Decoration[] = [];
    for (const { from, to, part, bodySize, attach } of collect(doc)) {
      result.push(Decoration.node(from, to, { "data-chat-part": part }));
      if (attach && workspace)
        result.push(attachAction(to - 1, workspace, zh, attach));
      if (bodySize)
        result.push(copyAction(to + bodySize, bodySize, part === "user", zh));
    }
    return DecorationSet.create(doc, result);
  };
}

function ChatShareView(props: NodeViewProps & Options) {
  const { node, selected, locale, pageId } = props;
  const zh = locale.startsWith("zh");
  const { messages, missing } = node.attrs;
  const source = chatAttribution(node.attrs);
  const fold = usePostFold(props, pageId, source?.url.slice(-36));
  const collapse = zh ? "收起对话" : "Collapse conversation";
  const expand = zh ? "展开完整对话" : "Show full conversation";
  return (
    <NodeViewWrapper
      data-chat-share=""
      className="x-post-card"
      data-block-id={node.attrs.id}
      data-selected={selected || undefined}
    >
      <ChatShareSource
        source={source}
        messages={messages}
        zh={zh}
        collapse={
          fold.long && !fold.closed
            ? { label: collapse, controls: fold.id, onClick: fold.toggle }
            : undefined
        }
        info={
          missing > 0 && (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  className="chat-share-info focus-ring"
                  type="button"
                  aria-label={
                    zh
                      ? `查看 ${missing} 项未导入内容的说明`
                      : `About ${missing} skipped items`
                  }
                >
                  <Info size={14} aria-hidden />
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="center"
                aria-label={zh ? "导入说明" : "Import details"}
              >
                {zh
                  ? `分享页有 ${missing} 项无法在这里预览，包括附件、交互内容或空消息。可以打开原对话查看。`
                  : `${missing} items could not be previewed here, including attachments, interactive content or empty messages. Check the original conversation.`}
              </PopoverContent>
            </Popover>
          )
        }
      />
      <div
        className="x-post-reading"
        id={fold.id}
        ref={fold.ref}
        data-x-fold={fold.long ? (fold.closed ? "closed" : "open") : undefined}
      >
        <NodeViewContent className="x-post-content" data-chat-content="" />
      </div>
      {fold.long && (
        <div contentEditable={false} className="x-post-footer">
          <button
            type="button"
            className="x-post-more focus-ring"
            ref={fold.control}
            aria-expanded={!fold.closed}
            aria-controls={fold.id}
            // WebKit otherwise puts the editor caret in the first hidden
            // speaker heading when the transcript grows under the pointer.
            onMouseDown={(event) => event.preventDefault()}
            onClick={fold.toggle}
          >
            {fold.closed ? expand : collapse}
            <ChevronDown aria-hidden size={16} />
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}

const field = (name: string, numeric = false) => ({
  default: numeric ? 0 : "",
  parseHTML: (el: HTMLElement) => {
    const value = el.getAttribute("data-chat-" + name) ?? "";
    return numeric ? Number(value) || 0 : value;
  },
  renderHTML: (attrs: Record<string, unknown>) => ({
    ["data-chat-" + name]: attrs[name],
  }),
});

export const ChatShare = Node.create<Options>({
  name: "chatShare",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  addOptions() {
    return { locale: "en", pageId: "" };
  },
  addAttributes() {
    return {
      url: field("url"),
      title: field("title"),
      messages: field("messages", true),
      missing: field("missing", true),
    };
  },
  parseHTML() {
    return [
      {
        tag: "article[data-chat-share]",
        contentElement: "[data-chat-content]",
      },
    ];
  },
  renderHTML({ HTMLAttributes, node }) {
    const source = chatAttribution(node.attrs);
    return [
      "article",
      mergeAttributes(HTMLAttributes, { "data-chat-share": "" }),
      source
        ? ["a", { href: source.url, rel: "noopener noreferrer" }, source.label]
        : ["span", {}, "ChatGPT"],
      ["div", { "data-chat-content": "" }, 0],
    ];
  },
  addProseMirrorPlugins() {
    const decorate = turnDecorations(
      this.options.locale.startsWith("zh"),
      this.options.workspaceId,
    );
    return [
      new Plugin<DecorationSet>({
        state: {
          init: (_, state) => decorate(state.doc),
          apply: (tr, prev) => (tr.docChanged ? decorate(tr.doc) : prev),
        },
        props: {
          decorations(state) {
            const decorations = this.getState(state);
            const { $head } = state.selection;
            // A cursor or search in a stored speaker heading must stay visible.
            if (
              !$head.depth ||
              $head.parent.type.name !== "heading" ||
              $head.node(-1).type.name !== "chatShare"
            )
              return decorations;
            return decorations?.add(state.doc, [
              Decoration.node($head.before(), $head.after(), {
                "data-chat-caret": "",
              }),
            ]);
          },
        },
      }),
    ];
  },
  addNodeView() {
    const options = this.options;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <ChatShareView {...props} {...options} />
    ));
  },
});
