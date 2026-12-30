"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { codexOwner } from "@/server/codex/access";
import { inspectCodex } from "@/server/codex/session";
import { CodexError } from "@/server/codex/channel";
import {
  baseModel,
  availablePolicy,
  parsePolicy,
  defaultPolicy,
} from "@/lib/codex-routing";
import type { CodexStatus } from "@/lib/codex-model";

type Reply = { ok: true; status: CodexStatus } | { ok: false; error: string };

function failure(error: unknown) {
  return {
    ok: false as const,
    error:
      error instanceof CodexError
        ? error.message
        : "Could not reach Codex on this computer.",
  };
}

export async function codexStatusAction(workspaceId: string, target: "local" | "cloud" = "local", signal?: AbortSignal): Promise<Reply> {
  try {
    if (!(await codexOwner(workspaceId))) throw new CodexError("denied");
    if (target === "cloud") {
      const { inspectCloud, CloudError, forWorkspace } = await import("@/server/codex/cloud/client");
      try {
        return { ok: true, status: await inspectCloud(forWorkspace(workspaceId), signal) };
      } catch (error) {
        return { ok: false, error: error instanceof CloudError || error instanceof CodexError
          ? error.message : "Could not reach Cloud Agent." };
      }
    }
    if (target !== "local") throw new CodexError("denied");
    return { ok: true, status: await inspectCodex() };
  } catch (error) {
    return failure(error);
  }
}

/** Explicitly chosen in the owner's settings. No OAuth or API credential is
 * ever read or stored by Jarvis. Disconnecting cannot activate an env key. */
export async function setCodexAction(
  workspaceId: string,
  model: string,
  enabled: boolean,
  preferences?: unknown,
  createOnly = false,
) {
  try {
    const ownerId = await codexOwner(workspaceId);
    if (!ownerId || typeof enabled !== "boolean")
      throw new CodexError("denied");
    if (enabled) {
      if (typeof model !== "string" || !/^[\w.-]{1,100}$/.test(model))
        throw new CodexError("model");
      const routing =
        preferences === undefined
          ? defaultPolicy(model)
          : parsePolicy(preferences);
      if (!routing || baseModel(routing) !== model)
        throw new CodexError("model");
      const status = await inspectCodex();
      if (!availablePolicy(routing, status.models))
        throw new CodexError("model");
      const profile = {
        provider: "codex",
        enabled: true,
        model,
        codexRouting: routing,
        apiKeyEncrypted: null,
        baseUrl: null,
        updatedById: ownerId,
      };
      if (createOnly) {
        // An optional first-run connection must not replace a saved API key,
        // a disabled provider, or decisions made in another settings window.
        const result = await prisma.aiProviderConfig.createMany({
          data: [{ workspaceId, ...profile }],
          skipDuplicates: true,
        });
        if (!result.count) return { ok: false as const, error: "configured" };
      } else {
        await prisma.aiProviderConfig.upsert({
          where: { workspaceId },
          create: { workspaceId, ...profile },
          update: profile,
        });
      }
    } else {
      await prisma.aiProviderConfig.updateMany({
        where: { workspaceId, provider: "codex" },
        data: { enabled: false, updatedById: ownerId },
      });
    }
    revalidatePath("/w", "layout");
    return { ok: true as const };
  } catch (error) {
    return failure(error);
  }
}
