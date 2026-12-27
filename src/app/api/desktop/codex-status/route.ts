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
  return localJson(await codexStatusAction(access.workspace));
}
