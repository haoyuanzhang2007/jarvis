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

// Bodyless, same-origin hints only. The owner, CLI and workspace provider
// are resolved on this machine. No prompt, account, model or host is accepted.
export async function POST(request: Request) {
  const local = request.headers.get("x-jarvis-local");
  const cloud = request.headers.get("x-jarvis-cloud");
  const thread = request.headers.get("x-jarvis-thread");
  const action = local ?? cloud;
  if ((local !== null && cloud !== null) || (action !== "prepare" && action !== "release") ||
      (thread !== null && (!local || !/^[\w-]{1,150}$/.test(thread))) ||
      request.headers.has("transfer-encoding") || (request.headers.get("content-length") ?? "0") !== "0")
    return new Response(null, { status: 400 });
  // Next can wrap a zero-byte POST in a ReadableStream on desktop.
  if (request.body && !(await request.body.getReader().read()).done)
    return new Response(null, { status: 400 });
  const access = await localAccess(request, local ? "local-codex-preflight" : "cloud-selection", local ? 40 : 16);
  if (access instanceof Response) return access;
  const { codexOwner } = await import("@/server/codex/access");
  if (!await codexOwner(access.workspace, access.user.id)) return new Response(null, { status: 403 });
  if (action === "prepare") {
    const { resolveAiConfig } = await import("@/lib/ai-provider");
    if ((await resolveAiConfig(access.workspace))?.provider !== "codex")
      return new Response(null, { status: 403 });
  }
  if (local) {
    const { prepareLocal, releaseLocal } = await import("@/server/codex/session");
    const owner = [access.workspace, access.user.id];
    if (action === "release") releaseLocal(JSON.stringify(owner));
    else if (!request.signal.aborted)
      prepareLocal(JSON.stringify(owner), thread ? JSON.stringify([...owner, thread]) : undefined);
  } else {
    const { prepareCloud, releaseCloud } = await import("@/server/codex/cloud/client");
    if (action === "release") releaseCloud(access.workspace);
    else if (!request.signal.aborted) prepareCloud(access.workspace);
  }
  return new Response(null, { status: 204 });
}
