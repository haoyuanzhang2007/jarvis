import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/api-guard";
import { bodyReadError, readJsonBody } from "@/lib/body-limit";
import { localMode, localRequest } from "@/lib/local-mode";
import { validSetupRequest } from "@/lib/latex-setup";
import { manageLatex } from "@/server/latex-setup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
function error(status: number) {
  return Response.json({ error: "setup" }, { status, headers });
}

export async function POST(request: Request) {
  const h = request.headers;
  const site = h.get("sec-fetch-site");
  if (
    !localMode() ||
    !localRequest(h) ||
    !h.get("origin") ||
    (site && site !== "same-origin") ||
    h.get("x-latent-latex") !== "setup" ||
    h.get("content-type")?.split(";")[0] !== "application/json"
  )
    return error(403);
  const user = await getCurrentUser();
  if (!user) return error(401);
  let value: unknown;
  try {
    value = await readJsonBody(request, 256);
  } catch (e) {
    return bodyReadError(e);
  }
  if (!validSetupRequest(value)) return error(400);
  const install = value.action === "common" || value.action === "full";
  const limited = rateLimit(
    request,
    install ? "tex-install" : "tex-status",
    install ? 6 : 160,
    60_000,
    { userId: user.id },
  );
  if (limited) return limited;
  return Response.json(await manageLatex(user.id, value.action), { headers });
}
