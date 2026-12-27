import { PROJECT_NAME } from "./project-info";
import { assistantDisplayName } from "./agent-profile";
import { maskCommentFiles, splitCommentFiles } from "./comment-files";
import type { AgentChange } from "./agent-changes";
import type { AgentStep } from "./agent-progress";
import type { CodexDecision } from "./codex-routing";
import type { DiscussionSpan } from "./discussion-spans";

export type DiscussTarget = { name: string; skillPageId?: string;agentId?:string };
export type Assignment = DiscussTarget & {
  kind: "request";
  /** UI correlation only. Access is still checked by workspace, page and owner. */
  mentionKey?: string;
  status: "queued" | "running" | "failed" | "done" | "stopped";
  id: string;
  threadId?: string;
  messageId?: string;
  started?: number;
  reason?: string;
  follow?: boolean;
};
export type Answer = DiscussTarget & {
  kind: "reply";
  requestId: string;
  threadId: string;
  messageId: string;
  anchors?: DiscussionSpan[];
  interrupted?: boolean;
  read?: boolean;
};
export type DiscussionLog = {
  decision?: CodexDecision;
  steps: AgentStep[];
  elapsedMs: number;
  changes: AgentChange[];
  suggestions?: import("./agent-suggestions").AgentSuggestion[];
};
export type DiscussionAgent = Assignment | (Answer & { log?: DiscussionLog });
export type DiscussionFile = {
  id: string;
  assetId: string;
  rootId: string;
  commentId: string;
  url: string;
  name: string;
  size: number;
};
export type DiscussionEntry = {
  author: "owner" | "assistant" | "other";
  text: string;
  truncated?: boolean;
  changes?: { active: number; undone: number };
};
export type DiscussionContext = {
  rootId: string;
  questionId: string;
  messageId: string;
  attachments?: DiscussionFile[];
  historyTruncated?: boolean;
  name: string;
  originalQuote?: string;
  photo?: { pageId: string; blockId: string; postBlockId: string };
  anchorMissing?: boolean;
  property?: {
    id: string;
    name: string;
    recordId: string;
    databaseId: string;
    type: string;
    value?: unknown;
    hasValue: boolean;
  };
  entries: DiscussionEntry[];
};
function currentAgent<T extends DiscussTarget>(item: T): T {
  if (item.agentId || item.skillPageId || !item.name) return item;
  const name = assistantDisplayName(item.name);
  return name === item.name ? item : { ...item, name };
}

export function readAssignment(input: unknown): Assignment | null {
  const item = input as Assignment | null;
  if (
    !item ||
    item.kind !== "request" ||
    typeof item.name !== "string" ||
    typeof item.id !== "string" ||
    !["queued", "running", "failed", "done", "stopped"].includes(item.status)
  )
    return null;
  return currentAgent(item);
}
export function readAnswer(input: unknown): Answer | null {
  const item = input as Answer | null;
  if (
    !item ||
    item.kind !== "reply" ||
    typeof item.name !== "string" ||
    typeof item.requestId !== "string" ||
    typeof item.threadId !== "string" ||
    typeof item.messageId !== "string"
  )
    return null;
  return currentAgent(item);
}
export type AgentMention = {
  from: number;
  to: number;
  skillPageId?: string;
  agentId?:string;
  label: string;
};
const beforeMention = (s: string) =>
  !s || /[\s,，。；：、!?！？（([{}]$/u.test(s) || /\p{Script=Han}$/u.test(s);
const safeEnd = (s: string) => !/^[\w@+-]|^\.[a-z\d]/i.test(s);

/** Only a new post from the desktop composer can request a run. Code
 * examples, quoted lines, email addresses and URLs remain plain text. */
export function agentMention(
  body: string,
  name = PROJECT_NAME,
): AgentMention | null {
  const aliases = Array.from(
    new Set(
      ["Agent", PROJECT_NAME, "AI", "Codex", "智能体", assistantDisplayName(name.trim())].filter(
        Boolean,
      ),
    ),
  ).sort((a, b) => b.length - a.length);
  const plain = maskCommentFiles(body).replace(
    /(`{3,}|~{3,})[\s\S]*?(?:\1|(?![\s\S]))|(`{1,2})[^`\n]*?(?:\2|$)|^[ \t]*>.*$|(?:(?:https?|file):\/\/|www\.)\S+|@?\[[^\]\n]*\]\((?!agent:)[^)\n]*\)|\\[@＠]/gim,
    (s) => " ".repeat(s.length),
  );
  for (const hit of plain.matchAll(/[@＠]/g)) {
    const at = hit.index!;
    if (!beforeMention(plain.slice(0, at))) continue;
    const tail = plain.slice(at + 1);
    const skill = tail.match(
      /^\[([^\]\n]{1,120})\]\(agent:([a-zA-Z0-9_-]{1,64})\)/,
    );
    if (skill)
      return {
        from: at,
        to: at + 1 + skill[0].length,
        label: skill[1],
        ...(skill[2].startsWith("bot_")&&skill[2].length>4?{agentId:skill[2].slice(4)}:{skillPageId:skill[2]}),
      };
    for (const alias of aliases) {
      if (
        tail.slice(0, alias.length).toLowerCase() === alias.toLowerCase() &&
        safeEnd(tail.slice(alias.length))
      )
        return {
          from: at,
          to: at + 1 + alias.length,
          label: tail.slice(0, alias.length),
        };
    }
  }
  return null;
}
export function agentPrompt(text: string, mention: AgentMention | null) {
  if (!mention) return splitCommentFiles(text).text.trim();
  const before = text.slice(0, mention.from).trimEnd();
  const after = text.slice(mention.to).replace(/^\s*[,，:：、]?\s*/, "");
  return [before, after]
    .map((s) => splitCommentFiles(s).text)
    .filter(Boolean)
    .join(" ")
    .trim();
}
export function customAgentMention(name:string,id:string){
  return skillMention(name,"bot_"+id);
}
export function skillMention(title: string, id: string) {
  const name =
    title
      .replace(/[\n\r[\]]/g, " ")
      .trim()
      .slice(0, 120) || "Skill";
  return "@[" + name + "](agent:" + id + ")";
}
export function lastParticipant(comments: { agent?: unknown }[]) {
  for (let i = comments.length - 1; i >= 0; i--) {
    const value = readAnswer(comments[i].agent);
    if (value) return value;
  }
  return null;
}

/** A replacement can be a prefix of the original text. A quote still
 * matching at the same offset does not prove that its edit is active. */
export function effectiveReplyAnchors(
  agent: unknown,
  meta: unknown,
  pageId: string,
) {
  const reply = readAnswer(agent);
  if (!reply?.anchors?.length) return;
  const saved = (meta as { changes?: AgentChange[] } | null)?.changes;
  if (
    !Array.isArray(saved) ||
    !saved.some(
      (c) =>
        c?.pageId === pageId &&
        !c.undone &&
        ["edit_selection", "edit_page", "block_manage"].includes(c.tool),
    )
  )
    return;
  return reply.anchors;
}

/** Reopen a chip's own task, including a completed or resolved one. A page
 * already scopes this list. A duplicate block, new chip or other skill must
 * never jump to a different task. Older unkeyed chips are matched only when
 * the block has a single unambiguous request for this target. */
export function threadForMention(
  threads: readonly {
    id: string;
    blockId: string | null;
    agent?: DiscussionAgent;
  }[],
  anchor: { blockId?: string; agentToken?: string; agentMentionKey?: string },
): string | undefined {
  if (!anchor.blockId || !anchor.agentToken) return;
  const target = agentMention(anchor.agentToken);
  if (!target) return;
  let match: string | undefined;
  for (const thread of threads) {
    if (thread.blockId !== anchor.blockId) continue;
    const task = readAssignment(thread.agent);
    if (
      !task ||
      task.skillPageId !== target.skillPageId || task.agentId!==target.agentId ||
      task.mentionKey !== anchor.agentMentionKey
    )
      continue;
    if (match) return;
    match = thread.id;
  }
  return match;
}
