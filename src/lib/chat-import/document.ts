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
  renderExamples?: boolean;
  localWorkspace?: string;
  choices?: unknown;
};

function messageNodes(source: string, renderExamples: boolean) {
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
  return markdownToTipTap(source).flatMap(convert);
}

/** Preserve speaker and turn boundaries so a large transcript can be saved
 * in several existing page documents without reparsing the Markdown. */
export function* conversationGroups(
  input: Conversation,
  { zh, includeTitle, renderExamples, localWorkspace, choices }: Options,
) {
  const c = validConversation(input);
  const introduction: RichNode[] = [];
  let count = 0;
  if (includeTitle) introduction.push(heading(c.title, 1));
  if (c.source)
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
    const nodes = messageNodes(turn.body, !!renderExamples);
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
