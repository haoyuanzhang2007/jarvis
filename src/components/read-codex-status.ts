import type { codexStatusAction } from "@/server/actions/codex";
import type { ExecutionTarget } from "./chat-execution-target";

export async function readCodexStatus(
  workspaceId: string,
  signal?: AbortSignal,
  target: ExecutionTarget = "local",
): Promise<Awaited<ReturnType<typeof codexStatusAction>>> {
  const endpoint = "/api/desktop/codex-status" + (target === "cloud" ? "?target=cloud" : "");
  const response = await fetch(endpoint, {
    credentials: "same-origin",
    cache: "no-store",
    headers: { "x-latent-workspace": workspaceId },
    signal,
  });
  if (!response.ok) throw new Error("Codex status unavailable");
  return response.json();
}

/** No draft, source list, model choice or question is included. The ordinary
 * send route works independently if this best-effort hint is unavailable. */
export function hintLocalCodex(workspaceId: string, action: "prepare" | "release", threadId?: string | null) {
  void fetch("/api/desktop/codex-status", {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: {
      "x-latent-workspace": workspaceId,
      "x-jarvis-local": action,
      ...(threadId ? { "x-jarvis-thread": threadId } : {}),
    },
  }).catch(() => undefined);
}
