import type { Editor } from "@tiptap/core";
import type { AgentSkill } from "@/lib/agent-skills";
import type { AgentCard } from "@/lib/custom-agent";
import { customAgentMention, skillMention } from "@/lib/discussion-agent";
import { ASSISTANT_HANDLE } from "@/lib/project-info";
import { COMMENT_EVENT, type CommentRequest } from "@/lib/editor-events";
import { blockComment } from "./comment-selection";

type Skill = Pick<
  AgentSkill,
  "pageId" | "enabled" | "inEditor" | "description" | "title"
>;
export type MentionAgent = {
  id: string;
  label: string;
  token: string;
  icon?: string;
  type: "agent";
  hint: string;
};

/** Only explicit, enabled targets are actionable. Do not execute commands from
 * a pasted mention's label, a copied paragraph or an imported conversation. */
export function editorAgents(
  name: string,
  skills: readonly Skill[],
  zh: boolean,
  query = "",
  custom: readonly Pick<AgentCard,"name"|"id"|"description"|"icon">[] = [],
): MentionAgent[] {
  const text = query.toLowerCase().trim();
  const matches = (s: string) => !text || s.toLowerCase().includes(text);
  const entries: MentionAgent[] = [];
  if (matches(name + " " + ASSISTANT_HANDLE + " AI Agent Codex 智能体 助手")) {
    entries.push({
      type: "agent",
      id: "agent",
      label: name,
      token: ASSISTANT_HANDLE,
      hint: zh ? "在此段讨论" : "Discuss this block",
    });
  }
  for (const agent of custom) {
    if (!/^[a-zA-Z0-9_-]{1,60}$/.test(agent.id) ||
        !matches(agent.name + " " + agent.description)) continue;
    entries.push({
      type: "agent",
      id: "custom:" + agent.id,
      label: agent.name,
      icon: agent.icon,
      token: customAgentMention(agent.name,agent.id),
      hint: agent.description || (zh ? "在此段讨论" : "Discuss this block"),
    });
  }
  for (const skill of skills) {
    if (
      !skill.enabled ||
      !skill.inEditor ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(skill.pageId)
    )
      continue;
    if (!matches(skill.title + " " + skill.description)) continue;
    const label = skill.title.trim() || (zh ? "未命名技能" : "Untitled skill");
    entries.push({
      type: "agent",
      id: "skill:" + skill.pageId,
      label,
      token: skillMention(label, skill.pageId),
      hint: zh ? "使用技能" : "Use skill",
    });
  }
  return entries;
}

/** A click opens an unsent, block-anchored discussion. Only the composer can
 * submit it. Verify that the live document still contains the exact chip. */
export function mentionDiscussion(
  editor: Editor,
  pageId: string,
  pos: number,
  agent: MentionAgent,
): CommentRequest | null {
  if (editor.isDestroyed || !editor.isEditable || !pageId) return null;
  const { doc } = editor.state;
  if (pos < 0 || pos >= doc.content.size) return null;
  const chip = doc.nodeAt(pos);
  if (
    chip?.type.name !== "mention" ||
    chip.attrs.type !== "agent" ||
    chip.attrs.id !== agent.id
  )
    return null;
  const resolved = doc.resolve(pos);
  const id = resolved.depth > 0 ? resolved.node(1).attrs.id : null;
  if (typeof id !== "string" || !id) return null;
  return {
    ...blockComment(doc, id, pageId),
    agentToken: agent.token,
    ...(typeof chip.attrs.mentionKey === "string"
      ? { agentMentionKey: chip.attrs.mentionKey }
      : {}),
  };
}

export function discussMention(
  editor: Editor,
  pageId: string,
  pos: number,
  agent: MentionAgent,
) {
  const detail = mentionDiscussion(editor, pageId, pos, agent);
  if (!detail) return false;
  detail.bounds = () => {
    if (
      editor.isDestroyed ||
      editor.view.isDestroyed ||
      pos >= editor.state.doc.content.size
    )
      return null;
    const el = editor.view.nodeDOM(pos);
    return el instanceof HTMLElement && el.isConnected
      ? el.getBoundingClientRect()
      : null;
  };
  window.dispatchEvent(new CustomEvent(COMMENT_EVENT, { detail }));
  return true;
}
