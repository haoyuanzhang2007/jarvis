"use server";

import { revalidatePath } from "next/cache";
import {
  SKILL_UPLOAD_BYTES,
  type SkillChange,
  type AgentSkill,
} from "@/lib/agent-skills";
import { codexOwner } from "@/server/codex/access";
import { check, ToolError } from "@/server/agent/common";
import { referenceFile, skillDocument } from "@/server/agent/skill-files";
import { saveSkill } from "@/server/agent/skills";

export type SkillRequest =
  | SkillChange
  | { kind: "addFile"; pageId: string; version: string }
  | { kind: "import" };
export type SkillResult =
  | { ok: true; pageId: string; skills: AgentSkill[]; skipped?: number }
  | { ok: false; error: string };

export async function saveSkillAction(
  workspaceId: string,
  action: SkillRequest,
  data?: FormData,
): Promise<SkillResult> {
  try {
    check(
      typeof workspaceId === "string" &&
        workspaceId &&
        workspaceId.length <= 128,
    );
    const userId = await codexOwner(workspaceId);
    check(userId, "Only the local workspace owner can set up Codex skills.");
    const actor = { workspaceId, userId };
    const result = await (async () => {
      if (action?.kind === "addFile" || action?.kind === "import") {
        const file = data instanceof FormData ? data.get("file") : null;
        check(
          file &&
            typeof file !== "string" &&
            file.size > 0 &&
            file.size <= SKILL_UPLOAD_BYTES,
          "Choose a non-empty Markdown file or ZIP up to 768 KB.",
        );
        const buffer = Buffer.from(await file.arrayBuffer());
        if (action.kind === "addFile")
          return saveSkill(actor, action, [referenceFile(file.name, buffer)]);
        const { files, skipped, ...doc } = skillDocument(file.name, buffer);
        return {
          ...(await saveSkill(actor, { kind: "create", ...doc }, files)),
          skipped,
        };
      }
      return saveSkill(actor, action);
    })();
    revalidatePath("/w", "layout");
    return { ok: true, ...result };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof ToolError
          ? error.message
          : "Could not save the skill. Refresh and try again.",
    };
  }
}
