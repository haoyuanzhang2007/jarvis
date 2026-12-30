import { privateChatLink } from "./share-link";
import type { ResolvedMedia } from "./media";
import { sharedMessage } from "./shared-message";
import { markdownToTipTap, safeHref } from "../markdown";
import { MAX_PAGE_CONTENT_BYTES, sanitizeDocHrefs } from "../validation";
import type { BlockDoc, RichNode } from "../blocks";
import {
  cleanState,
  parseVisual,
  readVisualFence,
  visualNode,
  VISUAL,
} from "../visuals/spec";
import { recallState, sessionKey } from "../visuals/session";
import {
  object,
  ImportProblem,
  validConversation,
  type Conversation,
} from "./transcript";

function heading(text: string, level: number): RichNode {
  return {
    type: "heading",
    attrs: { level },
    content: [{ type: "text", text }],
  };
}
export type Options = {
  zh: boolean;
  includeTitle?: boolean;
  embedded?: boolean;
  media?: ResolvedMedia;
  renderExamples?: boolean;
  localWorkspace?: string;
  choices?: unknown;
};

function messageNodes(
  source: string,
  renderExamples: boolean,
  shared: boolean,
) {
  function convert(node: RichNode): RichNode[] {
    if (
      node.type === "image" ||
      node.type === "file" ||
      node.type === "audio" ||
      node.type === "video"
    ) {
      // Importing a conversation must not cause an automatic remote request.
      const raw = String(node.attrs?.src || node.attrs?.url || "");
      const href = safeHref(raw);
      return [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: String(
                node.attrs?.alt || node.attrs?.title || href || "Attachment",
              ),
              ...(href && /^https?:\/\//i.test(href)
                ? { marks: [{ type: "link", attrs: { href } }] }
                : {}),
            },
          ],
        },
      ];
    }
    if (node.type === "codeBlock") {
      if (renderExamples) {
        const visual = readVisualFence(
          String(node.attrs?.language ?? ""),
          node.content?.[0]?.text ?? "",
          undefined,
          true,
        );
        if (visual) return [visualNode(visual)];
      }
      return [node];
    }
    if (node.type === "heading")
      return [
        {
          ...node,
          attrs: { ...node.attrs, level: 3 },
          content: node.content?.flatMap(convert),
        },
      ];
    if (node.content)
      return [{ ...node, content: node.content.flatMap(convert) }];
    return [node];
  }
  return (shared ? sharedMessage(source) : markdownToTipTap(source)).flatMap(
    convert,
  );
}

/** Preserve speaker and turn boundaries so a large transcript can be saved
 * in several existing page documents without reparsing the Markdown. */
export function* conversationGroups(
  input: Conversation,
  {
    zh,
    includeTitle,
    renderExamples,
    localWorkspace,
    choices,
    embedded,
    media,
  }: Options,
) {
  const c = validConversation(input);
  const introduction: RichNode[] = [];
  let count = 0;
  if (includeTitle) introduction.push(heading(c.title, 1));
  if (c.source && !embedded)
    introduction.push({
      type: "paragraph",
      content: [
        {
          type: "text",
          text: zh ? "ChatGPT 共享对话" : "Shared ChatGPT conversation",
          marks: [{ type: "link", attrs: { href: c.source } }],
        },
      ],
    });
  for (const [turnIndex, turn] of c.turns.entries()) {
    const content: RichNode[] = turnIndex === 0 ? introduction : [];
    const separate = turnIndex > 0 && turn.role === "user";
    if (separate) content.push({ type: "horizontalRule" });
    if (turn.role !== "text")
      content.push(
        heading(
          turn.role === "user"
            ? zh
              ? "你"
              : "You"
            : localWorkspace
              ? "Jarvis"
              : "ChatGPT",
          2,
        ),
      );
    const nodes = turn.body
      ? messageNodes(turn.body, !!renderExamples, !!c.source || !!embedded)
      : [];
    if (turn.unavailable?.length) {
      const names = zh
        ? {
            image: "图片",
            table: "交互表格",
            file: "附件",
            content: "消息内容",
          }
        : {
            image: "Image",
            table: "Interactive table",
            file: "Attachment",
            content: "Message",
          };
      const assets: RichNode[] = [];
      const items = turn.unavailable;
      for (let slot = 0; slot < items.length; slot++) {
        const kind = items[slot];
        if (kind === "table" && turn.tableTitle)
          assets.push({
            type: "paragraph",
            content: [
              {
                type: "text",
                text: turn.tableTitle,
                marks: [{ type: "bold" }],
              },
            ],
          });
        const resolved = media?.get(turnIndex)?.get(slot);
        if (resolved) {
          assets.push(resolved);
          continue;
        }
        let count = 1;
        while (
          items[slot + 1] === kind &&
          !media?.get(turnIndex)?.has(slot + 1)
        ) {
          count++;
          slot++;
        }
        const label = names[kind] + (count > 1 ? " × " + count : "");
        const attachment: RichNode = {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: label + (zh ? "暂无法预览" : " · Preview unavailable"),
            },
            ...(c.source
              ? [
                  {
                    type: "text",
                    text: zh ? "  查看原对话 ↗" : "  View original ↗",
                    marks: [{ type: "link", attrs: { href: c.source } }],
                  },
                ]
              : []),
          ],
        };
        assets.push(attachment);
      }
      if (turn.role === "user") nodes.unshift(...assets);
      else nodes.push(...assets);
    }
    let visualIndex = 0;
    for (const node of nodes) {
      if (node.type === VISUAL && localWorkspace && turn.id) {
        const index = visualIndex++;
        const state =
          cleanState(object(choices)[turn.id + "/" + index]) ??
          recallState(
            sessionKey(
              { workspaceId: localWorkspace, messageId: turn.id },
              index,
            ),
          );
        const spec = parseVisual(node.attrs);
        if (state && spec) {
          content.push(visualNode({ ...spec, state }));
          continue;
        }
      }
      content.push(node);
    }
    count += content.length;
    if (count > 20_000) throw new ImportProblem("large");
    yield { content: sanitizeDocHrefs(content), separate };
  }
}

/** Inserting into the active editor must still be one undoable operation. */
export function conversationDoc(
  input: Conversation,
  options: Options,
): BlockDoc {
  const content: RichNode[] = [];
  for (const group of conversationGroups(input, options))
    content.push(...group.content);
  const doc: BlockDoc = { type: "doc", content };
  if (
    new TextEncoder().encode(JSON.stringify(doc)).length >
    MAX_PAGE_CONTENT_BYTES
  )
    throw new ImportProblem("large");
  return doc;
}

/** The source and title belong to the card header. Everything below it
 * remains ordinary editable blocks, including references and code. */
export function conversationCard(
  input: Conversation,
  zh: boolean,
  media?: ResolvedMedia,
): RichNode {
  const { source: published, title, turns, missing } = validConversation(input);
  const source = published ?? privateChatLink(input.source);
  if (!source) throw new ImportProblem("private");
  const content: RichNode[] = [];
  // The Markdown reader splits loose lists at blank lines. Keep consecutive
  // ordered items together, but never number across a paragraph or a turn.
  for (const node of conversationDoc(
    { title, turns, missing, source },
    { zh, embedded: true, media },
  ).content) {
    const prev = content.at(-1);
    if (
      node.type === "orderedList" &&
      prev?.type === "orderedList" &&
      node.content &&
      prev.content &&
      Number(node.attrs?.start ?? 1) ===
        Number(prev.attrs?.start ?? 1) + prev.content.length
    ) {
      prev.content.push(...node.content);
    } else content.push(node);
  }
  return {
    type: "chatShare",
    attrs: {
      url: source,
      title,
      messages: turns.length,
      missing: Math.max(
        0,
        missing -
          (media
            ? [...media.values()].reduce((n, slots) => n + slots.size, 0)
            : 0),
      ),
    },
    content,
  };
}
