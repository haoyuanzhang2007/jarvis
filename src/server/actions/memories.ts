"use server";

import { codexOwner } from "@/server/codex/access";
import { ToolError } from "@/server/agent/common";
import { readMemories, changeMemories } from "@/server/agent/memories";
import type { MemoryCommand } from "@/lib/agent-memory";

export async function agentMemoriesAction(
  workspaceId: string,
  agentId: string | null,
  command?: MemoryCommand,
) {
  const userId = await codexOwner(workspaceId);
  if (!userId)
    return { error: "Only the local owner can manage memories." } as const;
  const actor = { workspaceId, userId };
  try {
    const state =
      command === undefined
        ? await readMemories(actor, agentId)
        : await changeMemories(actor, agentId, command);
    return { state } as const;
  } catch (error) {
    return {
      error:
        error instanceof ToolError
          ? error.message
          : "Could not load memories. Refresh and try again.",
    } as const;
  }
}
