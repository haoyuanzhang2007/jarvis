import { OPEN_CHAT_EVENT } from "@/components/topbar/chat-bridge";

/** Only the owner sees these preferences. The instructions live in an
 * ordinary page, hence renames and the page's version history still work. */
export interface SkillPreferences {
  description: string;
  enabled: boolean;
  automatic: boolean;
  inEditor: boolean;
}

export type AgentSkill = SkillPreferences & {
  pageId: string;
  title: string;
  icon: string | null;
  files: { name: string; size: number }[];
  version: string;
};
export type SkillChange =
  | { kind: "create"; title?: string; description?: string; markdown?: string }
  | { kind: "link"; pageId: string }
  | { kind: "unlink"; pageId: string; version: string }
  | {
      kind: "update";
      pageId: string;
      version: string;
      patch: Partial<SkillPreferences>;
    }
  | { kind: "removeFile"; pageId: string; version: string; name: string };

export const MAX_SKILL_FILES = 8;
export const SKILL_DESCRIPTION_LIMIT = 500;
export const SKILL_INSTRUCTION_LIMIT = 18000;
export const SKILL_FILE_LIMIT = 16000;
export const SKILL_UPLOAD_BYTES = 768 * 1024;
export type RunSkillDetail = { skillPageId: string; prompt?: string };
export function runAgentSkill(pageId: string, prompt?: string) {
  window.dispatchEvent(
    new CustomEvent<RunSkillDetail>(OPEN_CHAT_EVENT, {
      detail: { skillPageId: pageId, prompt },
    }),
  );
}

export function skillTitle(skill: Pick<AgentSkill, "title">, zh: boolean) {
  return skill.title.trim() || (zh ? "无标题技能" : "Untitled skill");
}
