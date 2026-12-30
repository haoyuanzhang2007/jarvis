import { localJson, localAccess } from "@/server/local-access";
import { codexStatusAction } from "@/server/actions/codex";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Reading model availability may involve starting a local helper. A separate
// GET keeps that work out of the router's mutation queue during navigation.
export async function GET(request: Request) {
  const access = await localAccess(request, "local-codex-status");
  if (access instanceof Response) return access;
  // Reuse the same macOS + loopback + workspace ownership check as setup.
  const targets = new URL(request.url).searchParams.getAll("target");
  if (targets.length > 1 || (targets.length === 1 && !["local", "cloud"].includes(targets[0])))
    return new Response(null, { status: 400 });
  return localJson(targets[0] === "cloud"
    ? await codexStatusAction(access.workspace, "cloud", request.signal)
    : await codexStatusAction(access.workspace));
}

// Explicit selection only. This endpoint accepts no task, host or credentials.
export async function POST(request: Request) {
  const action = request.headers.get("x-jarvis-cloud");
  if ((action !== "prepare" && action !== "release") || request.headers.has("transfer-encoding") ||
      (request.headers.get("content-length") ?? "0") !== "0")
    return new Response(null, { status: 400 });
  const access = await localAccess(request, "cloud-selection", 16);
  if (access instanceof Response) return access;
  const { codexOwner } = await import("@/server/codex/access");
  if (!await codexOwner(access.workspace, access.user.id)) return new Response(null, { status: 403 });
  const { prepareCloud, releaseCloud } = await import("@/server/codex/cloud/client");
  if (action === "release") releaseCloud(access.workspace);
  else {
    const { resolveAiConfig } = await import("@/lib/ai-provider");
    if ((await resolveAiConfig(access.workspace))?.provider !== "codex")
      return new Response(null, { status: 403 });
    if (!request.signal.aborted) prepareCloud(access.workspace);
  }
  return new Response(null, { status: 204 });
}
