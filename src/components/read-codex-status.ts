import type { codexStatusAction } from "@/server/actions/codex";

export async function readCodexStatus(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<Awaited<ReturnType<typeof codexStatusAction>>> {
  const response = await fetch("/api/desktop/codex-status", {
    credentials: "same-origin",
    cache: "no-store",
    headers: { "x-latent-workspace": workspaceId },
    signal,
  });
  if (!response.ok) throw new Error("Codex status unavailable");
  return response.json();
}
