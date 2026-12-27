import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/api-guard";
import { bodyReadError, readJsonBody } from "@/lib/body-limit";
import { localMode, localRequest } from "@/lib/local-mode";
import { contentDisposition } from "@/lib/page-export";
import { selectionOptions } from "@/lib/selection-export";
import { stagePageExport } from "@/server/local-download";
import { exportSelection, ExportError } from "@/server/selection-export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const error = (status: number) =>
  Response.json({ error: "Export unavailable" }, { status, headers });

export async function POST(request: Request) {
  const h = request.headers,
    site = h.get("sec-fetch-site"),
    mode = h.get("x-latent-export");
  if (
    !localMode() ||
    !localRequest(h) ||
    (site && site !== "same-origin") ||
    (mode !== "desktop" && mode !== "browser") ||
    h.get("content-type")?.split(";")[0] !== "application/json"
  )
    return error(403);
  const user = await getCurrentUser();
  if (!user) return error(401);
  const limited = rateLimit(request, "selection-export", 30, 60_000, {
    userId: user.id,
  });
  if (limited) return limited;
  let body: unknown;
  try {
    body = await readJsonBody(request, 4096);
  } catch (e) {
    return bodyReadError(e);
  }
  const opts = selectionOptions(body);
  if (!opts) return error(400);
  try {
    const file = await exportSelection(user.id, opts, request.signal);
    request.signal.throwIfAborted();
    if (mode === "desktop")
      return Response.json(await stagePageExport(file, file.slug), { headers });
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        ...headers,
        "Content-Disposition": contentDisposition(file.name),
        "Content-Type": file.mime,
        "X-Latent-Name": encodeURIComponent(file.name),
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (e) {
    if (request.signal.aborted) return error(499);
    if (e instanceof ExportError) return error(e.status);
    if (e instanceof RangeError) return error(413);
    return error(500);
  }
}
